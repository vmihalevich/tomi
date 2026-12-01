import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { MONO, caption, ease, fitText, font, pad2, rnd, label } from './draw';
import { t } from '@/i18n';
import { sceneFace, sceneExpression, sceneChoreo, sceneOverlaysHeld } from './face-link';
import { noteSceneMoment, noteSceneDone, setSceneProgress } from './signals';
import type { Scene } from './registry';

/**
 * Tomi listening to music — and nothing is playing.
 *
 * The owner asked for this one in exactly those words: animation only, nothing actually
 * plays. So the first design decision is the caption. There are two scenes in the list that
 * do make sound — `music` off the microphone and `player` off a local file — and a third one
 * that *looked* like them while being silent would be the app telling a small lie every time
 * it was opened. It says so on screen instead, in the one place a person is already looking.
 *
 * The second decision follows from it: this scene must not publish `sceneSignals.audio`.
 * That channel means "the room, or the track, is this loud right now", and a rule reading it
 * is entitled to assume there is something to hear. Bobbing the face to a number this file
 * invented would be the same lie one layer down. What it publishes instead is
 * `activity: 'vinyl'` and a `progress` — which is all the idle layer needs, and all of it is
 * true.
 *
 * The face still moves, and moves *musically*: the choreography catalogue already has
 * `music_break`, `concert` and `sing`, so the head-bobbing comes from the act player at
 * the scene's own rung rather than from anything here reaching into the face.
 *
 * A record runs about a hundred seconds and then ends, on purpose. An animation that loops
 * forever is a screensaver; a side that finishes gives the idle layer its "done".
 */

/** how long a side runs. Long enough to be a sitting, short enough to end while you watch */
const SIDE_MS = 104_000;
/**
 * The deck, laid out left-to-right.
 *
 * The first pass put the readout at x 300 y 60 and the arm pivot at 372,66, which drew the
 * remaining time straight through the pivot boss. Platter left, arm pivoting off its top
 * right, readout and meter in their own column — nothing on this screen overlaps anything
 * else now, which for a scene whose whole job is to be looked at is not a detail.
 */
const PLATTER_X = 152;
const PLATTER_Y = 130;
const PLATTER_R = 86;
const PIVOT_X = 268;
const PIVOT_Y = 50;
/** the right-hand column */
const COL_X = 292;
const COL_W = 162;
/** the arm sweeps from the outer groove to the run-out */
const GROOVE_OUT = 78;
const GROOVE_IN = 30;

const BARS = 16;

const VN = {
  startedAt: 0,
  /** paused: the platter coasts to a stop and the arm stays where it is */
  spinning: true,
  /** accumulated play time, so pausing does not fast-forward the side */
  played: 0,
  /** platter angle, integrated rather than derived from the clock so it can coast */
  ang: 0,
  rpm: 0,
  side: 0,
  sides: 0,
  finishedAt: 0,
  /** the imaginary level per band, and its peak hold */
  bars: new Float32Array(BARS),
  peak: new Float32Array(BARS),
  /** the next act, so the face performs now and then instead of once */
  nextAct: 0,
  /** dust motes in the lamp light over the deck */
  dust: Array.from({ length: 14 }, () => ({ x: 0, y: 0, v: 0, ph: 0 })),
};

/** The acts a listening bot may perform, in the choreography catalogue's own ids. */
const ACTS = ['music_break', 'concert', 'sing'] as const;

function reset(now: number): void {
  VN.startedAt = now;
  VN.played = 0;
  VN.spinning = true;
  VN.rpm = 0;
  VN.finishedAt = 0;
  VN.nextAct = now + rnd(4000, 9000);
  VN.bars.fill(0.1);
  VN.peak.fill(0);
  for (const d of VN.dust) {
    d.x = 60 + Math.random() * 360;
    d.y = Math.random() * 250;
    d.v = 4 + Math.random() * 9;
    d.ph = Math.random() * 6;
  }
}

/**
 * The imaginary waveform.
 *
 * Deterministic and musical rather than random: a bar height is a sum of three slow sines
 * whose periods are simple ratios, so the whole row breathes in a bar-length pattern the eye
 * can follow, and the low bands lag the high ones the way a real spectrum does. `Math.random`
 * in this position looks like static, which is exactly what the equaliser widget's honest
 * "DEMO" animation looks like — and this scene is meant to look like music.
 */
function level(i: number, tSec: number): number {
  const band = i / (BARS - 1);
  const beat = 0.5 + 0.5 * Math.sin(tSec * 3.2 - band * 1.1);
  const bar = 0.5 + 0.5 * Math.sin(tSec * 0.8 + band * 2.4);
  const phrase = 0.6 + 0.4 * Math.sin(tSec * 0.19 + band * 0.7);
  // the low end carries, the top end sparkles
  const tilt = 1 - band * 0.45;
  return Math.min(1, beat ** 2.2 * 0.62 * tilt + bar * 0.3 * tilt + phrase * 0.12);
}

const vinyl: Scene = {
  id: 'vinyl',
  kind: 'app',
  enter() {
    reset(performance.now());
    VN.side = 0;
    VN.sides = 0;
    VN.ang = 0;
    noteSceneMoment('track');
    sceneFace('VIBING', { holdMs: 4000, overlays: ['headphones', 'notes'], keep: true });
  },
  exit() {
    VN.spinning = false;
  },
  // A side in progress keeps its screen; a finished one lets the twenty-second self-opened
  // window run, which is what sends Tomi back to living once the record is over.
  hold: () => VN.spinning && !VN.finishedAt,
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    const now = performance.now();
    if (VN.finishedAt) {
      // flip it over
      VN.side = 1 - VN.side;
      VN.sides++;
      reset(now);
      noteSceneMoment('track');
      sceneExpression(['music', 'up'], { holdMs: 2000, overlays: ['headphones', 'notes'] });
      return;
    }
    if (VN.spinning) {
      VN.played += now - VN.startedAt;
      VN.spinning = false;
      sceneFace('THINKING', { holdMs: 1800 });
    } else {
      VN.startedAt = now;
      VN.spinning = true;
      sceneFace('VIBING', { holdMs: 3000, overlays: ['headphones', 'notes'], keep: true });
    }
  },
  draw({ c, now, dt }) {
    const elapsed = VN.played + (VN.spinning ? now - VN.startedAt : 0);
    const fr = Math.min(1, elapsed / SIDE_MS);
    setSceneProgress(fr);

    if (VN.spinning && fr >= 1 && !VN.finishedAt) {
      VN.finishedAt = now;
      VN.spinning = false;
      VN.played = SIDE_MS;
      noteSceneDone();
      sceneExpression(['calm', 'quiet', 'music'], { holdMs: 3000 });
    }

    // the platter spins up and coasts down instead of switching between two states
    VN.rpm += ((VN.spinning ? 1 : 0) - VN.rpm) * ease(dt, VN.spinning ? 2.2 : 0.9);
    VN.ang += dt * 3.49 * VN.rpm; // 33⅓ rpm, in radians a second

    if (VN.spinning) {
      // headphones stay on for as long as the record does; the claim is renewed for us
      sceneOverlaysHeld('vinyl', ['headphones', 'notes'], now);
      if (now > VN.nextAct) {
        VN.nextAct = now + rnd(14_000, 26_000);
        const act = ACTS[(Math.random() * ACTS.length) | 0];
        if (!sceneChoreo(act)) sceneExpression(['music', 'play'], { holdMs: 2400 });
      }
    }

    // ---- the deck ----
    c.fillStyle = C(MAIN, 0.06);
    c.beginPath();
    c.roundRect(14, 22, 452, 226, 10);
    c.fill();
    c.strokeStyle = C(MAIN, 0.18);
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(14, 22, 452, 226, 10);
    c.stroke();

    // ---- the record ----
    c.fillStyle = 'rgba(10,12,14,.92)';
    c.beginPath();
    c.arc(PLATTER_X, PLATTER_Y, PLATTER_R, 0, 7);
    c.fill();
    c.strokeStyle = C(MAIN, 0.3);
    c.lineWidth = 2;
    c.beginPath();
    c.arc(PLATTER_X, PLATTER_Y, PLATTER_R, 0, 7);
    c.stroke();

    // grooves: concentric rings, and one bright sheen that rotates with the disc so the
    // spin is visible on a black circle that would otherwise look motionless
    c.strokeStyle = C(MAIN, 0.1);
    c.lineWidth = 1;
    for (let r = GROOVE_IN + 3; r < GROOVE_OUT + 6; r += 6) {
      c.beginPath();
      c.arc(PLATTER_X, PLATTER_Y, r, 0, 7);
      c.stroke();
    }
    c.save();
    c.translate(PLATTER_X, PLATTER_Y);
    c.rotate(VN.ang);
    c.strokeStyle = C(MAIN, 0.22);
    c.lineWidth = 8;
    c.beginPath();
    c.arc(0, 0, (GROOVE_IN + GROOVE_OUT) / 2, -0.5, 0.5);
    c.stroke();
    c.restore();

    // the label
    c.fillStyle = C(ACC, 0.85);
    c.beginPath();
    c.arc(PLATTER_X, PLATTER_Y, GROOVE_IN - 4, 0, 7);
    c.fill();
    c.save();
    c.translate(PLATTER_X, PLATTER_Y);
    c.rotate(VN.ang);
    c.fillStyle = '#04211c';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 15px ${MONO}`;
    c.fillText(VN.side === 0 ? 'A' : 'B', 0, 0);
    c.fillStyle = 'rgba(0,0,0,.55)';
    c.beginPath();
    c.arc(0, 0, 3.4, 0, 7);
    c.fill();
    c.restore();

    // ---- the tone arm ----
    // it rides inward as the side plays, which *is* the progress bar — a groove that is
    // three quarters of the way in says the same thing without a second widget for it
    const gr = GROOVE_OUT - (GROOVE_OUT - GROOVE_IN) * fr;
    const lift = VN.spinning ? 0 : 7;
    const pivotX = PIVOT_X;
    const pivotY = PIVOT_Y;
    const tx = PLATTER_X + gr * 0.62;
    const ty = PLATTER_Y - gr * 0.5 - lift;
    c.strokeStyle = C(MAIN, 0.6);
    c.lineWidth = 5;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(pivotX, pivotY);
    c.lineTo(tx, ty);
    c.stroke();
    c.fillStyle = C(MAIN, 0.7);
    c.beginPath();
    c.arc(pivotX, pivotY, 9, 0, 7);
    c.fill();
    // the head shell
    c.fillStyle = C(VN.spinning ? ACC : MAIN, 0.9);
    c.beginPath();
    c.roundRect(tx - 7, ty - 4, 14, 9, 2);
    c.fill();

    // ---- the imaginary spectrum ----
    const tSec = elapsed / 1000;
    const k = ease(dt, 12);
    const fall = 0.5 * dt;
    // sixteen bars over the column rather than twenty-two: at a four-pixel width the peak
    // caps read as a dotted line floating above nothing instead of as caps on bars
    const bw = COL_W / BARS;
    const FLOOR = 212;
    const TALL = 78;
    for (let i = 0; i < BARS; i++) {
      const want = VN.spinning ? level(i, tSec) : 0;
      VN.bars[i] += (want - VN.bars[i]) * k;
      VN.peak[i] = Math.max(VN.bars[i], VN.peak[i] - fall);
      const h = 4 + VN.bars[i] * TALL;
      const x = COL_X + i * bw;
      c.fillStyle = C(MAIN, 0.3 + VN.bars[i] * 0.6);
      c.beginPath();
      c.roundRect(x, FLOOR - h, bw * 0.68, h, 2);
      c.fill();
      c.fillStyle = C(ACC, 0.4 + VN.peak[i] * 0.5);
      c.beginPath();
      c.roundRect(x, FLOOR - 4 - VN.peak[i] * TALL - 3, bw * 0.68, 2.5, 1.2);
      c.fill();
    }

    // dust in the light, so the deck is never completely still even when paused
    for (const d of VN.dust) {
      d.y -= d.v * dt;
      if (d.y < 24) {
        d.y = 246;
        d.x = 30 + Math.random() * 420;
      }
      c.fillStyle = C(MAIN, 0.1 + 0.1 * Math.sin(now / 1400 + d.ph));
      c.beginPath();
      c.arc(d.x + Math.sin(now / 2000 + d.ph) * 3, d.y, 1.2, 0, 7);
      c.fill();
    }

    // ---- the readout ----
    const left = Math.max(0, (SIDE_MS - elapsed) / 1000) | 0;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    font(c, 600, 13);
    c.fillStyle = C(MAIN, 0.55);
    label(c, `${t('scVnSide', { s: VN.side === 0 ? 'A' : 'B' })}  33⅓`, COL_X, 88);
    c.fillStyle = C(MAIN, 0.45);
    fitText(
      c,
      VN.finishedAt ? t('scVnRunout') : `${(elapsed / 60_000) | 0}:${pad2(((elapsed / 1000) | 0) % 60)} · −${(left / 60) | 0}:${pad2(left % 60)}`,
      COL_X, 106, 460 - COL_X, 600, 13,
    );
    if (VN.sides) {
      c.fillStyle = C(MAIN, 0.35);
      font(c, 600, 13);
      label(c, t('scVnSides', { n: VN.sides + 1 }), COL_X, 124);
    }

    // The honest line, and it is not in small print. Gold rather than the dim main colour
    // for the same reason: this is the one thing about the scene a person could be wrong
    // about, so it is the one thing drawn to be read.
    c.textAlign = 'center';
    c.fillStyle = GOLD;
    fitText(c, t('scVnNoAudio'), 240, 232, 440, 700, 13);

    caption(
      c,
      t(VN.finishedAt ? 'scVnFlip' : VN.spinning ? 'scVnStop' : 'scVnPlay'),
      C(MAIN, 0.55),
      260,
      12,
    );
  },
};

export const VINYL_APPS = [vinyl];
