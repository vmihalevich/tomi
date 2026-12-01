import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { MONO, caption, font, gate, rnd, label } from './draw';
import { t } from '@/i18n';
import { sceneFace, sceneExpression } from './face-link';
import { noteSceneMoment } from './signals';
import type { Scene } from './registry';

// ---- aquarium ----
interface Fish {
  x: number;
  y: number;
  /** the depth it swims back to once the food is gone */
  home: number;
  v: number;
  s: number;
  ph: number;
  col: number;
}
const FISH: Fish[] = Array.from({ length: 6 }, (_, i) => {
  const home = 44 + i * 34 + Math.random() * 14;
  return {
    x: Math.random() * 480,
    y: home,
    home,
    v: (18 + Math.random() * 34) * (Math.random() < 0.5 ? -1 : 1),
    s: 10 + Math.random() * 9,
    ph: Math.random() * 6,
    col: i % 3,
  };
});
const BUBBLES = Array.from({ length: 12 }, () => ({
  x: Math.random() * 480,
  y: Math.random() * 270,
  v: 18 + Math.random() * 26,
  s: 1.5 + Math.random() * 2.5,
}));

/**
 * Food, and the reason the aquarium is now a scene rather than a wallpaper.
 *
 * Six fish crossing a tank forever is the definition of ambient, and there was nothing at all
 * to do with them. A pellet costs one tap, changes what all six do for about ten seconds, and
 * gets eaten — which is the smallest possible interaction that is still an interaction.
 */
const FOOD = Array.from({ length: 6 }, () => ({ x: 0, y: 0, live: false }));
let fedAt = -Infinity;

function drop(x: number): void {
  let n = 0;
  for (const f of FOOD) {
    if (f.live || n >= 3) continue;
    f.x = Math.max(20, Math.min(460, x + rnd(-18, 18)));
    f.y = 8;
    f.live = true;
    n++;
  }
}

/** Nearest live pellet to a point, or null. A loop, not `reduce`: this is a draw path. */
function nearestFood(x: number, y: number): { x: number; y: number; live: boolean } | null {
  let best: { x: number; y: number; live: boolean } | null = null;
  let bd = Infinity;
  for (const f of FOOD) {
    if (!f.live) continue;
    const d = (f.x - x) ** 2 + (f.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = f;
    }
  }
  return best;
}

const aquarium: Scene = {
  id: 'aquarium',
  kind: 'screen',
  enter() {
    for (const f of FOOD) f.live = false;
    fedAt = -Infinity;
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    drop(x);
    if (performance.now() - fedAt > 6000) {
      fedAt = performance.now();
      noteSceneMoment('feed');
      sceneExpression(['up', 'calm'], { holdMs: 2000 });
    }
  },
  draw({ c, now, dt }) {
    // seaweed
    for (let i = 0; i < 5; i++) {
      const bx = 50 + i * 95;
      c.strokeStyle = C(MAIN, 0.35);
      c.lineWidth = 5;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(bx, 262);
      for (let s = 1; s <= 4; s++) {
        c.lineTo(bx + Math.sin(now / 900 + i + s) * 6 * s, 262 - s * 16);
      }
      c.stroke();
    }
    // sand
    c.fillStyle = C(MAIN, 0.2);
    c.beginPath();
    c.roundRect(10, 258, 460, 8, 4);
    c.fill();

    for (const b of BUBBLES) {
      b.y -= b.v * dt;
      if (b.y < 6) {
        b.y = 268;
        b.x = Math.random() * 480;
      }
      c.strokeStyle = C(MAIN, 0.45);
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(b.x + Math.sin(now / 700 + b.y * 0.06) * 3, b.y, b.s, 0, 7);
      c.stroke();
    }

    // the food sinks; anything that reaches the sand is lost
    for (const f of FOOD) {
      if (!f.live) continue;
      f.y += 24 * dt;
      if (f.y > 252) {
        f.live = false;
        continue;
      }
      c.fillStyle = GOLD;
      c.beginPath();
      c.arc(f.x + Math.sin(now / 400 + f.x) * 1.5, f.y, 2.6, 0, 7);
      c.fill();
    }

    for (const f of FISH) {
      const target = nearestFood(f.x, f.y);
      if (target) {
        // chase: the swim direction turns toward the pellet and the depth follows it
        const want = Math.sign(target.x - f.x) || 1;
        const speed = Math.abs(f.v);
        f.v = want * Math.max(speed, 46);
        f.y += (target.y - f.y) * Math.min(1, dt * 2.2);
        if (Math.abs(target.x - f.x) < 11 && Math.abs(target.y - f.y) < 11) target.live = false;
      } else {
        f.y += (f.home - f.y) * Math.min(1, dt * 0.9);
        if (Math.abs(f.v) > 42) f.v *= 1 - Math.min(1, dt * 0.8);
      }

      f.x += f.v * dt;
      if (f.x < -30) f.x = 510;
      if (f.x > 510) f.x = -30;
      const dir = Math.sign(f.v);
      const y = f.y + Math.sin(now / 600 + f.ph) * 5;
      const col = f.col === 0 ? C(MAIN, 0.95) : f.col === 1 ? C(ACC, 0.95) : GOLD;

      c.fillStyle = col;
      c.beginPath();
      c.ellipse(f.x, y, f.s, f.s * 0.55, 0, 0, 7);
      c.fill();
      // tail flaps against the swim direction, faster when chasing
      const flap = Math.sin(now / (target ? 80 : 130) + f.ph) * f.s * 0.3;
      c.beginPath();
      c.moveTo(f.x - dir * f.s, y);
      c.lineTo(f.x - dir * (f.s + f.s * 0.8), y - f.s * 0.5 + flap);
      c.lineTo(f.x - dir * (f.s + f.s * 0.8), y + f.s * 0.5 + flap);
      c.closePath();
      c.fill();
      // eye
      c.fillStyle = '#000';
      c.beginPath();
      c.arc(f.x + dir * f.s * 0.45, y - f.s * 0.12, f.s * 0.13, 0, 7);
      c.fill();
    }

    caption(c, t('scAqFeed'), C(MAIN, 0.5), 12, 11);
  },
};

// ---- matrix rain ----
const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄ0123456789';
interface MCol {
  x: number;
  y: number;
  sp: number;
  len: number;
  chars: string[];
  next: number;
}
const MCOLS: MCol[] = Array.from({ length: 26 }, (_, i) => ({
  x: 8 + i * 18,
  y: -Math.random() * 400,
  sp: 60 + Math.random() * 140,
  len: 6 + ((Math.random() * 9) | 0),
  chars: Array.from({ length: 16 }, () => GLYPHS[(Math.random() * GLYPHS.length) | 0]),
  next: 0,
}));

/** how long a tap keeps the rain running fast. Decays, so the burst is a burst */
const MSURGE = { until: 0 };

const matrix: Scene = {
  id: 'matrix',
  kind: 'screen',
  /**
   * It was the one scene in the list with no interaction, no state and no face — twenty-six
   * columns of glyphs that are the same after four hours as after four seconds. It still is
   * a screensaver, deliberately, but now it is one the bot is *in*: the rain surges when you
   * touch it, and once in a while the glitch gets into the face instead of the glyphs.
   */
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    MSURGE.until = performance.now() + 2600;
    sceneFace('ZAPPED', { holdMs: 1400 });
  },
  draw({ c, now, dt }) {
    const surge = now < MSURGE.until ? 2.6 : 1;
    if (Math.random() < 0.0006 && gate('matrix-glitch', now, 40_000)) {
      sceneExpression(['weird', 'fail'], { holdMs: 1600 });
    }
    c.font = `700 16px ${MONO}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const m of MCOLS) {
      m.y += m.sp * dt * surge;
      if (m.y - m.len * 18 > 300) {
        m.y = -20 - Math.random() * 200;
        m.sp = 60 + Math.random() * 140;
        m.len = 6 + ((Math.random() * 9) | 0);
      }
      if (now > m.next) {
        // heads mutate as they fall — that's what sells the effect
        m.chars[(Math.random() * m.chars.length) | 0] = GLYPHS[(Math.random() * GLYPHS.length) | 0];
        m.next = now + 90 + Math.random() * 160;
      }
      for (let i = 0; i < m.len; i++) {
        const y = m.y - i * 18;
        if (y < -20 || y > 290) continue;
        c.fillStyle = i === 0 ? 'rgba(235,255,245,.95)' : C(MAIN, Math.max(0.08, 0.85 - i * 0.11));
        c.fillText(m.chars[i % m.chars.length], m.x, y);
      }
    }
  },
};

// ---- lava lamp ----
interface Blob {
  x: number;
  y: number;
  r: number;
  ph: number;
  sp: number;
}
const BLOBS: Blob[] = Array.from({ length: 6 }, (_, i) => ({
  x: 190 + Math.random() * 100,
  y: 40 + i * 38,
  r: 16 + Math.random() * 18,
  ph: Math.random() * 6,
  sp: 0.5 + Math.random() * 0.9,
}));

/** 0..1 extra heat from a tap: the blobs rise faster and swell while it lasts */
const LHEAT = { v: 0, at: -Infinity };

const lava: Scene = {
  id: 'lava',
  kind: 'screen',
  enter() {
    LHEAT.v = 0;
    LHEAT.at = performance.now();
  },
  /**
   * Turning the lamp up. The other half of the same complaint as `matrix`: a lava lamp with
   * no dial is wallpaper, and the one gesture anybody makes at a lava lamp is impatience with
   * how slowly it is going.
   */
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    LHEAT.v = 1;
    sceneExpression(['calm', 'weird'], { holdMs: 1800 });
  },
  draw({ c, now, dt }) {
    LHEAT.v = Math.max(0, LHEAT.v - dt * 0.09);
    // Watched long enough, it gets you. Once per visit, after two minutes, which is about
    // how long it takes — and the face the catalogue keeps for exactly this is HYPNOTIZED.
    if (now - LHEAT.at > 120_000 && gate('lava-trance', now, 10 * 60_000)) {
      sceneExpression(['weird', 'calm', 'quiet'], { holdMs: 3000 });
    }
    // glass
    c.strokeStyle = C(MAIN, 0.35);
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(196, 18);
    c.lineTo(172, 250);
    c.lineTo(308, 250);
    c.lineTo(284, 18);
    c.closePath();
    c.stroke();
    c.fillStyle = C(MAIN, 0.25);
    c.beginPath();
    c.roundRect(166, 248, 148, 12, 4);
    c.fill();
    c.beginPath();
    c.roundRect(206, 6, 68, 14, 4);
    c.fill();

    c.save();
    c.beginPath();
    c.moveTo(198, 20);
    c.lineTo(175, 248);
    c.lineTo(305, 248);
    c.lineTo(282, 20);
    c.closePath();
    c.clip();
    // lighter-composited radial blobs melt into each other once pixelated
    c.globalCompositeOperation = 'lighter';
    const heat = 1 + LHEAT.v * 0.9;
    for (const b of BLOBS) {
      const y = 135 + Math.sin((now / 4000) * b.sp * heat + b.ph) * 100;
      const x = b.x + Math.sin(now / 2600 + b.ph * 2) * 16;
      const r = b.r * (1 + 0.15 * Math.sin(now / 1200 + b.ph)) * (1 + LHEAT.v * 0.22);
      const g = c.createRadialGradient(x, y, r * 0.15, x, y, r);
      g.addColorStop(0, C(ACC, 0.95));
      g.addColorStop(0.7, C(ACC, 0.55));
      g.addColorStop(1, C(ACC, 0));
      c.fillStyle = g;
      c.beginPath();
      c.arc(x, y, r, 0, 7);
      c.fill();
    }
    // warm pool at the bottom
    const pool = c.createLinearGradient(0, 200, 0, 250);
    pool.addColorStop(0, C(ACC, 0));
    pool.addColorStop(1, C(ACC, 0.5));
    c.fillStyle = pool;
    c.fillRect(170, 200, 140, 50);
    c.restore();
  },
};

// ---- bouncing logo ----
const DVD = { x: 120, y: 80, vx: 64, vy: 46, hue: 0, corners: 0, glow: 0 };
const DVD_COLS = ['#35f2d3', '#ffd24d', '#ff6b9d', '#45ff70', '#4dd2ff', '#ff4dff', '#ffa64d'];

const bounce: Scene = {
  id: 'bounce',
  kind: 'screen',
  enter() {
    DVD.corners = 0;
    DVD.glow = 0;
  },
  draw({ c, dt }) {
    const W = 96;
    const H = 44;
    DVD.x += DVD.vx * dt;
    DVD.y += DVD.vy * dt;
    let hitX = false;
    let hitY = false;
    if (DVD.x < 8 || DVD.x + W > 472) {
      DVD.vx *= -1;
      DVD.x = Math.max(8, Math.min(472 - W, DVD.x));
      hitX = true;
    }
    if (DVD.y < 8 || DVD.y + H > 262) {
      DVD.vy *= -1;
      DVD.y = Math.max(8, Math.min(262 - H, DVD.y));
      hitY = true;
    }
    if (hitX || hitY) DVD.hue = (DVD.hue + 1) % DVD_COLS.length;

    // The corner. The only thing anyone has ever watched one of these for, and it went
    // completely unremarked — the whole point of the scene, and the bot did not react to it.
    if (hitX && hitY) {
      DVD.corners++;
      DVD.glow = 1;
      noteSceneMoment('jackpot');
      sceneExpression(['play', 'up'], { holdMs: 2600 });
    }
    DVD.glow = Math.max(0, DVD.glow - dt * 0.7);

    const col = DVD_COLS[DVD.hue];
    if (DVD.glow > 0) {
      c.fillStyle = `rgba(255,255,255,${DVD.glow * 0.16})`;
      c.fillRect(0, 0, 480, 270);
    }
    c.strokeStyle = col;
    c.lineWidth = 4 + DVD.glow * 4;
    c.beginPath();
    c.roundRect(DVD.x, DVD.y, W, H, 10);
    c.stroke();
    c.fillStyle = col;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 22px ${MONO}`;
    c.fillText('TOMI', DVD.x + W / 2, DVD.y + H / 2 + 1);

    if (DVD.corners) {
      font(c, 600, 13);
      c.fillStyle = C(MAIN, 0.55);
      c.textAlign = 'left';
      label(c, t('scBcCorners', { n: DVD.corners }), 20, 24);
    }
  },
};

export const SCREENS_EXTRA = [aquarium, matrix, lava, bounce];
