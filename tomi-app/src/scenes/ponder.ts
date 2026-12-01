import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { caption, ease, fitText, font, rnd, rndInt, smooth, label } from './draw';
import { t } from '@/i18n';
import { sceneFace, sceneExpression, sceneChoreo, sceneOverlaysHeld } from './face-link';
import { noteSceneMoment, noteSceneDone, setSceneProgress } from './signals';
import type { Scene } from './registry';

/**
 * Tomi thinking about something.
 *
 * The third of the activities the owner named, and the one with the sharpest constraint on
 * it: **nothing here may say what it is thinking about.** A word on this screen would be a
 * claim, and the only thing in the app that could make such a claim is the model — which
 * this scene is forbidden to call, and which would cost credits for a screen nobody asked
 * for. So it is a shape rather than a sentence: loose ideas drifting, edges forming between
 * the ones that drift close, and every so often a connection that lights up and travels.
 *
 * That is also what makes it worth watching for more than five seconds. The nodes move on
 * their own, but the *interesting* event is discrete and rare — a link closing — so the
 * scene has a rhythm instead of a texture. Three links and the thought has come together:
 * the scene finishes, which is what the idle layer needs from an activity.
 *
 * Costs: no model, no network, no allocation per frame. Both pools are fixed and reused.
 */

const NODES = 11;
const LINKS = 14;
/**
 * How close two ideas have to drift before they connect.
 *
 * 34, not the 74 it started at. Eleven nodes in a 372x186 box are *already* within 74 of
 * each other when the scene opens, so all three links closed in the first four seconds and
 * a thought that was supposed to take three quarters of a minute was over before anybody
 * had looked at it — which the harness caught as a twenty-second dwell on a
 * forty-five-second activity.
 */
const REACH = 34;
/** links needed before the thought is finished */
const NEEDED = 3;
/**
 * The pause after a connection lands.
 *
 * The other half of the same fix, and the more important half: reach alone only delays the
 * first link, and once two ideas are touching their neighbours usually are too. A thought
 * has to *sit* between steps, so a successful link buys ten to sixteen seconds of drifting
 * before the next one is even considered. A failed attempt retries on the short tick, so a
 * screen where nothing happens to be close is not a screen where nothing happens.
 */
const AFTER_LINK_MS = [10_000, 16_000] as const;
const RETRY_MS = 900;
/** and a beat before the first one, so the scene opens on ideas rather than on a connection */
const FIRST_TRY_MS = 4200;

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  ph: number;
  /** 0 loose · 1 part of the thought — a joined idea is drawn brighter and drifts less */
  joined: number;
}

interface Link {
  a: number;
  b: number;
  /** 0..1 how far the connection has drawn itself in */
  grow: number;
  /** 0..1 spark travelling along it; 0 when there is none */
  spark: number;
  live: boolean;
}

const N: Node[] = Array.from({ length: NODES }, () => ({
  x: 0, y: 0, vx: 0, vy: 0, r: 0, ph: 0, joined: 0,
}));
const L: Link[] = Array.from({ length: LINKS }, () => ({ a: 0, b: 0, grow: 0, spark: 0, live: false }));

const PD = {
  linked: 0,
  /** when the current thought started, so a finished one can hold for a beat */
  since: 0,
  finishedAt: 0,
  /** the next candidate check; pairs are tested on a slow tick, not every frame */
  nextTry: 0,
  /** the next face — a thinker's expression should wander, not hold one frown */
  nextFace: 0,
  /** rings, for the background */
  pulse: 0,
};

function seed(now: number): void {
  for (const n of N) {
    n.x = rnd(70, 410);
    n.y = rnd(52, 218);
    const a = rnd(0, 6.283);
    const sp = rnd(7, 20);
    n.vx = Math.cos(a) * sp;
    n.vy = Math.sin(a) * sp;
    n.r = rnd(6, 12);
    n.ph = rnd(0, 6.283);
    n.joined = 0;
  }
  for (const l of L) {
    l.live = false;
    l.grow = 0;
    l.spark = 0;
  }
  PD.linked = 0;
  PD.since = now;
  PD.finishedAt = 0;
  PD.nextTry = now + FIRST_TRY_MS;
  PD.nextFace = now + rnd(3000, 6000);
}

function freeLink(): Link | null {
  for (const l of L) if (!l.live) return l;
  return null;
}

function alreadyLinked(a: number, b: number): boolean {
  for (const l of L) {
    if (!l.live) continue;
    if ((l.a === a && l.b === b) || (l.a === b && l.b === a)) return true;
  }
  return false;
}

/** Try to close one connection. Called on a slow tick — this is O(nodes²) and need not run at 60 Hz. */
function tryConnect(now: number): boolean {
  let bestA = -1;
  let bestB = -1;
  let bestD = REACH;
  for (let i = 0; i < NODES; i++) {
    for (let j = i + 1; j < NODES; j++) {
      if (alreadyLinked(i, j)) continue;
      const d = Math.hypot(N[i].x - N[j].x, N[i].y - N[j].y);
      if (d < bestD) {
        bestD = d;
        bestA = i;
        bestB = j;
      }
    }
  }
  if (bestA < 0) return false;
  const l = freeLink();
  if (!l) return false;
  l.a = bestA;
  l.b = bestB;
  l.grow = 0;
  l.spark = 0.0001; // non-zero so the first frame already has a spark to advance
  l.live = true;
  PD.linked++;
  PD.pulse = 1;
  noteSceneMoment('idea');

  if (PD.linked >= NEEDED) {
    PD.finishedAt = now;
    noteSceneDone();
    // the moment a thought lands: the act catalogue has exactly the right one for it
    if (!sceneChoreo('eureka')) {
      sceneExpression(['up', 'think', 'work'], { holdMs: 3000, overlays: ['idea'] });
    }
  } else {
    sceneExpression(['think', 'work'], { holdMs: 2000, overlays: ['idea'] });
  }
  return true;
}

const ponder: Scene = {
  id: 'ponder',
  kind: 'screen',
  enter() {
    seed(performance.now());
    sceneFace('THINKING', { holdMs: 4000, overlays: ['thoughts'], keep: true });
  },
  exit() {
    PD.finishedAt = 0;
  },
  // A thought half-formed keeps its screen. Once the three links are in, it does not — so
  // the self-opened window can send Tomi back to living twenty seconds later.
  hold: () => PD.linked < NEEDED,
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    // a nudge: the ideas scatter and it starts thinking about something else
    seed(performance.now());
    sceneExpression(['think', 'idle'], { holdMs: 1800, overlays: ['thoughts'] });
  },
  draw({ c, now, dt }) {
    const finished = PD.linked >= NEEDED;
    setSceneProgress(PD.linked / NEEDED);

    if (!finished && now > PD.nextTry) {
      PD.nextTry = now + (tryConnect(now) ? rnd(AFTER_LINK_MS[0], AFTER_LINK_MS[1]) : RETRY_MS);
    }
    if (!finished && now > PD.nextFace) {
      PD.nextFace = now + rnd(5000, 9000);
      // four faces of thinking, drawn from the pool so it is not the same frown twice
      sceneExpression(rndInt(2) ? ['think', 'quiet'] : ['think', 'work'], {
        holdMs: 2600,
        overlays: ['thoughts'],
        keep: true,
      });
    }
    // two keys, not one: the same key would keep the old set on screen until its own
    // twenty-second renewal came round, so the idea would arrive long after the thought landed
    sceneOverlaysHeld(finished ? 'ponder-idea' : 'ponder-think', finished ? ['idea'] : ['thoughts'], now);

    // ---- background: slow rings from the middle, brightening on a connection ----
    PD.pulse = Math.max(0, PD.pulse - dt * 0.5);
    const ringA = 0.1 + PD.pulse * 0.16;
    for (let i = 0; i < 5; i++) {
      const t = ((now / 6400 + i / 5) % 1);
      c.strokeStyle = C(MAIN, ringA * (1 - t));
      c.lineWidth = 2;
      c.beginPath();
      c.arc(240, 135, 20 + t * 230, 0, 7);
      c.stroke();
    }

    // ---- the ideas drift ----
    for (const n of N) {
      const damp = n.joined > 0.5 ? 0.35 : 1;
      n.x += n.vx * dt * damp;
      n.y += n.vy * dt * damp;
      if (n.x < 54 || n.x > 426) {
        n.vx *= -1;
        n.x = Math.max(54, Math.min(426, n.x));
      }
      if (n.y < 40 || n.y > 226) {
        n.vy *= -1;
        n.y = Math.max(40, Math.min(226, n.y));
      }
      // decays on its own; the link pass below pushes it back up every frame it is in one
      n.joined -= n.joined * ease(dt, 0.6);
    }

    // ---- the links ----
    c.lineCap = 'round';
    for (const l of L) {
      if (!l.live) continue;
      const a = N[l.a];
      const b = N[l.b];
      a.joined = 1;
      b.joined = 1;
      l.grow += (1 - l.grow) * ease(dt, 3.4);
      const ex = a.x + (b.x - a.x) * smooth(l.grow);
      const ey = a.y + (b.y - a.y) * smooth(l.grow);
      c.strokeStyle = C(ACC, 0.2 + 0.35 * l.grow);
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(ex, ey);
      c.stroke();

      // the spark: one pass along the link the moment it closes, then nothing. A pulse that
      // ran forever would turn three events into a texture
      if (l.spark > 0 && l.grow > 0.98) {
        l.spark += dt * 0.85;
        if (l.spark >= 1) {
          l.spark = 0;
        } else {
          const t = smooth(l.spark);
          c.fillStyle = GOLD;
          c.beginPath();
          c.arc(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 3.6, 0, 7);
          c.fill();
        }
      }
    }

    // ---- the ideas themselves ----
    for (const n of N) {
      const breathe = 1 + 0.12 * Math.sin(now / 1100 + n.ph);
      const r = n.r * breathe * (1 + n.joined * 0.35);
      // a short wake behind each one. Drift at ten pixels a second is invisible in a still
      // frame and nearly invisible in motion; the wake is what makes the screen read as
      // ideas moving rather than as dots placed
      const sp = Math.hypot(n.vx, n.vy);
      if (sp > 1) {
        c.strokeStyle = C(MAIN, 0.09);
        c.lineWidth = r * 0.8;
        c.beginPath();
        c.moveTo(n.x, n.y);
        c.lineTo(n.x - (n.vx / sp) * (r + 12), n.y - (n.vy / sp) * (r + 12));
        c.stroke();
      }
      if (n.joined > 0.05) {
        c.fillStyle = C(ACC, 0.1 + n.joined * 0.18);
        c.beginPath();
        c.arc(n.x, n.y, r + 7 + n.joined * 4, 0, 7);
        c.fill();
      }
      c.fillStyle = C(n.joined > 0.5 ? ACC : MAIN, 0.35 + n.joined * 0.5);
      c.beginPath();
      c.arc(n.x, n.y, r, 0, 7);
      c.fill();
      c.strokeStyle = C(MAIN, 0.2);
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(n.x, n.y, r + 3, 0, 7);
      c.stroke();
    }

    // ---- the readout ----
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = C(MAIN, 0.55);
    fitText(c, t('scPdThinking'), 20, 24, 84, 600, 13);
    // three dots for the three connections a thought needs
    for (let i = 0; i < NEEDED; i++) {
      const on = i < PD.linked;
      c.beginPath();
      c.arc(112 + i * 15, 24, on ? 5 : 3.5, 0, 7);
      if (on) {
        c.fillStyle = C(ACC, 1);
        c.fill();
      } else {
        c.strokeStyle = C(MAIN, 0.3);
        c.lineWidth = 2;
        c.stroke();
      }
    }

    if (finished) {
      const g = smooth(Math.min(1, (now - PD.finishedAt) / 900));
      c.textAlign = 'center';
      c.fillStyle = GOLD;
      c.globalAlpha = g;
      font(c, 700, 17);
      label(c, t('scPdDone'), 240, 248);
      c.globalAlpha = 1;
    } else {
      caption(c, t('scPdHint'), C(MAIN, 0.5), 258, 11);
    }
  },
};

export const PONDER_SCREENS = [ponder];
