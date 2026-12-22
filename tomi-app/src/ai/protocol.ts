import { canonical, isEmotionName } from '@/face/emotion-families';
import { randNeutral } from '@/face/state';
import { isOverlayId, resolveOverlays } from '@/face/overlays';
import { isChoreoId } from '@/face/choreography';
import { SOUNDS } from '@/audio/sounds';
import { AI_WIDGETS, AI_APPS, AI_GAMES, AI_SCREENS } from '@/scenes';
import type { OverlayId } from '@/face/overlay-types';
import type { EmotionCue, Reply } from './types';

/** Models keep wrapping JSON in code fences no matter how loudly the prompt says not to. */
function stripFences(raw: string): string {
  return String(raw).trim().replace(/^```(json)?\s*/i, '').replace(/```\s*$/, '').trim();
}

/**
 * The face carries the feeling, so pictographs never reach the text line: the prompt forbids
 * them and this catches what slips through. ©, ® and ™ are Extended_Pictographic too and stay.
 */
const PICTO = /(?![©®™])\p{Extended_Pictographic}|[️‍⃣\u{1F3FB}-\u{1F3FF}]/gu;
export function stripEmoji(s: string): string {
  return s.replace(PICTO, '').replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
}

function cues(v: unknown): EmotionCue[] {
  const clamp = (n: unknown) => Math.max(0, Math.min(999, Number(n) || 0));
  let seq: EmotionCue[] = [];

  if (Array.isArray(v)) {
    seq = v.map((e) => ({
      name: String((e as EmotionCue)?.name ?? '').toUpperCase(),
      sec: clamp((e as EmotionCue)?.sec),
    }));
  }
  // retired names in old replies still resolve; downstream only ever sees canonical ones
  seq = seq.filter((e) => isEmotionName(e.name)).map((e) => ({ ...e, name: canonical(e.name) })).slice(0, 5);
  return seq.length ? seq : [{ name: randNeutral(), sec: 0 }];
}

/** The `mood` stream event's name, held to the same catalogue as the final reply. */
export function earlyCue(name: string): EmotionCue | null {
  const up = String(name).toUpperCase();
  return isEmotionName(up) ? { name: canonical(up), sec: 0 } : null;
}

/**
 * Surface elements the model asked to wear, filtered to ones that exist and resolved
 * against the slot rules.
 *
 * Same contract as `cues`: anything invented is dropped in silence rather than trusted.
 * The difference is the empty case — an absent field means "nothing", and that is a real
 * answer here, because leaving the previous reply's headphones on would make the layer
 * sticky in a way nobody asked for.
 */
function overlays(v: unknown): OverlayId[] {
  if (!Array.isArray(v)) return [];
  const ids: OverlayId[] = [];
  for (const x of v) {
    const s = String(x ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (isOverlayId(s) && !ids.includes(s)) ids.push(s);
  }
  return resolveOverlays(ids);
}

/**
 * Every validated reply is announced here.
 *
 * `parseReply` is the one funnel a model answer passes through in this client, so a
 * subsystem that has to react to one can subscribe instead of demanding a line in the chat
 * controller. That matters for more than tidiness: the overlay layer applies its part
 * through the behaviour arbiter (see behaviour/overlay-channel.ts), and a second apply site
 * in the UI is precisely how the face ended up with six writers the first time.
 *
 * Observers must not throw — one that does would take the reply down with it.
 */
/** Four at most, each short enough for a button; the quick bar lays out up to six. */
function choices(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = typeof x === 'string' ? x.trim().slice(0, 40) : '';
    if (s && !out.includes(s)) out.push(s);
    if (out.length === 4) break;
  }
  return out;
}

type ReplyObserver = (r: Reply) => void;
const observers: ReplyObserver[] = [];

export function onReplyParsed(fn: ReplyObserver): void {
  observers.push(fn);
}

function announce(r: Reply): Reply {
  for (const fn of observers) {
    try {
      fn(r);
    } catch (e) {
      console.warn('[tomi] reply observer failed:', (e as Error).message);
    }
  }
  return r;
}

/**
 * A model now and then drops the opening `{"text":"` and writes the text bare, with the rest of
 * the object after it. Showing that verbatim puts `",` and the JSON tail on screen, so split it
 * at the first known key and parse the tail on its own.
 */
function mendBrokenReply(raw: string): Record<string, unknown> | null {
  const at = raw.search(/"\s*,\s*"(emotions|next|widget|app|game|screen|sound|overlays|act|choices|settings)"\s*:/);
  if (at < 0) return null;
  const said = raw.slice(0, at).replace(/^\s*\{?\s*(?:"face"\s*:\s*"[A-Za-z_]*"\s*,\s*)?"text"\s*:\s*"/, '').replace(/\\"/g, '"').trim();
  let rest: Record<string, unknown> = {};
  try {
    rest = JSON.parse('{' + raw.slice(raw.indexOf(',', at) + 1).trim().replace(/^\{/, '')) as Record<string, unknown>;
  } catch {
    /* the text alone is still worth more than the debris */
  }
  return { ...rest, text: said };
}

/** The words said once in the open and then again inside the object: the object is the reply. */
function embedded(raw: string): Record<string, unknown> | null {
  const at = raw.search(/\{\s*"/), end = raw.lastIndexOf('}') + 1;
  if (at <= 0 || end <= at) return null;
  try {
    const j = JSON.parse(raw.slice(at, end)) as Record<string, unknown>;
    return { ...j, text: j.text === undefined ? raw.slice(0, at).trim() : j.text };
  } catch {
    return null;
  }
}

/** The model's object, mended if it can be; null when there is none. */
function fields(text: string): Record<string, unknown> | null {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    j = embedded(text) ?? mendBrokenReply(text);
  }
  return typeof j === 'object' && j !== null ? (j as Record<string, unknown>) : null;
}

/** The same reply with other words: what the person had heard before they cut in. */
export const withText = (raw: string, text: string | null): string =>
  JSON.stringify({ ...fields(stripFences(raw)), text });

/** Parse a reply that will be shown, and tell the observers. */
export const parseReply = (raw: string): Reply => announce(readReply(raw));

/**
 * Parse and validate. Anything the model invents — unknown emotion, unknown scene, a
 * settings key outside the allow-list — is dropped here rather than trusted downstream.
 * A reply that isn't JSON at all degrades to plain text, so a dumb model still works.
 */
export function readReply(raw: string): Reply {
  const text = stripFences(raw);
  const fallback: Reply = {
    text: stripEmoji(text).slice(0, 300),
    emotions: [{ name: randNeutral(), sec: 0 }],
    overlays: [],
    act: null,
    scene: null,
    sound: null,
    settings: null,
    remember: null,
    choices: [],
    next: null,
  };

  const j = fields(text);
  if (!j) return fallback;

  // legacy single-emotion shape from older prompts
  // `face` is the first reaction written ahead of the text; it stands in when the list is missing
  const emotions = Array.isArray(j.emotions)
    ? cues(j.emotions)
    : j.emotion
      ? cues([{ name: j.emotion, sec: j.sec }])
      : typeof j.face === 'string'
        ? cues([{ name: j.face, sec: 0 }])
        : cues(null);

  const pick = (v: unknown, list: string[]) => (typeof v === 'string' && list.includes(v) ? v : null);
  // an app may carry an argument after a colon ("timer:10"); scenes/index.ts hands it to the scene
  const pickApp = (v: unknown) =>
    typeof v === 'string' && AI_APPS.includes(v.split(':')[0]) ? v.slice(0, 40) : null;
  const scene =
    pick(j.widget, AI_WIDGETS) ?? pickApp(j.app) ?? pick(j.game, AI_GAMES) ?? pick(j.screen, AI_SCREENS);

  const act = typeof j.act === 'string' && isChoreoId(j.act) ? j.act : null;

  return {
    text: j.text === null ? '' : stripEmoji(String(j.text ?? '')).slice(0, 300),
    emotions,
    overlays: overlays(j.overlays),
    act,
    scene,
    // hasOwn, not `in`: `in` walks the prototype chain, so "toString" and "constructor"
    // passed this check and resolved to an inherited function in playSnd
    sound: typeof j.sound === 'string' && Object.hasOwn(SOUNDS, j.sound) ? j.sound : null,
    settings: typeof j.settings === 'object' && j.settings !== null
      ? (j.settings as Record<string, unknown>)
      : null,
    remember: j.remember ? String(j.remember).slice(0, 200) : null,
    choices: choices(j.choices),
    next: typeof j.next === 'string' ? j.next.slice(0, 12) : null,
  };
}
