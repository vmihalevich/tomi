import { app } from '@/app/state';
import { getEmotion, GB, NEUTRALS, isTransient } from '@/face/state';
import { onEmotion, queueEmotions, sequenceQueued } from '@/core/loop';
import { claimFace, faceClaim } from './index';
import { PRIORITY } from './priority';
import {
  FLOW, planFlow, shimmerPick, settleStep, attendFace,
  type Cue, type Plan, type Shown,
} from './emotion-flow';

/**
 * The runtime half of `emotion-flow.ts`: remembers what was shown, plays a reply through the
 * policy, shimmers a held face between siblings, settles it down once nothing holds it, and
 * turns listening/thinking into an overlay on the mood rather than a replacement for it.
 *
 * Every face still goes out through `claimFace`; this module only decides which one.
 */

const KEEP = 4;
const history: Shown[] = [];

type Phase = 'off' | 'held' | 'settling';
let phase: Phase = 'off';
/** the face a reply settled on; shimmer leaves it and comes back to it */
let anchor = '';
let sibling = '';
let shimmerAt = 0;
let backAt = 0;
let settled = '';
let settleAt = 0;
/** bumps on every face change, so a glance knows whether its GB offset is still in place */
let faceEpoch = 0;
let glance: { dx: number; dy: number; epoch: number; until: number } | null = null;
/** the face a thinking face replaced, handed back when the reply starts */
let attended: { face: string; mood: string } | null = null;

const rng = Math.random;

function record(): void {
  const now = performance.now();
  const name = getEmotion();
  faceEpoch++;
  const last = history[history.length - 1];
  if (last?.name === name) {
    last.to = now;
    return;
  }
  if (last) last.to = now;
  history.push({ name, to: now });
  if (history.length > KEEP) history.shift();
}

function snapshot(now: number): Shown[] {
  const h = history.map((x) => ({ ...x }));
  if (h.length) h[h.length - 1].to = now;
  return h;
}

const nextShimmer = (now: number): number =>
  now + FLOW.shimmer.everyMinMs + rng() * FLOW.shimmer.everyJitterMs;

/** Play the faces a reply asked for, smoothed against what was shown before. */
export function playReply(cues: readonly Cue[], opts: { abrupt?: boolean } = {}): Plan {
  const now = performance.now();
  const plan = planFlow(cues, { now, history: snapshot(now), abrupt: opts.abrupt, rng, transient: isTransient });
  // a reply arriving ends any glance or thinking face on its own terms
  endAttend(false);
  if (!plan.steps.length) return plan;
  const last = plan.steps[plan.steps.length - 1];
  anchor = last.name;
  sibling = '';
  phase = 'held';
  // an extended hold keeps its shimmer clock; a fresh one waits a full interval first
  if (!plan.extended || !shimmerAt) shimmerAt = nextShimmer(now);
  queueEmotions(plan.steps);
  return plan;
}

/** The sequence ran out (core/loop.ts): settle instead of snapping to a random calm face. */
export function settleAfterSequence(): void {
  sibling = '';
  beginSettle(performance.now());
}

function beginSettle(now: number): void {
  phase = 'settling';
  settled = getEmotion();
  settleAt = now;
  stepSettle(now);
}

function stepSettle(now: number): void {
  if (getEmotion() !== settled) {
    phase = 'off';
    return;
  }
  const next = settleStep(settled, rng, { transient: isTransient, calmPool: NEUTRALS });
  if (!next || !claimFace(next, { priority: PRIORITY.idle, holdMs: FLOW.settle.stepMs })) {
    phase = 'off';
    return;
  }
  settled = next;
  settleAt = now + FLOW.settle.stepMs;
  if (NEUTRALS.includes(next)) phase = 'off';
}

export function tickMoodHold(now: number): void {
  if (glance && glance.until && now > glance.until) endGlance();

  if (phase === 'settling') {
    if (now > settleAt) stepSettle(now);
    return;
  }
  if (phase !== 'held' || sequenceQueued()) return;

  const cur = getEmotion();
  if (cur !== anchor && cur !== sibling) {
    phase = 'off';
    return;
  }
  const claim = faceClaim();
  const held = claim.priority === PRIORITY.ai && now < claim.until;
  if (!held) {
    beginSettle(now);
    return;
  }
  if (app.scene !== 'face' || glance) return;

  const remain = claim.until - now;
  if (sibling && now > backAt) {
    sibling = '';
    claimFace(anchor, { priority: PRIORITY.ai, holdMs: remain });
    shimmerAt = nextShimmer(now);
  } else if (!sibling && now > shimmerAt) {
    const s = shimmerPick(anchor, cur, rng, isTransient);
    shimmerAt = nextShimmer(now);
    if (s && claimFace(s, { priority: PRIORITY.ai, holdMs: remain })) {
      sibling = s;
      backAt = now + FLOW.shimmer.holdMinMs + rng() * FLOW.shimmer.holdJitterMs;
    }
  }
}

function startGlance(ms: number): void {
  if (glance) return;
  const g = FLOW.attend.glance;
  const dx = (rng() < 0.5 ? -1 : 1) * g.x;
  GB.gbx.t += dx;
  GB.gby.t += g.y;
  glance = { dx, dy: g.y, epoch: faceEpoch, until: ms ? performance.now() + ms : 0 };
}

function endGlance(): void {
  // a face change re-aimed GB from scratch; undoing the offset then would push it the other way
  if (glance && glance.epoch === faceEpoch) {
    GB.gbx.t -= glance.dx;
    GB.gby.t -= glance.dy;
  }
  glance = null;
}

/**
 * The person is typing, or the model is working: a listening/thinking face if the mood is light
 * enough to give way to it, otherwise keep the mood and glance aside.
 */
export function attend(kind: 'listen' | 'think'): void {
  const cur = getEmotion();
  const face = attendFace(cur, kind, rng);
  if (!face) {
    startGlance(kind === 'listen' ? 4000 : 0);
    return;
  }
  if (cur === face) return;
  // a transient listening face hands back to the mood it interrupted, not to a random calm face
  const mood = attended?.mood ?? cur;
  const holdMs = kind === 'think' ? 30_000 : 4000;
  if (claimFace(face, { priority: PRIORITY.reaction, holdMs, revertTo: mood })) {
    if (kind === 'think') attended = { face, mood };
  }
}

/** The reply has started: drop the thinking face or the glance. `restore` puts the mood back. */
export function endAttend(restore = true): void {
  endGlance();
  const a = attended;
  attended = null;
  if (!a || !restore || getEmotion() !== a.face) return;
  claimFace(a.mood, { priority: PRIORITY.reaction, holdMs: 2000 });
}

export function initMoodHold(): void {
  onEmotion(record);
  record();
  if (import.meta.env.DEV) {
    (window as unknown as { __flow?: unknown }).__flow = {
      state: () => ({ phase, anchor, sibling, history: snapshot(performance.now()), glance, attended }),
      reply: (cues: Cue[], abrupt = false) => playReply(cues, { abrupt }),
      attend,
      endAttend,
    };
  }
}
