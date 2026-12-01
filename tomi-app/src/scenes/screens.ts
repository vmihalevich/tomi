import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { drawHeart } from '@/face/shapes';
import { MONO, caption, font, gate, rnd, label } from './draw';
import { t } from '@/i18n';
import { sceneFace, sceneExpression, sceneChoreo, sceneOverlaysHeld } from './face-link';
import { noteSceneMoment } from './signals';
import type { Scene } from './registry';

/**
 * The five original ambient screens.
 *
 * They were all finished and all the same shape: a loop that looks identical after four
 * seconds and after four hours. What each one gained is a *second* time scale — weather that
 * comes in waves, a flurry that settles into a drift, a sky that occasionally does something
 * — plus, where it makes sense, one thing to do. An ambient scene with a single interaction
 * in it is still ambient; an ambient scene with nothing at all is a screensaver, and a
 * companion is not a screensaver.
 *
 * The other half of the change is that the scenes now say something to the face. Standing in
 * the rain screen puts rain on the bot through the overlay channel, at the scene's own rung,
 * and takes it off on the way out.
 */

// ---- starfield ----
const STARS = Array.from({ length: 90 }, () => ({
  x: Math.random() * 2 - 1,
  y: Math.random() * 2 - 1,
  z: 0.05 + Math.random() * 0.95,
}));

/** One shooting star at a time, pooled. It is the whole reason to keep watching. */
const SHOOT = { x: 0, y: 0, vx: 0, vy: 0, life: 0, at: 0 };

const stars: Scene = {
  id: 'stars',
  kind: 'screen',
  enter() {
    SHOOT.life = 0;
    SHOOT.at = performance.now() + rnd(4000, 12_000);
    // the act catalogue has a whole performance for looking at stars; a starfield that did
    // not use it was leaving the best thing about the scene on the shelf
    if (!sceneChoreo('stargazing')) sceneExpression(['night', 'quiet', 'calm'], { holdMs: 3000 });
  },
  /**
   * Wishing on it.
   *
   * The one interaction a starfield can have that is not a lie about physics: a tap while
   * something is crossing the field is caught, a tap into empty sky is not. It is the whole
   * game, and it is the reason to keep watching after the fourth shooting star.
   */
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    if (SHOOT.life > 0.15) {
      SHOOT.life = 0;
      noteSceneMoment('jackpot');
      sceneExpression(['up', 'play', 'social'], { holdMs: 2600 });
      return;
    }
    // nothing up there yet — but asking brings the next one sooner
    SHOOT.at = Math.min(SHOOT.at, performance.now() + rnd(600, 2400));
    if (gate('stars-wait', performance.now(), 6000)) {
      sceneExpression(['quiet', 'night', 'think'], { holdMs: 1600 });
    }
  },
  draw({ c, now, dt }) {
    for (const st of STARS) {
      st.z -= dt * 0.35;
      if (st.z <= 0.05) {
        st.x = Math.random() * 2 - 1;
        st.y = Math.random() * 2 - 1;
        st.z = 1;
      }
      const sx = 240 + (st.x / st.z) * 216;
      const sy = 135 + (st.y / st.z) * 121;
      if (sx < -40 || sx > 520 || sy < -40 || sy > 310) {
        st.x = Math.random() * 2 - 1;
        st.y = Math.random() * 2 - 1;
        st.z = 1;
        continue;
      }
      const a = 1 - st.z;
      c.fillStyle = Math.random() < 0.3 ? C(MAIN, a) : `rgba(255,255,255,${a})`;
      c.beginPath();
      c.arc(sx, sy, 0.5 + a * 3.4, 0, 7);
      c.fill();
    }

    // every four to twelve seconds something crosses the field, and the bot notices
    if (SHOOT.life <= 0 && now > SHOOT.at) {
      SHOOT.x = rnd(-40, 360);
      SHOOT.y = rnd(-20, 120);
      const sp = rnd(360, 620);
      SHOOT.vx = sp;
      SHOOT.vy = sp * rnd(0.28, 0.6);
      SHOOT.life = 1;
      SHOOT.at = now + rnd(5000, 16_000);
      if (Math.random() < 0.25) {
        noteSceneMoment('jackpot');
        sceneExpression(['up', 'social'], { holdMs: 2000 });
      }
    }
    if (SHOOT.life > 0) {
      SHOOT.life -= dt * 1.25;
      SHOOT.x += SHOOT.vx * dt;
      SHOOT.y += SHOOT.vy * dt;
      const a = Math.max(0, SHOOT.life);
      const g = c.createLinearGradient(SHOOT.x, SHOOT.y, SHOOT.x - SHOOT.vx * 0.09, SHOOT.y - SHOOT.vy * 0.09);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.strokeStyle = g;
      c.lineWidth = 2.6;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(SHOOT.x, SHOOT.y);
      c.lineTo(SHOOT.x - SHOOT.vx * 0.09, SHOOT.y - SHOOT.vy * 0.09);
      c.stroke();
    }
  },
};

// ---- rain: columns of chunky pixels ----
const RAIN = Array.from({ length: 44 }, (_, i) => ({
  x: i * 12 - 24,
  y: -Math.random() * 400,
  sp: 90 + Math.random() * 160,
  len: (4 + Math.random() * 7) | 0,
}));

/** Splashes where a column lands, pooled — a rain that does not hit anything is a wipe. */
const SPLASH = Array.from({ length: 18 }, () => ({ x: 0, r: 0, life: 0 }));
let splashNext = 0;

const STORM = { flash: 0, nextFlash: 0 };

/** A plain loop rather than `Array.find`: this runs from a draw path, and a closure a frame
 *  is exactly the sort of allocation the 60 Hz budget is spent on for nothing. */
function freeSplash(): { x: number; r: number; life: number } | null {
  for (const s of SPLASH) if (s.life <= 0) return s;
  return null;
}

const rain: Scene = {
  id: 'rain',
  kind: 'screen',
  enter() {
    STORM.flash = 0;
    STORM.nextFlash = performance.now() + rnd(6000, 20_000);
    for (const s of SPLASH) s.life = 0;
    sceneExpression(['rain', 'quiet'], { holdMs: 2600 });
  },
  draw({ c, now, dt }) {
    // the face gets wet too: the scene's own claim on the overlay channel, renewed while it
    // runs and released the moment it is left
    sceneOverlaysHeld('rain', ['rain'], now);

    // the shower comes in waves rather than at one rate forever — two periods beating
    // against each other, so it never repeats on a count you can feel
    const wave = 0.55 + 0.45 * Math.sin(now / 5200) * Math.cos(now / 2300);
    const speed = 0.65 + wave * 0.7;

    if (now > STORM.nextFlash) {
      STORM.nextFlash = now + rnd(7000, 24_000);
      STORM.flash = 1;
      if (Math.random() < 0.4) sceneFace('SURPRISED', { holdMs: 1400 });
    }
    if (STORM.flash > 0) {
      STORM.flash = Math.max(0, STORM.flash - dt * 4.5);
      // two quick strikes rather than a fade: lightning flickers
      const a = STORM.flash > 0.7 ? 0.5 : STORM.flash > 0.45 ? 0.12 : STORM.flash * 0.32;
      c.fillStyle = `rgba(210,240,255,${a})`;
      c.fillRect(0, 0, 480, 270);
    }

    for (const r of RAIN) {
      r.y += r.sp * speed * dt;
      if (r.y - r.len * 12 > 262) {
        // a column that has finished falling leaves a splash where it landed
        if (now > splashNext) {
          splashNext = now + 26;
          const free = freeSplash();
          if (free) {
            free.x = r.x;
            free.r = 0;
            free.life = 1;
          }
        }
        r.y = -Math.random() * 220;
        r.sp = 90 + Math.random() * 160;
      }
      for (let i = 0; i < r.len; i++) {
        const y = r.y - i * 12;
        if (y < -40 || y > 310) continue;
        c.fillStyle = i === 0 ? 'rgba(235,255,250,.95)' : C(MAIN, Math.max(0.06, 0.8 - i * 0.14));
        c.beginPath();
        c.roundRect(r.x - 4.5, y - 4.5, 9, 9, 2.5);
        c.fill();
      }
    }

    for (const s of SPLASH) {
      if (s.life <= 0) continue;
      s.life -= dt * 2.4;
      s.r += dt * 60;
      c.strokeStyle = C(MAIN, Math.max(0, s.life) * 0.5);
      c.lineWidth = 2;
      c.beginPath();
      c.ellipse(s.x, 262, s.r, s.r * 0.32, 0, 0, 7);
      c.stroke();
    }
  },
};

// ---- ECG pulse ----
const ECG = { buf: new Array<number>(200).fill(170), t: 0, bpm: 72 };

/** Sum of gaussians shaped like P–QRS–T. `period` ms per beat. */
function ecgVal(tms: number, period: number): number {
  const p = (tms % period) / period;
  const g = (cc: number, w: number, a: number) => a * Math.exp(-(((p - cc) / w) ** 2));
  return 170 - (g(0.08, 0.02, 8) + g(0.14, 0.009, 74) - g(0.11, 0.009, 10) - g(0.17, 0.012, 18) + g(0.32, 0.03, 15));
}

const pulse: Scene = {
  id: 'pulse',
  kind: 'screen',
  enter() {
    ECG.bpm = 72;
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    // three settings rather than one hardcoded 72: resting, brisk, and the one it reaches
    // when something startles it. The trace, the heart and the number all follow
    ECG.bpm = ECG.bpm === 72 ? 96 : ECG.bpm === 96 ? 132 : 72;
    if (ECG.bpm === 132) sceneExpression(['play', 'up'], { holdMs: 2000 });
    else if (ECG.bpm === 72) sceneExpression(['calm', 'quiet'], { holdMs: 2000 });
  },
  draw({ c, dt }) {
    const period = 60_000 / ECG.bpm;
    const steps = Math.max(1, Math.round(dt * 120));
    for (let i = 0; i < steps; i++) {
      ECG.t += 8.33;
      ECG.buf.push(ecgVal(ECG.t, period));
      ECG.buf.shift();
    }
    c.strokeStyle = C(MAIN, 0.9);
    c.lineWidth = 3;
    c.lineJoin = 'round';
    c.beginPath();
    ECG.buf.forEach((v, i) => {
      const x = 20 + i * (440 / 199);
      if (i) c.lineTo(x, v);
      else c.moveTo(x, v);
    });
    c.stroke();
    c.fillStyle = C(ACC, 1);
    c.beginPath();
    c.arc(460, ECG.buf[199], 5, 0, 7);
    c.fill();

    const p = (ECG.t % period) / period;
    const beat = 1 + 0.18 * Math.exp(-(((p - 0.14) / 0.06) ** 2));
    // the number used to be printed *on* the heart in 60%-alpha main over a solid accent
    // fill, which is the one place on the screen it could not be read. It sits under it now
    drawHeart(c, 404, 46, 24 * beat, C(ACC, 1));
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = C(MAIN, 0.95);
    c.font = `700 30px ${MONO}`;
    c.fillText(String(ECG.bpm), 404, 84);
    c.fillStyle = C(MAIN, 0.45);
    font(c, 500, 14);
    label(c, t('scPuBpm'), 404, 106);
    caption(c, t('scPuHint'), C(MAIN, 0.5), 262, 11);
  },
};

// ---- fireplace ----
const FIRE = Array.from({ length: 70 }, () => ({ x: 0, y: 999, vy: 0, s: 0, life: 0, max: 1 }));
/** embers that break off the top and drift — the slow layer over the fast one */
const EMBER = Array.from({ length: 12 }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0 }));
const HEARTH = { stoke: 0, stokedAt: -Infinity };

function freeEmber(): { x: number; y: number; vx: number; vy: number; life: number } | null {
  for (const e of EMBER) if (e.life <= 0) return e;
  return null;
}

const fire: Scene = {
  id: 'fire',
  kind: 'screen',
  enter() {
    HEARTH.stoke = 0;
    for (const e of EMBER) e.life = 0;
    sceneExpression(['calm', 'cold'], { holdMs: 2600 });
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    // a poke at the logs. Not a game, just the one thing a person sitting at a fire does
    HEARTH.stoke = 1;
    HEARTH.stokedAt = performance.now();
    noteSceneMoment('feed');
    sceneExpression(['up', 'calm'], { holdMs: 1800 });
  },
  draw({ c, now, dt }) {
    HEARTH.stoke = Math.max(0, HEARTH.stoke - dt * 0.28);
    // the fire breathes on its own — a hearth at a constant height reads as a gas burner
    const breath = 0.78 + 0.22 * Math.sin(now / 3100) + 0.1 * Math.sin(now / 970);
    const heat = breath + HEARTH.stoke * 0.8;

    c.fillStyle = '#6b3a1f';
    for (const rot of [0.12, -0.12]) {
      c.save();
      c.translate(240, rot > 0 ? 242 : 246);
      c.rotate(rot);
      c.beginPath();
      c.roundRect(-70, -7, 140, 14, 7);
      c.fill();
      c.restore();
    }
    for (const p of FIRE) {
      p.life -= dt;
      if (p.life <= 0) {
        p.x = 240 + (Math.random() * 2 - 1) * 80;
        p.y = 232 + Math.random() * 8;
        p.vy = (60 + Math.random() * 95) * heat;
        p.s = (7 + Math.random() * 10) * (0.7 + heat * 0.4);
        p.max = p.life = 0.6 + Math.random() * 0.9;
        // the hottest flames throw an ember
        if (heat > 1.15 && Math.random() < 0.12) {
          const e = freeEmber();
          if (e) {
            e.x = p.x;
            e.y = 200;
            e.vx = rnd(-24, 24);
            e.vy = -rnd(40, 90);
            e.life = 1;
          }
        }
      }
      p.y -= p.vy * dt;
      p.x += Math.sin(now / 300 + p.y * 0.05) * 0.7;
      const f = p.life / p.max;
      c.globalAlpha = Math.min(1, f + 0.15);
      c.fillStyle = f > 0.66 ? GOLD : f > 0.33 ? '#ff8a3d' : '#ff3b3b';
      c.beginPath();
      c.arc(p.x, p.y, Math.max(1.5, p.s * f), 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;

    for (const e of EMBER) {
      if (e.life <= 0) continue;
      e.life -= dt * 0.42;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.vy += 6 * dt; // they slow, then sink
      c.globalAlpha = Math.max(0, e.life) * 0.9;
      c.fillStyle = GOLD;
      c.beginPath();
      c.arc(e.x, e.y, 1.8, 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;
    caption(c, t('scFrHint'), C(MAIN, 0.5), 262, 11);
  },
};

// ---- snowfall ----
const SNOW = Array.from({ length: 70 }, () => ({
  x: Math.random() * 480,
  y: Math.random() * 270,
  v: 14 + Math.random() * 30,
  s: 1.5 + Math.random() * 2.5,
  ph: Math.random() * 6,
}));

/**
 * The drift, in sixteen columns.
 *
 * It was a flat rounded rectangle that never changed. Now each flake that reaches the ground
 * adds to the column it landed in, so the drift builds up over minutes and is uneven, which
 * is the only thing that makes standing snow read as snow. Reset on entry: the scene does not
 * pretend to remember a winter.
 */
const DRIFT = new Float32Array(16);
const DRIFT_MAX = 26;

const snow: Scene = {
  id: 'snow',
  kind: 'screen',
  enter() {
    DRIFT.fill(0);
    sceneExpression(['snow', 'cold'], { holdMs: 2600 });
  },
  draw({ c, now, dt }) {
    sceneOverlaysHeld('snow', ['snow'], now);

    for (const p of SNOW) {
      p.y += p.v * dt;
      p.x += Math.sin(now / 900 + p.ph) * 0.5;
      const col = Math.min(15, Math.max(0, (p.x / 30) | 0));
      if (p.y > 262 - DRIFT[col]) {
        if (DRIFT[col] < DRIFT_MAX) DRIFT[col] += 0.12;
        p.y = -6;
        p.x = Math.random() * 480;
      }
      if (p.x < -6) p.x = 486;
      if (p.x > 486) p.x = -6;
      c.fillStyle = `rgba(255,255,255,${0.35 + p.s * 0.18})`;
      c.beginPath();
      c.arc(p.x, p.y, p.s, 0, 7);
      c.fill();
    }

    // one path for the whole drift: sixteen columns joined by their midpoints, so the top
    // edge is a soft line rather than a staircase
    c.fillStyle = 'rgba(255,255,255,.3)';
    c.beginPath();
    c.moveTo(0, 270);
    for (let i = 0; i < 16; i++) {
      const x = i * 30 + 15;
      const y = 264 - DRIFT[i];
      if (i === 0) c.lineTo(0, y);
      c.lineTo(x, y);
    }
    c.lineTo(480, 264 - DRIFT[15]);
    c.lineTo(480, 270);
    c.closePath();
    c.fill();
  },
};

export const SCREENS = [stars, rain, pulse, fire, snow];
