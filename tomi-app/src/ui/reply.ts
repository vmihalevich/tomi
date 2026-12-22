import { app } from '@/app/state';
import { S } from '@/settings/store';
import { EMOTIONS } from '@/face/emotions';
import { selectEmotion } from '@/core/loop';
import { ttsAvailable } from '@/audio/tts';
import { tokenize, type Token } from '@/reading/tokens';
import { intervals } from '@/reading/pace';
import { readingBase } from '@/reading/progress';
import { langTag } from '@/i18n';
import { renderTyped, renderWord, captionHeight, type TextMode } from './typewriter';
import { announce } from './a11y';
import { stage } from '@/core/layout';
import {
  beginLine, breakLine, endLine, sayTyped, sayWord, seekLine, tickAfterLine, wordsRunning,
} from '@/behaviour/delivery';

/** `word` = one word at a time at the reading speed (settings `replyMode`), then `hold` */
type Phase = 'type' | 'word' | 'hold';

const R = {
  text: '',
  ch: 0,
  /** the frame the reveal was last advanced on */
  last: 0,
  t: 0,
  phase: 'type' as Phase,
  /** while true the reply stays up regardless of textLife — a question awaits an answer */
  pinned: false,
  words: [] as Token[],
  /** cumulative end time of each word, ms from the start */
  ends: [] as number[],
  wi: 0,
  /** the height this reply needs as a caption (Infinity: not a caption); measured on its first frame */
  capH: null as number | null,
  /** the reply expired on its own and may stay in the column dimmed (`stage.echoAlpha`) */
  echo: false,
  /** the dimmed reply a new one replaces: it fades out before the new one starts typing */
  ghost: '',
  ghostA: 0,
  ghostT: 0,
  /** the text is arriving from the server: the reveal chases it instead of keeping its pace */
  stream: false,
  /** more of a streamed reply is on its way: the last word waits, the reply does not expire */
  more: false,
  /** the reply opened a scene: it makes way once it can be read */
  brief: false,
};

/** how long a dimmed reply takes to clear for the next one, ms */
const GHOST_MS = 320;

/**
 * Word by word only when nothing else sets the pace: a spoken reply is typed, because the
 * voice already decides how fast the words come.
 */
function wordMode(text: string, partial: boolean): boolean {
  if (S.replyMode !== 'word' || app.speaking || (S.voiceOn && ttsAvailable())) return false;
  R.words = wholeWords(text, partial);
  // a streamed reply may open on half a word; it is paced by its words all the same
  if (!partial && R.words.length < 2) return false;
  let acc = 0;
  R.ends = intervals(R.words, readingBase()).map((ms) => (acc += ms));
  R.wi = 0;
  return true;
}

/** A word still being written is not shown: "Hel" would flash before "Hello". */
function wholeWords(text: string, partial: boolean): Token[] {
  const w = tokenize(text, langTag());
  if (partial && w.length && !/\s$/.test(text)) w.pop();
  return w;
}

/** New words of a streamed reply queue after the last one, or start now if it is waiting. */
function extendWords(text: string, partial: boolean): void {
  const words = wholeWords(text, partial);
  if (words.length <= R.ends.length) return;
  const iv = intervals(words, readingBase());
  let acc = Math.max(R.ends[R.ends.length - 1] ?? 0, performance.now() - R.t);
  for (let i = R.ends.length; i < words.length; i++) R.ends.push((acc += iv[i]));
  R.words = words;
}

/**
 * `emotion` is optional: a model reply passes none, because the emotion queue owns the face
 * for that turn. Selecting it here as well picked a second random variant of the same
 * emotion one frame later, which re-aimed every spring mid-motion.
 */
export function showAnswer(text: string, emotion?: string, pinned = false): void {
  begin(text, pinned);
  if (emotion) selectEmotion(EMOTIONS[emotion] ? emotion : 'NEUTRAL');
  announce(text); // the canvas copy is invisible to a screen reader
}

function begin(text: string, pinned = false, stream = false): void {
  const now = performance.now();
  // a streamed reply has kept someone waiting already: the dimmed one is cut, not faded
  R.ghost = !stream && !app.chatActive && stage.echoAlpha > 0.02 ? R.text : '';
  R.ghostA = stage.echoAlpha;
  R.ghostT = now;
  R.echo = false;
  R.text = text;
  R.ch = 0;
  R.last = now;
  R.t = now;
  R.stream = stream;
  R.more = stream;
  R.phase = wordMode(text, stream) ? 'word' : 'type';
  R.pinned = pinned;
  R.brief = false;
  R.capH = null;
  // the new reply waits for the old one to clear (`ch` stays 0 until `R.t`)
  if (R.ghost) R.t += GHOST_MS;
  beginLine(now);
  app.chatActive = true;
}

/** `core/layout.ts` asks this through its stage hooks; see `StageHooks.echo`. */
export function replyEcho(keep: boolean): boolean {
  if (!keep) R.echo = false;
  return R.echo && !app.chatActive;
}

/** The expired reply, dimmed and complete: no caret, no reveal, and the mouth stays out of it. */
export function drawEcho(c: CanvasRenderingContext2D, now: number, mode: TextMode): void {
  if (!R.text || stage.echoAlpha < 0.01) return;
  c.globalAlpha = stage.echoAlpha;
  renderTyped(c, R.text, R.text.length, now, false, mode, true);
  c.globalAlpha = 1;
}

/** `core/layout.ts` asks this through its stage hooks, every frame while the reply is up. */
export function replyCaptionHeight(w: number): number {
  R.capH ??= captionHeight(R.text, w, R.phase === 'word');
  return R.capH;
}

/**
 * A reply still arriving from the server: text that extends what is up keeps revealing from
 * where it is, anything else starts over. The final text may be the streamed one cut short
 * (the parsed reply is capped), which trims instead of restarting. Announced to a screen
 * reader once, when `done`.
 */
export function streamAnswer(text: string, done = false): void {
  const live = app.chatActive && R.stream && R.text !== '';
  if (live && text !== R.text && R.text.startsWith(text)) {
    R.text = text;
    if (R.phase === 'type') seekLine(Math.min(R.ch, text.length));
    R.capH = null;
  } else if (!live || !text.startsWith(R.text)) begin(text, false, true);
  else if (text !== R.text) {
    R.text = text;
    R.capH = null; // caption or column follows the text as it grows
    if (R.phase === 'word') extendWords(text, !done);
  }
  R.more = !done;
  if (done) {
    // the last word was held back as possibly unfinished
    if (R.phase === 'word') extendWords(text, false);
    announce(text);
  }
}

/**
 * The reply and a scene share one place on screen, so the line that opened a scene leaves as
 * soon as it can be read, whatever `textLife` says.
 */
export function replyMakesWay(): void {
  R.brief = true;
}
const briefMs = (chars: number): number => 1200 + chars * 45;

export function hideAnswer(): void {
  breakLine();
  app.chatActive = false;
  R.pinned = false;
  R.echo = false;
}

/**
 * The person spoke over the reply: it stops at the word it has reached. Returns what was said,
 * '' when nothing was yet.
 */
export function cutReply(): string {
  if (!app.chatActive || !R.stream || R.phase === 'hold') return '';
  const at = R.phase === 'word' ? (R.words[R.wi]?.end ?? 0) : R.ch;
  const full = R.text;
  let said = full.slice(0, at);
  if (at < full.length && /[\p{L}\p{N}]/u.test(full[at])) said = said.replace(/[\p{L}\p{N}]+$/u, '');
  said = said.replace(/[\s,;:]+$/, '');
  breakLine();
  R.more = false;
  if (!said) {
    app.chatActive = false;
    return '';
  }
  R.text = said === full ? full : `${said}\u2014`;
  R.ch = R.text.length;
  R.phase = 'hold';
  R.t = performance.now();
  R.capH = null;
  return R.text;
}

/**
 * A tap dismisses a finished reply — but never one that is still being revealed or awaiting
 * input — and clears a dimmed one.
 */
export function dismissReply(): boolean {
  if (!app.chatActive) {
    if (!R.echo || stage.echoAlpha < 0.05) return false;
    R.echo = false;
    return true;
  }
  if (R.pinned || R.more || R.phase !== 'hold') return false;
  app.chatActive = false;
  return true;
}

/**
 * `c` null = advance the phases without drawing (voice-only, or the text is faded out).
 * `wait` holds a reveal that has not started yet.
 */
export function drawReply(
  c: CanvasRenderingContext2D | null,
  now: number,
  mode: TextMode,
  wait = false,
): void {
  const full = R.text;

  // the face is still gliding aside: the reveal waits for the text to become visible
  if (wait) {
    if (R.phase === 'type' && R.ch === 0) R.t = now;
    else if (R.phase === 'word' && R.wi === 0) R.t = now;
  }

  if (R.phase === 'word') {
    if (app.speaking) {
      // the voice started after all: carry on typing from the word that was up
      R.phase = 'type';
      seekLine(R.words[R.wi]?.start ?? 0);
      R.last = now;
    } else {
      const el = now - R.t;
      const was = R.wi;
      while (R.wi < R.ends.length && R.ends[R.wi] <= el) R.wi++;
      if (R.wi > was) sayWord(full, R.words[was].start, R.words[R.wi]?.start ?? full.length, now);
      if (now >= R.t) wordsRunning(R.wi >= R.words.length, now);
      if (R.wi >= R.words.length) {
        if (R.more) R.wi = Math.max(0, R.words.length - 1);
        else {
          R.phase = 'hold';
          R.ch = full.length;
          R.t = now;
          endLine(now);
        }
      }
    }
  }

  if (R.phase === 'type') {
    if (now >= R.t) {
      // capped, so the first frame after a hidden tab does not dump the reply at once
      const dt = Math.min(100, now - Math.max(R.last, R.t));
      R.ch = sayTyped(full, now, dt, R.more, !c) | 0;
    }
    R.last = now;
    if (R.ch >= full.length && !R.more) {
      R.phase = 'hold';
      R.t = now;
      endLine(now);
    }
  } else if (R.phase === 'hold') {
    tickAfterLine(now);
    // speaking, onboarding and login questions, and a reply still arriving, keep the text up
    if (app.speaking || R.pinned || R.more) R.t = now;
    else if (R.brief) {
      if (now - R.t > briefMs(full.length)) app.chatActive = false;
    }
    // textLife 0 = stay until the user taps
    else if (S.textLife > 0 && now - R.t > S.textLife * 1000 + full.length * 25) {
      app.chatActive = false;
      R.echo = true;
    }
  }

  if (!c) return;
  if (R.ghost) {
    const a = R.ghostA * (1 - (now - R.ghostT) / GHOST_MS);
    if (a <= 0) R.ghost = '';
    else {
      const base = c.globalAlpha;
      c.globalAlpha = base * a;
      renderTyped(c, R.ghost, R.ghost.length, now, false, mode, true);
      c.globalAlpha = base;
    }
  }
  // the new reply has not started yet: drawing it now would start the mouth early
  if (now < R.t) return;
  if (R.phase === 'word') {
    // nothing whole has arrived yet
    if (R.words[R.wi]) renderWord(c, R.words[R.wi], mode);
  }
  else renderTyped(c, full, R.ch, now, true, mode, true);
}
