import { MAIN, ACC } from '@/settings/store';
import { C } from '@/config/themes';
import { MONO, caption, fitLines, fitText, font, smooth, label } from './draw';
import { t } from '@/i18n';
import { sceneFace } from './face-link';
import { noteSceneMoment } from './signals';
import type { Scene } from './registry';

/**
 * A breathing pacer, and the closest thing in the scene list to a scene that *is* the face.
 *
 * The brief was range: something to look at, something to do, something ambient. This is the
 * fourth thing — something to do *with* the bot. Every other scene either ignores the face or
 * reacts to it after the fact; here the face is the instrument. Tomi's expression turns on
 * every phase, so what you follow is not the ring, it is the bot: it draws a breath in with
 * you, holds it, and lets it go.
 *
 * Nothing here is medical and nothing claims to be. Three patterns, all of them common, all
 * of them the person's choice, and the labels say what they are in numbers rather than in
 * promises.
 */

interface Pattern {
  id: string;
  /** inhale, hold, exhale, hold — seconds. A zero phase is skipped entirely */
  secs: readonly [number, number, number, number];
}

const PATTERNS: readonly Pattern[] = [
  { id: '4·4·4·4', secs: [4, 4, 4, 4] },
  { id: '4·7·8', secs: [4, 7, 8, 0] },
  { id: '6·6', secs: [6, 0, 6, 0] },
];

const PHASE_LABEL = ['scBrIn', 'scBrHold', 'scBrOut', 'scBrHold'] as const;

/**
 * The face each phase asks for. Fixed names, not a tag draw: the point is that it repeats.
 *
 * All four are deliberately non-transient. SIGHING is the obvious face for an exhale and it
 * is a 2.6-second transient — it hands the face back on its own, so on the 4·7·8 pattern the
 * bot would stop breathing out five seconds before you did.
 */
const PHASE_FACE = ['AMAZED', 'CALM', 'COZY', 'SERENE'] as const;

const BR = {
  pat: 0,
  /** 0 in · 1 hold · 2 out · 3 hold */
  phase: 0,
  /** seconds elapsed inside the current phase */
  t: 0,
  running: false,
  cycles: 0,
  /** the eased 0..1 fullness of the lungs, which is what the ring draws */
  fill: 0,
};

function brReset(): void {
  BR.phase = 0;
  BR.t = 0;
  BR.cycles = 0;
  BR.fill = 0;
  BR.running = false;
}

/** Skips zero-length phases, so 4·7·8 does not sit for no time at all on a fourth beat. */
function brAdvance(): void {
  const secs = PATTERNS[BR.pat].secs;
  for (let i = 0; i < 4; i++) {
    BR.phase = (BR.phase + 1) % 4;
    if (BR.phase === 0) BR.cycles++;
    if (secs[BR.phase] > 0) break;
  }
  BR.t = 0;
  sceneFace(PHASE_FACE[BR.phase], { holdMs: secs[BR.phase] * 1000 + 400, keep: true });
  if (BR.phase === 0) noteSceneMoment('inhale');
  else if (BR.phase === 2) noteSceneMoment('exhale');
}

function brStart(): void {
  BR.running = true;
  BR.phase = 0;
  BR.t = 0;
  const secs = PATTERNS[BR.pat].secs;
  sceneFace(PHASE_FACE[0], { holdMs: secs[0] * 1000 + 400, keep: true });
  noteSceneMoment('inhale');
}

const breathe: Scene = {
  id: 'breathe',
  kind: 'app',
  enter: brReset,
  exit: brReset,
  // a breath in progress is the definition of "do not take this screen away"
  hold: () => BR.running,
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    if (y > 232) {
      // the pattern row: changing it stops the cycle rather than switching mid-breath
      BR.pat = (BR.pat + 1) % PATTERNS.length;
      brReset();
      return;
    }
    if (BR.running) {
      BR.running = false;
      sceneFace('CALM', { holdMs: 2200 });
    } else {
      brStart();
    }
  },
  draw({ c, now, dt }) {
    const pat = PATTERNS[BR.pat];
    const secs = pat.secs;
    const len = secs[BR.phase] || 1;

    if (BR.running) {
      BR.t += dt;
      if (BR.t >= len) brAdvance();
    }

    // where the lungs are: rising through an inhale, flat through a hold, falling through an
    // exhale. Eased rather than linear, because a linear breath is the one thing a person
    // following it can feel is wrong
    const p = Math.min(1, BR.t / len);
    // At rest the ring holds a third of a breath: the call to tap has to fit inside it at a
    // readable size on a 320 px phone, and the first inhale then starts with a short exhale.
    const target = !BR.running ? 0.35
      : BR.phase === 0 ? smooth(p)
        : BR.phase === 1 ? 1
          : BR.phase === 2 ? 1 - smooth(p) : 0;
    BR.fill += (target - BR.fill) * Math.min(1, dt * 9);

    const R = 44 + BR.fill * 62;

    // the outer guide, and the ring itself
    c.strokeStyle = C(MAIN, 0.14);
    c.lineWidth = 2;
    c.beginPath();
    c.arc(240, 122, 108, 0, 7);
    c.stroke();

    c.fillStyle = C(ACC, 0.1 + BR.fill * 0.14);
    c.beginPath();
    c.arc(240, 122, R, 0, 7);
    c.fill();
    c.strokeStyle = C(ACC, 0.5 + BR.fill * 0.5);
    c.lineWidth = 5;
    c.beginPath();
    c.arc(240, 122, R, 0, 7);
    c.stroke();

    // the phase's own progress, as an arc on the guide circle
    if (BR.running) {
      c.strokeStyle = C(MAIN, 0.55);
      c.lineWidth = 4;
      c.lineCap = 'round';
      c.beginPath();
      c.arc(240, 122, 108, -Math.PI / 2, -Math.PI / 2 + p * 2 * Math.PI);
      c.stroke();
    }

    // four dots for the four phases, the live one filled
    for (let i = 0; i < 4; i++) {
      if (!secs[i]) continue;
      const a = -Math.PI / 2 + (i * Math.PI) / 2;
      const dx = 240 + Math.cos(a) * 108;
      const dy = 122 + Math.sin(a) * 108;
      c.beginPath();
      c.arc(dx, dy, i === BR.phase && BR.running ? 6 : 4, 0, 7);
      if (i === BR.phase && BR.running) {
        c.fillStyle = C(ACC, 1);
        c.fill();
      } else {
        c.strokeStyle = C(MAIN, 0.35);
        c.lineWidth = 2;
        c.stroke();
      }
    }

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (BR.running) {
      c.fillStyle = C(MAIN, 0.9);
      fitText(c, t(PHASE_LABEL[BR.phase]), 240, 114, Math.max(76, 2 * R - 14), 700, 19);
      c.fillStyle = C(MAIN, 0.55);
      c.font = `700 26px ${MONO}`;
      c.fillText(String(Math.max(1, Math.ceil(len - BR.t))), 240, 144);
    } else {
      c.fillStyle = C(MAIN, 0.6);
      fitLines(c, t('scBrTap'), 240, 122, 2 * R - 24, 600, 15);
    }

    font(c, 600, 13);
    c.textAlign = 'left';
    c.fillStyle = C(MAIN, 0.55);
    label(c, t('scBrCycles', { n: BR.cycles }), 20, 26);
    c.textAlign = 'right';
    c.fillStyle = C(MAIN, 0.55);
    label(c, pat.id, 440, 26);

    // a still, slow pulse along the bottom edge, so the screen is not motionless while paused
    const idle = 0.5 + 0.5 * Math.sin(now / 2200);
    c.fillStyle = C(MAIN, BR.running ? 0.1 : 0.06 + idle * 0.1);
    c.beginPath();
    c.roundRect(140, 244, 200, 4, 2);
    c.fill();

    caption(c, t('scBrHint'), C(MAIN, 0.55), 262, 12);
  },
};

export const BREATHE_APPS = [breathe];
