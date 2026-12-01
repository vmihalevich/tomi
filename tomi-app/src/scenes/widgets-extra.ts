import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { playSnd } from '@/audio/sounds';
import { MONO, caption, fitText, font, rndInt, label } from './draw';
import { t } from '@/i18n';
import { sceneFace, sceneExpression } from './face-link';
import { noteSceneMoment } from './signals';
import type { Scene } from './registry';

// ---- moon phase ----

const SYNODIC = 29.530588;

/** Days since a known new moon (2000-01-06 18:14 UTC), modulo the synodic month. */
function moonAge(d: Date): number {
  const days = (d.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
  return ((days % SYNODIC) + SYNODIC) % SYNODIC;
}

const MOON_NAMES = ['scMn0', 'scMn1', 'scMn2', 'scMn3', 'scMn4', 'scMn5', 'scMn6', 'scMn7'] as const;

/** so the full-moon reaction happens once per visit rather than once per frame */
let moonNoted = false;

const moon: Scene = {
  id: 'moon',
  kind: 'widget',
  enter() {
    moonNoted = false;
  },
  draw({ c }) {
    const age = moonAge(new Date());
    const ph = age / SYNODIC; // 0 = new, 0.5 = full
    const illum = (1 - Math.cos(ph * Math.PI * 2)) / 2;
    const cx = 240;
    const cy = 112;
    const R = 70;

    // dark disc with faint craters, then the lit part on top
    c.fillStyle = C(MAIN, 0.13);
    c.beginPath();
    c.arc(cx, cy, R, 0, 7);
    c.fill();

    const waxing = ph < 0.5;
    const k = Math.cos(ph * Math.PI * 2); // terminator half-width, +1 → −1
    c.fillStyle = C(MAIN, 0.92);
    c.beginPath();
    // lit limb: right half while waxing, left half while waning
    c.arc(cx, cy, R, -Math.PI / 2, Math.PI / 2, !waxing);
    // terminator: an ellipse arc closing the shape; k flips it inside/outside
    c.ellipse(cx, cy, Math.abs(k) * R, R, 0, Math.PI / 2, -Math.PI / 2, waxing ? k > 0 : k < 0);
    c.fill();

    // craters only on the lit side read best after pixelation
    c.fillStyle = C(MAIN, 0.35);
    for (const [dx, dy, r] of [[-22, -18, 9], [16, 8, 12], [30, -26, 6], [-8, 30, 7]] as const) {
      c.beginPath();
      c.arc(cx + dx, cy + dy, r, 0, 7);
      c.fill();
    }

    if (illum > 0.985 && !moonNoted) {
      moonNoted = true;
      sceneExpression(['night', 'quiet'], { holdMs: 2800 });
    }

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = C(MAIN, 1);
    fitText(c, t(MOON_NAMES[Math.round(ph * 8) % 8]), 240, 202, 420, 700, 20);
    c.fillStyle = C(MAIN, 0.5);
    fitText(c, t('scMnLit', { p: Math.round(illum * 100), d: Math.floor(age) + 1 }), 240, 226, 420, 500, 15);

    // The two dates anyone actually wants from a moon widget. Whole days rather than a
    // fraction: a moon phase is not a timetable, and "in 6 days" is the useful shape
    const toFull = ((0.5 - ph + 1) % 1) * SYNODIC;
    const toNew = ((1 - ph) % 1) * SYNODIC;
    c.fillStyle = C(ACC, 0.7);
    fitText(
      c,
      t('scMnNext', { f: Math.round(toFull), n: Math.round(toNew) }),
      240, 250, 430, 500, 14,
    );

    // the cycle as a bar with the current position marked: the one thing the disc cannot show
    for (let i = 0; i < 30; i++) {
      const on = i === Math.round(ph * 30) % 30;
      c.fillStyle = on ? C(ACC, 1) : C(MAIN, 0.15);
      c.beginPath();
      c.roundRect(60 + i * 12, 26, 7, on ? 12 : 6, 3);
      c.fill();
    }
  },
};

// ---- year progress ----
const year: Scene = {
  id: 'year',
  kind: 'widget',
  /**
   * The only widget on the list whose subject is unambiguously emotional, and it was the
   * only one drawing a big number and feeling nothing about it. January and the last week of
   * December are not the same screen, and the widget already knows which one it is on.
   */
  enter() {
    const p = (Date.now() - new Date(new Date().getFullYear(), 0, 1).getTime()) / (365.25 * 86400000);
    sceneExpression(
      p < 0.08 ? ['up', 'morning', 'idle']
        : p > 0.96 ? ['quiet', 'night', 'calm']
          : p > 0.75 ? ['think', 'quiet'] : ['work', 'idle'],
      { holdMs: 2600 },
    );
  },
  draw({ c }) {
    const now = new Date();
    const y0 = new Date(now.getFullYear(), 0, 1).getTime();
    const y1 = new Date(now.getFullYear() + 1, 0, 1).getTime();
    const p = (now.getTime() - y0) / (y1 - y0);
    const day = Math.floor((now.getTime() - y0) / 86400000) + 1;
    const total = Math.round((y1 - y0) / 86400000);

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = C(ACC, 0.9);
    c.font = `700 20px ${MONO}`;
    label(c, String(now.getFullYear()), 240, 46);
    c.fillStyle = C(MAIN, 1);
    c.font = `700 78px ${MONO}`;
    c.fillText(`${(p * 100).toFixed(1)}%`, 240, 116);

    // segmented bar: one cell per week reads nicely on the pixel grid
    const segs = 52;
    const bw = 380 / segs;
    const filled = Math.floor(p * segs);
    for (let i = 0; i < segs; i++) {
      const x = 50 + i * bw;
      c.fillStyle = i < filled ? C(MAIN, 0.9) : i === filled ? C(ACC, 0.9) : C(MAIN, 0.15);
      c.beginPath();
      c.roundRect(x, 168, bw * 0.66, 26, 2);
      c.fill();
    }

    // quarter marks under the bar: 52 identical cells give no sense of *where* in the year
    for (let q = 1; q < 4; q++) {
      const x = 50 + (380 * q) / 4;
      c.fillStyle = C(MAIN, 0.3);
      c.beginPath();
      c.roundRect(x - 1, 198, 2, 6, 1);
      c.fill();
    }

    c.fillStyle = C(MAIN, 0.5);
    fitText(c, t('scYrDay', { d: day, t: total, l: total - day }), 240, 226, 420, 500, 16);
  },
};

// ---- dice: tap to roll ----
const DICE = {
  a: 3,
  b: 5,
  rollUntil: 0,
  nextTumble: 0,
  /** last six sums, newest last — a run of rolls is more interesting than one */
  hist: [] as number[],
  rolls: 0,
  /** set when the roll comes to rest, cleared once reacted to */
  settle: false,
};

function drawDie(c: CanvasRenderingContext2D, cx: number, cy: number, s: number, v: number, wob: number): void {
  c.save();
  c.translate(cx, cy);
  c.rotate(wob);
  c.strokeStyle = C(MAIN, 1);
  c.lineWidth = 5;
  c.beginPath();
  c.roundRect(-s / 2, -s / 2, s, s, s * 0.18);
  c.stroke();

  const o = s * 0.24;
  const pip = (x: number, y: number) => {
    c.beginPath();
    c.arc(x, y, s * 0.08, 0, 7);
    c.fill();
  };
  c.fillStyle = C(ACC, 1);
  if (v % 2 === 1) pip(0, 0);
  if (v >= 2) {
    pip(-o, -o);
    pip(o, o);
  }
  if (v >= 4) {
    pip(o, -o);
    pip(-o, o);
  }
  if (v === 6) {
    pip(-o, 0);
    pip(o, 0);
  }
  c.restore();
}

const dice: Scene = {
  id: 'dice',
  kind: 'widget',
  enter() {
    DICE.hist.length = 0;
    DICE.rolls = 0;
    DICE.settle = false;
  },
  draw({ c, now }) {
    const rolling = now < DICE.rollUntil;
    if (rolling && now > DICE.nextTumble) {
      DICE.a = 1 + rndInt(6);
      DICE.b = 1 + rndInt(6);
      DICE.nextTumble = now + 80;
    }

    // the moment the dice come to rest is the moment worth reacting to, and it belongs here
    // rather than in `tap`: the values are still tumbling when the tap happens
    if (!rolling && DICE.settle) {
      DICE.settle = false;
      const sum = DICE.a + DICE.b;
      DICE.hist.push(sum);
      if (DICE.hist.length > 6) DICE.hist.shift();
      DICE.rolls++;
      if (DICE.a === DICE.b) {
        noteSceneMoment('jackpot');
        playSnd('yay');
        sceneExpression(['up', 'play'], { holdMs: 2400 });
      } else if (sum === 7) {
        noteSceneMoment('roll');
        sceneExpression(['play', 'social'], { holdMs: 1800 });
      } else {
        noteSceneMoment('roll');
        if (sum <= 4) sceneExpression(['down', 'bother'], { holdMs: 1600 });
      }
    }

    const wob = rolling ? Math.sin(now / 40) * 0.18 : 0;
    drawDie(c, 168, 116, 104, DICE.a, wob);
    drawDie(c, 312, 116, 104, DICE.b, -wob);

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (!rolling) {
      c.fillStyle = DICE.a === DICE.b ? GOLD : C(MAIN, 0.85);
      c.font = `700 30px ${MONO}`;
      c.fillText(String(DICE.a + DICE.b), 240, 116);
    }

    // the run, as a row of sums — the difference between a die and a game of dice
    if (DICE.hist.length) {
      c.font = `600 14px ${MONO}`;
      for (let i = 0; i < DICE.hist.length; i++) {
        const last = i === DICE.hist.length - 1;
        c.fillStyle = C(last ? ACC : MAIN, last ? 0.95 : 0.35);
        label(c, String(DICE.hist[i]), 174 + i * 26, 200);
      }
      c.fillStyle = C(MAIN, 0.5);
      font(c, 500, 12);
      c.textAlign = 'left';
      label(c, t('scDcRolls', { n: DICE.rolls }), 20, 24);
      c.textAlign = 'center';
    }

    caption(c, rolling ? '· · ·' : t(DICE.a === DICE.b ? 'scDcDoubles' : 'scDcTap'), C(MAIN, 0.6), 232, 15);
  },
  tap() {
    DICE.rollUntil = performance.now() + 700;
    DICE.settle = true;
    sceneFace('EXCITED', { holdMs: 900 });
  },
};

export const WIDGETS_EXTRA = [moon, year, dice];
