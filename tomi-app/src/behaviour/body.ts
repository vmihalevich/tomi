import { S } from '@/settings/store';
import { getEmotion, isTransient, randNeutral } from '@/face/state';
import { playBody } from '@/audio/ambient-sfx';
import type { RoomSound } from '@/audio/ambient-classify';
import type { OverlayId } from '@/face/overlay-types';
import { WEATHER_TRAITS, weatherOverlay, type WeatherCode } from '@/i18n/weather';
import { claimFace } from './index';
import { PRIORITY } from './priority';
import { claimOverlays } from './overlay-channel';
import { signals } from './signals';
import { EXPRESSIONS, noteExpressionUsed, recentExpressions, type Expression } from './expressions';
import type { BodyKind } from './life-model';

/**
 * Tomi's body doing things on its own: a yawn, a sneeze, a hum, a guilty little toot, and the
 * faces it pulls at what it hears in the room or sees out of the window.
 *
 * Every face is asked for by tags and tone, never by name, so the catalogue in
 * `behaviour/expressions.ts` stays the one authority on what a face means. All of it runs at
 * `PRIORITY.spontaneous`: a reply, a reaction to a tap or a scene the person opened outranks
 * every beat here, and a beat that loses the claim simply does not happen.
 */

type Tone = (e: Expression) => boolean;

/** one face for these tags whose tone passes `fits`, fresh ones first; null when none fits */
function pickFace(tags: readonly string[], fits: Tone = () => true): string | null {
  const recent = recentExpressions();
  const pool = EXPRESSIONS.filter((e) => tags.some((t) => e.tags.includes(t)) && fits(e));
  if (!pool.length) return null;
  const fresh = pool.filter((e) => !recent.includes(e.name));
  const from = fresh.length ? fresh : pool;
  let total = 0;
  for (const e of from) total += e.weight;
  let x = Math.random() * total;
  for (const e of from) {
    if ((x -= e.weight) < 0) {
      noteExpressionUsed(e.name);
      return e.name;
    }
  }
  noteExpressionUsed(from[0].name);
  return from[0].name;
}

/** Wear `name` for `ms`, then hand the face back unless something else has taken it since. */
function wear(name: string | null, ms: number, revert = true): boolean {
  if (!name || !claimFace(name, { priority: PRIORITY.spontaneous, holdMs: ms, revertTo: randNeutral() })) return false;
  if (revert && !isTransient(name)) {
    setTimeout(() => {
      if (getEmotion() === name) claimFace(randNeutral(), { priority: PRIORITY.drift, holdMs: 0 });
    }, ms);
  }
  return true;
}

const transient: Tone = (e) => isTransient(e.name);
const v = (lo: number, hi: number): Tone => (e) => e.tone.valence >= lo && e.tone.valence <= hi;
const a = (lo: number, hi: number): Tone => (e) => e.tone.arousal >= lo && e.tone.arousal <= hi;
const all = (...fs: Tone[]): Tone => (e) => fs.every((f) => f(e));
const tagged = (t: string): Tone => (e) => e.tags.includes(t);
/** odd faces are kept for odd moments; a reaction to the room should read at a glance */
const plain: Tone = (e) => !e.tags.includes('weird') && !e.tags.includes('rare');

/** a jolt: transient, very aroused and unhappy about it — not wonder, not amusement */
const startle = (): string | null => pickFace(['bother'], all(transient, a(0.8, 1), v(-1, 0)));
/** the worry after it: both down and something gone wrong */
const worry = (): string | null => pickFace(['fail'], all(plain, tagged('down'), v(-0.6, -0.2), a(0.45, 0.7)));

function props(ids: OverlayId[], ms: number): void {
  if (S.overlays) claimOverlays(ids, { priority: PRIORITY.spontaneous, holdMs: ms });
}

/** a few beats in a row; each one only if the previous one still holds the face */
function sequence(steps: { face: string | null; ms: number; sound?: Parameters<typeof playBody>[0] }[]): boolean {
  const [first, ...rest] = steps;
  // only the last beat hands the face back; an earlier revert would race the next beat
  if (!first || !wear(first.face, first.ms, !rest.length)) return false;
  if (first.sound) playBody(first.sound);
  let at = first.ms;
  let expect = first.face;
  rest.forEach((s, i) => {
    const want = expect;
    setTimeout(() => {
      if (getEmotion() !== want && !isTransient(want ?? '')) return;
      if (wear(s.face, s.ms, i === rest.length - 1)) {
        if (s.sound) playBody(s.sound);
      } else if (getEmotion() === want) {
        // the next beat could not play: do not leave an unreverted face behind
        claimFace(randNeutral(), { priority: PRIORITY.drift, holdMs: 0 });
      }
    }, at);
    at += s.ms;
    expect = s.face;
  });
  return true;
}

/** A wordless act. Returns false when no face fits or the face is not free. */
export function bodyAct(kind: BodyKind): boolean {
  switch (kind) {
    case 'yawn': {
      const ok = wear(pickFace(['tired'], all(transient, a(0, 0.15))), 2600);
      if (ok) playBody('yawn');
      return ok;
    }
    case 'stretch':
      return wear(pickFace(['tired'], all(transient, a(0.15, 1))), 2600);
    case 'sneeze':
      // the wind-up, then the sneeze itself; both are transients and hand the face back
      return sequence([
        { face: pickFace(['ill'], all(transient, a(0, 0.5), v(-0.1, 1))), ms: 1400 },
        { face: pickFace(['ill'], all(transient, a(0.5, 1))), ms: 2000, sound: 'achoo' },
      ]);
    case 'toot':
      return sequence([
        { face: pickFace(['fail'], all(v(-1, -0.2), a(0.3, 0.6))), ms: 1700, sound: 'toot' },
        { face: pickFace(['social'], all(plain, tagged('play'), v(0.6, 1), a(0.55, 0.75))), ms: 1800 },
      ]);
    case 'ponder': {
      const ok = wear(pickFace(['think'], all(v(-0.2, 0.3), a(0.2, 0.6))), 4500);
      if (ok) props(['thoughts'], 4500);
      return ok;
    }
    case 'hum': {
      const ok = wear(pickFace(['music']), 4200);
      if (ok) {
        props(['notes'], 4200);
        playBody('hum');
      }
      return ok;
    }
    case 'daydream':
      return wear(pickFace(['calm', 'quiet'], all(v(0.1, 1), a(0, 0.25))), 5000);
  }
}

/**
 * What the room sounded like, answered with the face alone. Silence and plain noise get
 * nothing: reacting to a fan would be the bot telling on itself that it was listening.
 */
export function reactToRoom(heard: RoomSound): boolean {
  switch (heard) {
    case 'laughter':
      return wear(pickFace(['social'], all(plain, tagged('play'), v(0.6, 1), a(0.55, 0.75))), 2200);
    case 'music':
      return wear(pickFace(['music']), 6000);
    case 'loud':
      return sequence([
        { face: startle(), ms: 1300 },
        { face: worry(), ms: 2200 },
      ]);
    case 'speech':
      return wear(pickFace(['social', 'think'], all(v(0.1, 0.5), a(0.45, 0.6))), 2600);
    default:
      return false;
  }
}

/** A glance at a change outside: the sky's own face, and its element on top for a while. */
export function reactToSky(code: WeatherCode, change: string): boolean {
  const tr = WEATHER_TRAITS[code];
  if (!tr) return false;
  const face =
    change === 'thunder'
      ? startle()
      : change === 'cleared'
        ? pickFace(['sun', 'up'], a(0.3, 0.8))
        : change === 'very_hot'
          ? pickFace(['hot'])
          : change === 'very_cold'
            ? pickFace(['cold'])
            : pickFace(tr.tags);
  if (!wear(face, 4000)) return false;
  const el = weatherOverlay(code, { isDay: signals.isDay, hour: new Date().getHours() });
  if (el) props([el], 7000);
  return true;
}
