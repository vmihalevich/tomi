import { MAIN } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import type { WeatherCode } from '@/i18n/weather';

/**
 * The sky, drawn.
 *
 * Lifted out of `widgets.ts` when the day-arc widget arrived and needed the same sun, the
 * same moon and the same clouds. Two copies of a sun that has to look like the same sun is
 * the sort of duplication that only shows up months later, as two suns that no longer do.
 *
 * Nothing here allocates: the frame path is shared with the face at 60 Hz, and a gradient
 * per frame is the one canvas call expensive enough to notice.
 */

export function drawSun(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  now: number,
): void {
  c.save();
  c.translate(x, y);
  c.rotate(now / 4000);
  c.strokeStyle = GOLD;
  c.lineWidth = 4;
  c.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    c.beginPath();
    c.moveTo(Math.cos(a) * (r + 10), Math.sin(a) * (r + 10));
    c.lineTo(Math.cos(a) * (r + 22), Math.sin(a) * (r + 22));
    c.stroke();
  }
  c.restore();
  c.fillStyle = GOLD;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
}

export function drawMoon(c: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  c.fillStyle = GOLD;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
  // the crescent is cut out, not painted over: this scene does not know what is behind it
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(x + r * 0.55, y - r * 0.38, r * 0.92, 0, 7);
  c.fill();
  c.restore();
}

export function drawCloud(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  alpha: number,
): void {
  c.save();
  c.globalAlpha = alpha;
  c.fillStyle = C(MAIN, 0.9);
  c.translate(x, y);
  c.scale(s, s);
  c.beginPath();
  c.arc(-27, 12, 22, 0, 7);
  c.arc(0, 0, 27, 0, 7);
  c.arc(26, 12, 20, 0, 7);
  c.fill();
  c.beginPath();
  c.roundRect(-34, 6, 82, 28, 10);
  c.fill();
  c.restore();
}

export function drawBolt(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  col: string,
): void {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.fillStyle = col;
  c.beginPath();
  c.moveTo(0.12, -1);
  c.lineTo(-0.45, 0.15);
  c.lineTo(-0.05, 0.15);
  c.lineTo(-0.12, 1);
  c.lineTo(0.45, -0.15);
  c.lineTo(0.05, -0.15);
  c.closePath();
  c.fill();
  c.restore();
}

function drawFall(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  now: number,
  kind: 'rain' | 'snow' | 'sleet',
  heavy: boolean,
): void {
  const n = heavy ? 6 : 4;
  const speed = kind === 'snow' ? 2200 : heavy ? 700 : 1000;
  for (let i = 0; i < n; i++) {
    const px = x - 32 + (i * 64) / (n - 1);
    const t = (now / speed + i * 0.37) % 1;
    const py = y + t * 44;
    const a = 0.85 * (1 - t);
    if (kind === 'snow' || (kind === 'sleet' && i % 2 === 0)) {
      c.fillStyle = C(MAIN, a);
      c.beginPath();
      c.arc(px + Math.sin(t * 6 + i) * 4, py, 3.2, 0, 7);
      c.fill();
    } else {
      c.strokeStyle = C(MAIN, a);
      c.lineWidth = 3;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(px, py);
      c.lineTo(px - 2, py + 9);
      c.stroke();
    }
  }
}

export function drawFog(c: CanvasRenderingContext2D, x: number, y: number, now: number): void {
  for (let i = 0; i < 4; i++) {
    const dx = Math.sin(now / 2600 + i) * 12;
    c.strokeStyle = C(MAIN, 0.55 - i * 0.08);
    c.lineWidth = 5;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x - 42 + dx, y + i * 14);
    c.lineTo(x + 42 + dx, y + i * 14);
    c.stroke();
  }
}

/** The one badge for a sky, at `cx, cy`, scaled 1 for the weather widget's own corner. */
export function wxArt(
  c: CanvasRenderingContext2D,
  now: number,
  code: WeatherCode,
  day: boolean,
  cx = 148,
  cy = 96,
): void {
  if (code === 'fog') {
    drawCloud(c, cx, cy - 12, 0.85, 0.5);
    drawFog(c, cx, cy + 26, now);
    return;
  }

  const sunny = code === 'clear' || code === 'mainly_clear' || code === 'partly_cloudy' || code === 'showers';
  if (sunny) {
    const solo = code === 'clear';
    if (day) drawSun(c, solo ? cx : cx - 28, solo ? cy : cy - 18, solo ? 34 : 27, now);
    else drawMoon(c, solo ? cx : cx - 28, solo ? cy : cy - 18, solo ? 32 : 26);
  }
  if (code === 'clear') return;

  const drift = Math.sin(now / 1800) * 6;
  drawCloud(c, cx + (sunny ? 22 : 0) + drift, cy + 12, code === 'mainly_clear' ? 0.72 : 1, 1);

  if (code === 'rain' || code === 'drizzle' || code === 'showers') {
    drawFall(c, cx + (sunny ? 22 : 0), cy + 46, now, 'rain', code !== 'drizzle');
  } else if (code === 'snow') {
    drawFall(c, cx, cy + 46, now, 'snow', true);
  } else if (code === 'sleet') {
    drawFall(c, cx, cy + 46, now, 'sleet', true);
  } else if (code === 'thunder') {
    drawBolt(c, cx, cy + 58, 22 * (1 + 0.1 * Math.sin(now / 140)), GOLD);
  }
}

/**
 * The colour of the sky at a given point of the day, 0..1 with sunrise at 0.25 and sunset at
 * 0.75 (see `dayFraction`). Returned as two stops so the caller can bake its own gradient.
 *
 * Deliberately not theme-coloured: dawn is orange in every palette, and a sky that took the
 * accent colour would stop being a sky. The pixel grid tints it back toward the theme anyway.
 */
const BANDS: readonly (readonly [number, string, string])[] = [
  [0.0, '#05060f', '#0b1026'], // deep night
  [0.2, '#101a3a', '#2a2350'], // first light
  [0.25, '#3d2a52', '#c86a3e'], // sunrise
  [0.3, '#5a86c4', '#e8a05a'], // dawn glow
  [0.5, '#3f86d8', '#9fd0f5'], // noon
  [0.7, '#3f7fd0', '#e0b070'], // late afternoon
  [0.75, '#3a3a6a', '#e2703a'], // sunset
  [0.8, '#141b3c', '#5a3560'], // dusk
  [1.0, '#05060f', '#0b1026'],
];

function skyBand(f: number): readonly [string, string] {
  const t = ((f % 1) + 1) % 1;
  for (let i = 1; i < BANDS.length; i++) {
    if (t <= BANDS[i][0]) {
      // nearest band rather than an interpolated one: the grid quantises the colour to a
      // palette anyway, so a blend costs a per-frame parse and buys nothing visible
      const lo = BANDS[i - 1];
      const hi = BANDS[i];
      return t - lo[0] < hi[0] - t ? [lo[1], lo[2]] : [hi[1], hi[2]];
    }
  }
  return [BANDS[0][1], BANDS[0][2]];
}

/**
 * The sky, painted.
 *
 * The two stops are real sky colours, and a real sky at noon is far brighter than anything
 * else this app puts on screen — a full-bleed cornflower blue behind a phosphor face reads
 * as a bug rather than as daylight, and the low-alpha captions over it become unreadable.
 * So the gradient is laid down and then knocked back: same hue relationships, a third of the
 * luminance, which is what a sky looks like through a CRT.
 *
 * The gradient is cached on the two colours and the height, because `createLinearGradient`
 * is the one canvas call in the scene layer expensive enough to matter at 60 Hz, and the
 * colours only change when the band does — a few times a day.
 */
let gradKey = '';
let grad: CanvasGradient | null = null;

export function paintSky(c: CanvasRenderingContext2D, f: number, w: number, h: number): void {
  const [top, bottom] = skyBand(f);
  const key = `${top}|${bottom}|${h}`;
  if (key !== gradKey || !grad) {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    grad = g;
    gradKey = key;
  }
  c.fillStyle = grad;
  c.fillRect(0, 0, w, h);
  c.fillStyle = 'rgba(0,0,0,.55)';
  c.fillRect(0, 0, w, h);
}
