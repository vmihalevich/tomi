import { app } from '@/app/state';
import { getEmotion } from '@/face/state';
import { metaOf } from '@/face/emotion-families';
import { playGesture } from '@/face/gesture';
import { finishEmotions } from '@/core/loop';
import { speakMouth, stopMouth, moodFromAffect, speechOwner } from './speech-channel';
import { gazeCue, gazeTalk, gazeTalked } from './gaze';
import type { GazeCue } from './gaze-model';
import { gentleNow } from './company';
import { signals } from './signals';
import { LOOK } from './gaze-model';
import {
  DELIVERY, createReveal, headMove, marksOf, stepReveal, type Mark, type MarkKind, type Reveal,
} from './delivery-model';

/**
 * Saying a reply: the reveal's pauses, the mouth that closes in them, the head and the eyes that
 * go with the words. `ui/reply.ts` owns the text and calls in here; what happens at which mark
 * is decided in `delivery-model.ts`.
 */

/** a shorter pause is a breath: closing the mouth for it would read as a flicker */
const MOUTH_PAUSE_MS = 150;
/** the stream may hiccup for this long before the mouth notices */
const MOUTH_STALL_MS = 220;
/** the mouth is stopped exactly; this is only longer than any phrase */
const MOUTH_MS = 20_000;
/** a pondering face is let go this long after the last word */
const SETTLE_MS = 1200;

const rng = Math.random;
let text = '';
let marks: Mark[] = [];
let v: Reveal = createReveal();
let saying = false;
let mouth = false;
let phraseAt = 0;
let moves = 0;
let movedAt = -Infinity;
let opened = false;
let stalledAt = 0;
let searched = false;
let settleAt = 0;

function mouthOn(): void {
  if (mouth || app.speaking) return;
  const owner = speechOwner();
  if (owner && owner !== 'reply') return;
  mouth = speakMouth({ ms: MOUTH_MS, ...moodFromAffect(), tag: 'reply' }) > 0;
}

function mouthOff(): void {
  if (!mouth) return;
  mouth = false;
  stopMouth('reply');
}

export function beginLine(now: number): void {
  mouthOff();
  text = '';
  marks = [];
  v = createReveal();
  saying = true;
  phraseAt = 0;
  moves = 0;
  opened = false;
  stalledAt = 0;
  searched = false;
  settleAt = 0;
  movedAt = now - DELIVERY.gestureGapMs / 2;
  gazeTalk();
}

/** Told something painful, he does not look away while he answers. */
function look(cue: GazeCue): void {
  if (cue === 'person' || !gentleNow()) gazeCue(cue);
}

function setText(full: string): void {
  if (full === text) return;
  text = full;
  marks = marksOf(full);
  if (!opened && full.length >= LOOK.thoughtChars) {
    opened = true;
    if (v.ch < LOOK.thoughtChars / 2 && rng() < LOOK.openAside) look('aside');
  }
}

function moveHead(phrase: string, kind: MarkKind | 'end', opening: boolean, now: number): void {
  if (signals.calm || moves >= DELIVERY.gesturesMax || now - movedAt < DELIVERY.gestureGapMs) return;
  const gentle = gentleNow();
  const move = headMove(phrase, kind, opening, gentle, rng);
  if (!move) return;
  moves++;
  movedAt = now;
  if (move === 'tilt') playGesture({ kind: 'tilt', mood: 'plain', speed: 0.9, dir: rng() < 0.5 ? 1 : -1 }, now);
  else if (move === 'shake') playGesture({ kind: 'shake', mood: 'plain', count: 2 }, now);
  else if (move === 'nod') playGesture({ kind: 'nod', mood: 'eager', count: 1 }, now);
  else playGesture({ kind: 'nod', mood: gentle ? 'weary' : 'calm', count: 1 }, now);
}

function phraseEnd(at: number, kind: MarkKind | 'end', now: number): void {
  const phrase = text.slice(phraseAt, at).trim();
  const opening = phraseAt === 0;
  phraseAt = at;
  if (kind === 'end') {
    moveHead(phrase, marks[marks.length - 1]?.at === at ? marks[marks.length - 1].kind : 'end', opening, now);
    return;
  }
  moveHead(phrase, kind, opening, now);
  const last = !marks.some((m) => m.at > at && m.at < text.length);
  look(kind === 'trail' ? 'aside' : last || kind === 'ask' || kind === 'bang' ? 'person' : 'clause');
}

/** Nothing new to say yet, and more is coming: after a moment the eyes go looking for the word. */
function stall(now: number): void {
  stalledAt ||= now;
  if (now - stalledAt > MOUTH_STALL_MS) mouthOff();
  if (!searched && now - stalledAt > DELIVERY.stallMs) {
    searched = true;
    look('aside');
  }
}

/** Advance a typed line. Returns how many characters are out. `silent`: nothing is drawn, the voice has the mouth. */
export function sayTyped(full: string, now: number, dt: number, more: boolean, silent: boolean): number {
  setText(full);
  const mark = stepReveal(v, marks, full.length, now, dt);
  if (mark) phraseEnd(mark.at, mark.kind, now);
  if (v.ch >= full.length) {
    if (more) stall(now);
    return v.ch;
  }
  stalledAt = 0;
  searched = false;
  if (silent) return v.ch;
  if (v.pauseUntil - now > MOUTH_PAUSE_MS) mouthOff();
  else if (now >= v.pauseUntil) mouthOn();
  return v.ch;
}

/** The same line cut, continued or resumed at another place. */
export const seekLine = (ch: number): void => {
  v = createReveal(ch);
  phraseAt = Math.min(phraseAt, ch);
};

/** A line shown word by word: `from`..`to` is the word that has just been read. */
export function sayWord(full: string, from: number, to: number, now: number): void {
  setText(full);
  const mark = marks.find((m) => m.at > from && m.at <= to && m.at < full.length);
  if (mark) phraseEnd(mark.at, mark.kind, now);
}

/** Every frame of a word-by-word line. */
export function wordsRunning(waiting: boolean, now: number): void {
  if (waiting) stall(now);
  else {
    stalledAt = 0;
    searched = false;
    mouthOn();
  }
}

export function endLine(now: number): void {
  if (!saying) return;
  saying = false;
  mouthOff();
  if (text) phraseEnd(text.length, 'end', now);
  gazeTalked(/[?？؟]["'»”’)\]]*\s*$/.test(text));
  settleAt = now + SETTLE_MS;
}

/** Stopped in the middle: the mouth shuts and the eyes go to whoever spoke. */
export function breakLine(): void {
  if (!saying) return;
  saying = false;
  mouthOff();
  gazeTalked(true);
}

/** An answer without words is still an answer: a look and a nod. */
export function answerSilently(now = performance.now()): void {
  gazeTalked(false);
  if (!signals.calm) playGesture({ kind: 'nod', mood: gentleNow() ? 'weary' : 'calm', count: 1 }, now);
}

/** While the finished line stays up: a face that was thinking has nothing left to think about. */
export function tickAfterLine(now: number): void {
  if (!settleAt || now < settleAt || app.busy || app.speaking) return;
  settleAt = 0;
  if (metaOf(getEmotion())?.family === 'thought') finishEmotions();
}
