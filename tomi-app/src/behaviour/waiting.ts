import { getEmotion, GB } from '@/face/state';
import { drivesGaze } from '@/face/drive';
import { playGesture } from '@/face/gesture';
import { onEmotion } from '@/core/loop';
import { GAZE_OSC } from '@/core/loop-model';
import { claimFace, releaseFace, faceClaim } from './index';
import { PRIORITY } from './priority';
import { claimOverlays, releaseOverlays } from './overlay-channel';
import { pickMember } from './emotion-flow';
import { metaOf } from '@/face/emotion-families';
import { attend } from './mood-hold';
import { signals } from './signals';
import { gazeHeard } from './gaze';
import {
  WAIT, classifyTurn, instantBeat, nextBeat, gazeAt, isReaction, toolBeat,
  type Beat, type TurnKind, type Reaction,
} from './waiting-model';

/**
 * The cover between the person's phrase and the first word of the reply: a short run of
 * varied beats (a tilt, a look aside, eyes rolling over the top, a nod to itself) instead of one
 * thinking face held for the whole wait. Pure choices live in `waiting-model.ts`.
 *
 * Everything goes out through the usual owners — faces through `claimFace` at `reaction`,
 * props through the overlay channel, head motion through `face/gesture.ts` — so the reply's
 * `ai` claim takes the face back the moment it lands. The one direct write is a deliberate
 * gaze offset on `GB`, added to the face's own aim and removed again the way
 * `mood-hold.ts` glances do; faces whose gaze is driven per frame are left alone.
 */

interface Waiting {
  kind: TurnKind;
  startedAt: number;
  beat: Beat | null;
  beatAt: number;
  beatEnd: number;
  used: string[];
  /** the mood the wait interrupted, handed back if the reply brings no face of its own */
  mood: string;
  /** a heavy mood keeps its face: beats then only move the eyes and the head */
  heavy: boolean;
  /** faces this wait put on, so stopping only restores over its own work */
  worn: Set<string>;
  dir: 1 | -1;
  /** what the model is doing right now, shown as soon as the current beat has been seen */
  next: Beat | null;
}

let w: Waiting | null = null;
const recent: string[] = [];
const rng = Math.random;

let epoch = 0;
/** the gaze offset currently added to GB, and the face epoch it was added under */
let gazeOff = { x: 0, y: 0, epoch: -1 };


function clearGaze(): void {
  if (gazeOff.epoch === epoch) {
    GB.gbx.t -= gazeOff.x;
    GB.gby.t -= gazeOff.y;
  }
  gazeOff = { x: 0, y: 0, epoch: -1 };
}

function setGaze(x: number, y: number): void {
  const cur = getEmotion();
  if (drivesGaze(cur) || cur in GAZE_OSC) {
    gazeOff = { x: 0, y: 0, epoch: -1 };
    return;
  }
  // a face change re-aimed GB from scratch, so the old offset is already gone
  if (gazeOff.epoch !== epoch) gazeOff = { x: 0, y: 0, epoch };
  GB.gbx.t += x - gazeOff.x;
  GB.gby.t += y - gazeOff.y;
  gazeOff.x = x;
  gazeOff.y = y;
}

function remember(id: string): void {
  recent.push(id);
  while (recent.length > WAIT.avoidKeep) recent.shift();
}

function playBeat(b: Beat, now: number): void {
  if (!w) return;
  const ms = b.ms * (WAIT.jitter[0] + rng() * (WAIT.jitter[1] - WAIT.jitter[0]));
  w.beat = b;
  w.beatAt = now;
  w.beatEnd = now + ms;
  w.used.push(b.id);
  remember(b.id);
  // alternate sides now and then, so two looks aside in one wait do not mirror each other
  if (rng() < 0.5) w.dir = w.dir === 1 ? -1 : 1;

  if (b.face && !w.heavy) {
    const name = pickMember(b.face.family, {
      maxI: b.face.maxI, prefI: b.face.maxI, valence: b.face.valence, arousal: b.face.arousal,
    }, rng);
    if (name && name !== getEmotion()) {
      clearGaze();
      if (claimFace(name, { priority: PRIORITY.reaction, holdMs: ms + 600, revertTo: w.mood })) w.worn.add(name);
    }
  } else {
    // keep the face, renew the claim so idle layers do not drift it mid-wait
    const c = faceClaim();
    if (c.priority <= PRIORITY.reaction) claimFace(getEmotion(), { priority: PRIORITY.reaction, holdMs: ms + 600 });
  }

  if (b.overlays) claimOverlays(b.overlays, { priority: PRIORITY.reaction, holdMs: ms + 300 });
  else releaseOverlays(PRIORITY.reaction);

  // reduced motion keeps the faces and drops the head movement
  if (b.gesture && !signals.calm) {
    const g = b.gesture;
    playGesture({ kind: g.kind, mood: g.mood, count: g.count, speed: g.speed, dir: w.dir }, now);
  }
  if (!b.gaze) clearGaze();
}

/**
 * A sad, scared or angry face is a mood the wait must not paper over with a curious one; a
 * happy face may turn thoughtful and come back.
 */
function isHeavy(name: string): boolean {
  const m = metaOf(name);
  return Boolean(m && m.valence <= -0.25 && m.intensity >= 2 && m.family !== 'body' && m.family !== 'sleep');
}

const PRIOR_KEY = 'tomi.nextReaction';

/** The reply's guess at the reaction the user's next message will want; read on the next send. */
export function notePrediction(next: unknown): void {
  try {
    if (isReaction(next)) localStorage.setItem(PRIOR_KEY, next);
    else localStorage.removeItem(PRIOR_KEY);
  } catch {
    /* private mode: no prior, the classifier alone decides */
  }
}

function prior(): Reaction | null {
  try {
    const v = localStorage.getItem(PRIOR_KEY);
    return isReaction(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * The person's phrase has landed and the model is being asked. `text` is read only for its
 * kind (question, joke, command…) and is not kept.
 */
export function startWaiting(text: string): TurnKind {
  stopWaiting(false);
  const now = performance.now();
  const cur = getEmotion();
  const kind = classifyTurn(text);
  // the reply's open-ended hold lasts "until the next command" — and this is it
  if (faceClaim().priority === PRIORITY.ai) releaseFace(PRIORITY.ai);
  w = {
    kind, startedAt: now, beat: null, beatAt: 0, beatEnd: 0, used: [],
    mood: cur, heavy: isHeavy(cur),
    worn: new Set(), dir: rng() < 0.5 ? 1 : -1, next: null,
  };
  // local and synchronous: the first beat is on screen before the request is even sent
  playBeat(instantBeat(kind, text, prior(), recent, rng), now);
  return kind;
}

/**
 * Words are arriving or the turn failed. `restore` puts the interrupted mood back; false
 * leaves the face for whatever the reply plays next.
 */
export function stopWaiting(restore = true): void {
  if (!w) return;
  const s = w;
  w = null;
  clearGaze();
  releaseOverlays(PRIORITY.reaction);
  const cur = getEmotion();
  if (!s.worn.has(cur)) return;
  if (restore) claimFace(s.mood, { priority: PRIORITY.reaction, holdMs: 1500 });
  else releaseFace(PRIORITY.reaction);
}

export function tickWaiting(now: number): void {
  if (!w) return;
  if (now - w.startedAt > WAIT.maxMs) {
    stopWaiting(true);
    return;
  }
  const b = w.beat;
  if (b?.gaze) {
    const p = (now - w.beatAt) / Math.max(1, w.beatEnd - w.beatAt);
    const g = gazeAt(b.gaze, p, w.dir);
    setGaze(g.x, g.y);
  }
  if (w.next && now - w.beatAt > WAIT.seenMs) {
    const n = w.next;
    w.next = null;
    playBeat(n, now);
  } else if (now >= w.beatEnd) playBeat(nextBeat(w.kind, now - w.startedAt, w.used, recent, rng), now);
}

/** The model has reached for something: remembering, looking it up, writing it down. */
export function noteTool(name: string): void {
  const b = toolBeat(name);
  if (w && b && w.beat?.id !== b.id) w.next = b;
}

// ---- listening while the person is still talking ----

let heardAt = 0;
let nodAt = 0;

/**
 * Interim speech from the recogniser: attentive face on the first words, and a small nod now
 * and then as the phrase goes on — the backchannel a listener gives without interrupting.
 */
export function noteHearing(now = performance.now()): void {
  if (w) return;
  gazeHeard();
  if (now - heardAt > 2500) {
    attend('listen');
    nodAt = now + 1800 + rng() * 1400;
  } else if (now > nodAt) {
    if (!signals.calm) playGesture({ kind: 'nod', mood: 'calm', count: 1 }, now);
    nodAt = now + 2600 + rng() * 2400;
  }
  heardAt = now;
}

export function initWaiting(): void {
  onEmotion(() => {
    epoch++;
  });
  if (import.meta.env.DEV) {
    (window as unknown as { __wait?: unknown }).__wait = {
      start: startWaiting,
      stop: stopWaiting,
      hear: noteHearing,
      state: () => (w ? { kind: w.kind, beat: w.beat?.id, used: [...w.used], heavy: w.heavy, face: getEmotion() } : null),
      recent: () => [...recent],
    };
  }
}
