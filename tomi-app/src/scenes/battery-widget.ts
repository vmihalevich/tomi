import { MAIN } from '@/settings/store';
import { ALARM, C, GOLD } from '@/config/themes';
import { battery } from '@/platform/battery';
import { MONO, gate } from './draw';
import { drawBolt } from './sky-art';
import { sceneExpression } from './face-link';
import type { Scene } from './registry';

/**
 * The battery gauge, as a widget rather than as an icon.
 *
 * It lived in `scenes/widgets.ts` as two drawing functions that read a level and coloured a
 * bar. What was missing is the half a gauge is actually for: the two moments when a battery
 * stops being a number and becomes news — the charge going critical, and the cable going in.
 * Both are *events*, and neither can be expressed by a function of the level alone, so this
 * module keeps the small amount of state they need and the rest of the widget layer does not
 * have to know about it.
 *
 * ## Three readings, one state
 *
 * Everything below — colour, which animation runs, which face the companion pulls —
 * comes from one `battState()` call. That is deliberate: colour and animation drifting apart
 * is how a gauge ends up amber and screaming, or red and calm.
 *
 * ## Why the event clocks live here and not in the platform module
 *
 * `platform/battery.ts` publishes `{ level, charging }` and is right to publish nothing else:
 * `behaviour/reactions.ts` and `behaviour/signals.ts` read it too, and an animation clock in
 * there would tick for subsystems that have no animation. The plug-in burst is scoped to this
 * widget on purpose — the edge is detected while the widget is *drawing*, so plugging in with
 * the widget off screen and opening it afterwards shows a charging gauge and no burst, which
 * is correct. A burst is "this just happened", and it did not just happen.
 */

// ---- thresholds ---------------------------------------------------------------------------

/**
 * Where the readings change meaning.
 *
 * `CRITICAL` is the owner's five percent and is the only one of the four that earns its own
 * animation. `LOW` matches what `behaviour/signals.ts` already calls `batteryLow` (0.15) at
 * the nearest round number the gauge can show without disagreeing with what the face does.
 */
const CRITICAL = 0.05;
const LOW = 0.2;
const MID = 0.5;
/** a cell that is charging and this full is done charging, whatever the OS still reports */
const FULL = 0.99;

type BattState = 'unknown' | 'critical' | 'low' | 'mid' | 'good' | 'charging' | 'full';

/**
 * Whether there is a reading at all.
 *
 * `battery.level` is documented as minus one until the browser answers, and both widgets used
 * to test `level < 0`. Some engines answer NaN instead, and `NaN < 0` is false — so the guard
 * fell through and the widget printed "NaN%" in 42 px type. A missing reading is a missing
 * reading however it is spelled.
 */
const known = (): boolean => Number.isFinite(battery.level) && battery.level >= 0;

function battState(): BattState {
  if (!known()) return 'unknown';
  const lv = battery.level;
  if (battery.charging) return lv >= FULL ? 'full' : 'charging';
  if (lv <= CRITICAL) return 'critical';
  if (lv <= LOW) return 'low';
  if (lv <= MID) return 'mid';
  return 'good';
}

/**
 * The colour of the shell, the fill and the number — all three, always the same one.
 *
 * `critical` and `low` share ALARM rather than splitting into two reds: two reds a fifth of a
 * hue apart are one red on a display that quantises to 64 columns, and the thing that has to
 * separate those two states is the animation, which is unmistakable.
 */
function battColor(st: BattState): string {
  if (st === 'critical' || st === 'low') return ALARM;
  if (st === 'mid') return GOLD;
  return C(MAIN, 1);
}

// ---- the two event clocks -------------------------------------------------------------------

/**
 * Charging edge, seen from the draw path.
 *
 * `at` is when the cable went in, `was` is the previous frame's answer. `at = 0` means "no
 * burst pending" and is also the state on the first frame the widget ever draws, which is why
 * a widget opened on an already-charging phone shows the steady animation and not the burst.
 */
const plug = { was: false, at: 0 };

/** 0 while unplugged, 0 → 1 over `PLUG_MS` after the cable goes in, then pinned at 1 */
const PLUG_MS = 900;
function plugProgress(now: number): number {
  if (battery.charging && !plug.was) plug.at = now;
  plug.was = battery.charging;
  if (!battery.charging) {
    plug.at = 0;
    return 0;
  }
  if (!plug.at) return 1;
  const p = (now - plug.at) / PLUG_MS;
  return p >= 1 ? 1 : p;
}

/**
 * A failing lamp, as an alpha.
 *
 * Two incommensurate sines rather than `Math.random()`: a per-frame random alpha on a display
 * that quantises to cells reads as static, not as a brownout, and it also makes the widget
 * impossible to screenshot twice the same way. The sharp notch is what sells it — a filament
 * losing current dips hard and recovers slowly, it does not breathe.
 */
function brownout(now: number): number {
  const t = now / 1000;
  const dip = Math.max(0, Math.sin(t * 2.3)) ** 6;
  return 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 5.1)) - dip * 0.5;
}

/** the tremble of a device about to go out; deterministic, for the same reason as `brownout` */
function tremble(now: number, amp: number): { x: number; y: number } {
  const t = now / 1000;
  return {
    x: (Math.sin(t * 27.3) + Math.sin(t * 41.7) * 0.6) * amp,
    y: (Math.sin(t * 33.1) + Math.sin(t * 19.9) * 0.6) * amp * 0.7,
  };
}

/**
 * The travelling highlight on a charging fill.
 *
 * Three flat bands instead of the `createLinearGradient` this used to build **every frame**:
 * a gradient allocates per frame for a soft edge that the grid throws away, and three rects
 * quantise to the same picture. Drawn by the caller inside its own clip.
 */
function sweep(c: CanvasRenderingContext2D, x: number, y: number, h: number): void {
  const bands: [number, number][] = [[34, 0.42], [58, 0.2], [82, 0.08]];
  for (const [w, a] of bands) {
    c.globalAlpha = a;
    c.fillStyle = '#ffffff';
    c.fillRect(x - w / 2, y, w, h);
  }
}

// ---- what the companion feels about it -------------------------------------------------------

/**
 * The one thing a battery widget can be about.
 *
 * Both battery scenes drew a number and felt nothing about it, which is the wrong way round:
 * the *number* is what a person can read off their own status bar, and what they cannot get
 * anywhere else is somebody minding it with them. The gate is keyed on the state so plugging
 * in and pulling out both register, and a charge hovering on a threshold does not flicker
 * between two faces.
 *
 * `critical` is separated from `low` here as well as in the drawing, and it is the one state
 * allowed to interrupt more often — a minute is a long time at five percent.
 */
const MOOD: Partial<Record<BattState, { tags: string[]; every: number; hold: number }>> = {
  critical: { tags: ['tired', 'down', 'tense'], every: 25_000, hold: 3200 },
  low: { tags: ['tired', 'down'], every: 60_000, hold: 2400 },
  charging: { tags: ['up', 'calm'], every: 60_000, hold: 2400 },
  full: { tags: ['up', 'work'], every: 60_000, hold: 2400 },
};

function battMood(st: BattState, now: number): void {
  const m = MOOD[st];
  if (!m) return;
  if (!gate(`batt-${st}`, now, m.every)) return;
  sceneExpression(m.tags, { holdMs: m.hold });
}

// ---- the horizontal gauge ---------------------------------------------------------------------

/*
 * Geometry, in the content frame's logical 480x270.
 *
 * The number sits **above** the cell rather than under it, which is the owner's call and also
 * the right one: the percentage is what a person reads first, and a gauge that puts its label
 * last makes the eye travel down and back. Everything is generous — the shell strokes at 10 px
 * where the old one used 6 — because the content zone is drawn at roughly half the face zone's
 * scale, so one grid cell is about fifteen logical pixels here, not seven and a half.
 */
const H = {
  numY: 56,
  x: 108,
  y: 96,
  w: 248,
  h: 104,
  r: 20,
  pad: 16,
} as const;

/*
 * There is no caption, and that is a measurement rather than a preference.
 *
 * Both gauges carried one — 'CHARGING' at 15 px, and this pass briefly added 'CRITICAL' at 18.
 * Screenshotted through the real pipeline, both are a smear: the content zone is drawn at
 * roughly half the face zone's scale, so a grid cell is about fifteen logical pixels here, and
 * monospace at that size has strokes well under one. It is the same fault `overlay-sky.ts`
 * documents for a '?' glyph, at the same root cause.
 *
 * Nothing is lost, because no state was relying on the word: charging is the bolt and the
 * travelling sweep, done is the sweep stopping, critical is red plus the tremble plus the
 * brownout, and no reading is the number showing '--' over an empty cell. A word that renders
 * as noise is not a fallback for a state that is already legible — it is just noise.
 */

export const batteryH: Scene = {
  id: 'battery',
  kind: 'widget',
  draw({ c, now }) {
    const st = battState();
    battMood(st, now);

    const lv = st === 'unknown' ? 0 : battery.level;
    const col = battColor(st);
    const p = plugProgress(now);
    const crit = st === 'critical';

    c.save();
    // the whole gauge trembles at critical — the shell and the number together, because a
    // number holding still over a shaking cell reads as two widgets
    if (crit) {
      const tr = tremble(now, 1.9);
      c.translate(tr.x, tr.y);
    }

    // ---- the number, on top ----
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = col;
    c.globalAlpha = crit ? 0.55 + 0.45 * brownout(now) : 1;
    c.font = `700 68px ${MONO}`;
    c.fillText(st === 'unknown' ? '--' : `${Math.round(lv * 100)}%`, 240, H.numY);
    c.globalAlpha = 1;

    // ---- the shell ----
    c.strokeStyle = col;
    c.fillStyle = col;
    c.lineJoin = 'round';
    c.lineWidth = 10;
    c.beginPath();
    c.roundRect(H.x, H.y, H.w, H.h, H.r);
    c.stroke();

    // the terminal
    c.beginPath();
    c.roundRect(H.x + H.w + 6, H.y + H.h * 0.3, 18, H.h * 0.4, 7);
    c.fill();

    // ---- the charge inside it ----
    const ix = H.x + H.pad;
    const iy = H.y + H.pad;
    const iw = H.w - H.pad * 2;
    const ih = H.h - H.pad * 2;

    if (st !== 'unknown') {
      // a floor of 10 px: below it the remaining charge is not a thin sliver, it is nothing,
      // and "nothing" is the one reading a gauge must never show while the device is awake
      const fw = Math.max(10, iw * lv);
      c.save();
      c.beginPath();
      c.roundRect(ix, iy, iw, ih, 8);
      c.clip();

      c.fillStyle = col;
      c.globalAlpha = crit ? brownout(now) : 0.9;
      c.fillRect(ix, iy, fw, ih);
      c.globalAlpha = 1;

      if (st === 'charging') {
        // the sweep only exists while current is actually going in — at `full` it stops, which
        // is how the widget says "done" without a second caption
        const travel = ((now / 1100) % 1) * (fw + 60) - 30;
        sweep(c, ix + travel, iy, ih);
        c.globalAlpha = 1;

        // the ghost of the next few percent, breathing at the fill's leading edge
        c.globalAlpha = 0.18 + 0.16 * (0.5 + 0.5 * Math.sin(now / 420));
        c.fillStyle = col;
        c.fillRect(ix + fw, iy, Math.min(iw - fw, iw * 0.09), ih);
        c.globalAlpha = 1;
      }
      c.restore();
    }

    // ---- the plug-in burst ----
    if (p > 0 && p < 1) {
      // a ring leaving the terminal, where the cable went in. It fades as it grows, so the
      // burst reads as an arrival rather than as a permanent decoration.
      const e = 1 - (1 - p) * (1 - p);
      c.globalAlpha = (1 - p) * 0.8;
      c.strokeStyle = col;
      c.lineWidth = 8 * (1 - p) + 2;
      c.beginPath();
      c.arc(H.x + H.w + 15, H.y + H.h / 2, 14 + e * 96, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }

    // ---- the bolt ----
    if (st === 'charging' || st === 'full') {
      // it slams in overscaled on the first frames after the plug and settles — the eye reads
      // the overshoot as impact, and a bolt that merely appears reads as a redraw
      const punch = p < 1 ? 1 + (1 - p) * 1.4 : 1;
      const idle = st === 'full' ? 1 : 1 + 0.08 * Math.sin(now / 160);
      c.globalAlpha = st === 'full' ? 0.55 : 1;
      drawBolt(c, H.x + H.w / 2, H.y + H.h / 2, 30 * punch * idle, '#ffffff');
      c.globalAlpha = 1;
    }

    c.restore();
  },
};

// ---- the vertical gauge -------------------------------------------------------------------

const V = { x: 196, y: 46, w: 88, h: 190, segs: 10 } as const;

export const batteryV: Scene = {
  id: 'batteryV',
  kind: 'widget',
  draw({ c, now }) {
    const st = battState();
    battMood(st, now);

    const lv = st === 'unknown' ? 0 : battery.level;
    const col = battColor(st);
    const p = plugProgress(now);
    const crit = st === 'critical';

    c.save();
    if (crit) {
      const tr = tremble(now, 1.6);
      c.translate(tr.x, tr.y);
    }

    // the number on top, above the cap, for the same reason as the horizontal one
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = col;
    c.globalAlpha = crit ? 0.55 + 0.45 * brownout(now) : 1;
    c.font = `700 40px ${MONO}`;
    c.fillText(st === 'unknown' ? '--' : `${Math.round(lv * 100)}%`, 240, 22);
    c.globalAlpha = 1;

    // cap and shell
    c.fillStyle = col;
    c.beginPath();
    c.roundRect(V.x + 26, V.y - 14, 36, 12, 4);
    c.fill();
    c.strokeStyle = col;
    c.lineWidth = 8;
    c.beginPath();
    c.roundRect(V.x, V.y, V.w, V.h, 14);
    c.stroke();

    // the ribs. A segmented cell says "how much is left" in a glance the way a continuous bar
    // cannot, and it is also the one shape that survives the grid at this width.
    const filled = Math.round(lv * V.segs);
    const step = (V.h - 20) / V.segs;
    for (let i = 0; i < V.segs; i++) {
      const y = V.y + V.h - 12 - step * (i + 1);
      const h = step - 6;
      const lit = i < filled;
      if (lit) {
        // the topmost lit rib is the live one: it breathes while charging and browns out while
        // critical, so at five percent the single remaining rib is visibly failing
        const top = i === filled - 1;
        c.globalAlpha = crit && top ? brownout(now)
          : st === 'charging' && top ? 0.4 + 0.6 * Math.abs(Math.sin(now / 300))
            : 1;
        c.fillStyle = col;
        c.beginPath();
        c.roundRect(V.x + 11, y, V.w - 22, h, 4);
        c.fill();
        c.globalAlpha = 1;
      } else {
        // an empty rib is drawn, not skipped: the empty half of a gauge is information
        c.strokeStyle = C(MAIN, 0.18);
        c.lineWidth = 2;
        c.beginPath();
        c.roundRect(V.x + 11, y, V.w - 22, h, 4);
        c.stroke();
      }
    }

    // the charging front: the next rib up flickers on ahead of the charge
    if (st === 'charging' && filled < V.segs) {
      const y = V.y + V.h - 12 - step * (filled + 1);
      c.globalAlpha = 0.16 + 0.2 * (0.5 + 0.5 * Math.sin(now / 380));
      c.fillStyle = col;
      c.beginPath();
      c.roundRect(V.x + 11, y, V.w - 22, step - 6, 4);
      c.fill();
      c.globalAlpha = 1;
    }

    if (p > 0 && p < 1) {
      const e = 1 - (1 - p) * (1 - p);
      c.globalAlpha = (1 - p) * 0.8;
      c.strokeStyle = col;
      c.lineWidth = 8 * (1 - p) + 2;
      c.beginPath();
      c.arc(V.x + V.w / 2, V.y - 8, 12 + e * 84, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }

    if (st === 'charging' || st === 'full') {
      const punch = p < 1 ? 1 + (1 - p) * 1.4 : 1;
      const idle = st === 'full' ? 1 : 1 + 0.08 * Math.sin(now / 160);
      c.globalAlpha = st === 'full' ? 0.55 : 1;
      drawBolt(c, V.x + V.w / 2, V.y + V.h / 2, 24 * punch * idle, '#ffffff');
      c.globalAlpha = 1;
    }


    c.restore();
  },
};
