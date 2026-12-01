import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { wt, WEATHER_TRAITS, weatherOverlay, type WeatherCode } from '@/i18n/weather';
import { MONO, caption, ease, fitText, rnd, label } from './draw';
import { t } from '@/i18n';
import { drawSun, drawMoon, drawCloud, drawFog, paintSky } from './sky-art';
import { wxCurrent, wxLoad, wxSun, wxImperial, dayByClock, dayFraction } from './weather-source';
import { sceneExpression, sceneOverlaysHeld } from './face-link';
import type { Scene } from './registry';

/**
 * A window, with today outside it.
 *
 * The brief asked for something ambient that just runs and something tied to the time of day
 * or the weather, and the honest reading of the scene list was that neither existed. The
 * nine ambient screens are all indoors and all timeless — a starfield at two in the
 * afternoon, a snowfall in July — and the two scenes that *do* know the real sky are both
 * instruments: the weather widget is a readout and the day arc is a chart. Nothing in the
 * list simply looked out of the window.
 *
 * So: one scene, both axes. The sky behind the glass is painted at the real point of the real
 * day (`dayFraction`, from the same shared reading everything else uses), the sun and moon
 * ride the same arc, and whatever the sky is actually doing is doing it outside — clouds,
 * rain on the glass, snow settling on the sill, fog swallowing the view, a thunderclap that
 * lights the room. At night a lamp comes on indoors and the glass starts reflecting it.
 *
 * This is also the scene that finally *uses* `WEATHER_TRAITS`. The face wears whatever
 * element the sky implies — through `weatherOverlay`, so the "is the sun high enough to
 * squint at" question is answered in one place rather than re-derived here — and the
 * expression it reacts with comes off the same row. Eleven skies, no chain of ifs, and a
 * twelfth condition added to `WeatherCode` fails the build until it has a row.
 *
 * With no reading at all the scene is still worth having: the glass shows the time of day
 * from the clock, and it says plainly that it cannot see the weather rather than picking one.
 */

/** the glass, in content coordinates */
const GX = 46;
const GY = 18;
const GW = 388;
const GH = 196;

const DROPS = 26;
const FLAKES = 34;
/** condensation blobs, cleared by a tap and creeping back */
const MIST = 22;

interface Drop {
  x: number;
  y: number;
  v: number;
  len: number;
  /** side-to-side crawl, so a drop on glass does not fall like rain in air */
  drift: number;
}

interface Flake {
  x: number;
  y: number;
  v: number;
  s: number;
  ph: number;
}

const WD = {
  drops: Array.from({ length: DROPS }, (): Drop => ({ x: 0, y: 0, v: 0, len: 0, drift: 0 })),
  flakes: Array.from({ length: FLAKES }, (): Flake => ({ x: 0, y: 0, v: 0, s: 0, ph: 0 })),
  mist: Array.from({ length: MIST }, () => ({ x: 0, y: 0, r: 0 })),
  /** 0 clear glass … 1 fully fogged. Rises with wet weather, wiped by a tap */
  fog: 0,
  /** settled snow on the sill, in eight columns */
  sill: new Float32Array(8),
  /** 0..1 lightning */
  flash: 0,
  nextFlash: 0,
  /** which sky the scene last reacted to */
  shown: null as WeatherCode | null,
  /** rate-limits the golden-hour look to once per arrival */
  golden: false,
  /** cloud phases, so the three clouds are not one cloud drawn three times */
  cloudPh: [0, 2.1, 4.3],
};

function seed(now: number): void {
  for (const d of WD.drops) {
    d.x = rnd(GX + 6, GX + GW - 6);
    d.y = rnd(GY, GY + GH);
    d.v = rnd(24, 70);
    d.len = rnd(6, 16);
    d.drift = rnd(-6, 6);
  }
  for (const f of WD.flakes) {
    f.x = rnd(GX, GX + GW);
    f.y = rnd(GY, GY + GH);
    f.v = rnd(10, 26);
    f.s = rnd(1.4, 3.2);
    f.ph = rnd(0, 6.283);
  }
  for (const m of WD.mist) {
    m.x = rnd(GX + 10, GX + GW - 10);
    m.y = rnd(GY + 10, GY + GH - 10);
    m.r = rnd(14, 38);
  }
  WD.sill.fill(0);
  WD.fog = 0;
  WD.flash = 0;
  WD.nextFlash = now + rnd(5000, 14_000);
  WD.shown = null;
  WD.golden = false;
}

/** The plain clock stands in when there is no place, exactly as the bonsai does. */
function clockFraction(): number {
  const d = new Date();
  return (d.getHours() + d.getMinutes() / 60) / 24;
}

/** Something in the face about the sky, from the condition's own row. */
function reactToSky(code: WeatherCode): void {
  const tr = WEATHER_TRAITS[code];
  // a clear sky is not news; reacting to it every time would make the scene a slot machine
  if (tr.severity === 0 && Math.random() > 0.4) return;
  sceneExpression(tr.tags, { holdMs: 2800 });
}

const windowScene: Scene = {
  id: 'window',
  kind: 'screen',
  enter() {
    seed(performance.now());
    wxLoad();
    const d = wxCurrent();
    if (d) reactToSky(d.code);
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    // wipe the glass. The one thing a person does at a fogged window, and the only
    // interaction the scene has any business offering
    if (WD.fog > 0.12) {
      WD.fog = 0;
      sceneExpression(['calm', 'idle'], { holdMs: 1600 });
      return;
    }
    // a clear window: look at what is out there instead
    const d = wxCurrent();
    if (d) reactToSky(d.code);
    else sceneExpression(['quiet', 'weird'], { holdMs: 1600 });
  },
  draw({ c, now, dt }) {
    wxLoad();
    const d = wxCurrent();
    const frac = dayFraction() ?? clockFraction();
    const code = d?.code ?? null;
    const isDay = d?.is_day ?? dayByClock();
    const tr = code ? WEATHER_TRAITS[code] : null;
    const hour = new Date().getHours();
    // Two notions of night, and both are wanted. `night` is about the *painted* sky and comes
    // off the same sun-stretched fraction the arc is drawn along; `isDay` is what the provider
    // said, and it is what the overlay decision has to use — a reading can arrive from a place
    // whose sun is not the one the clock on this desk implies.
    const night = frac < 0.24 || frac > 0.78;

    if (code !== null) {
      if (WD.shown !== null && WD.shown !== code) reactToSky(code);
      WD.shown = code;
      // the face wears the sky. `weatherOverlay` owns the "is the sun high" question, so a
      // low winter sun does not make the bot squint and a night sky wears nothing at all
      const el = weatherOverlay(code, { isDay, hour });
      if (el) sceneOverlaysHeld(`window-${el}`, [el], now);
      else if (night) sceneOverlaysHeld('window-night', ['night'], now);
    }

    // ---- the sky behind the glass ----
    c.save();
    c.beginPath();
    c.rect(GX, GY, GW, GH);
    c.clip();
    // paintSky lays down its own full-bleed gradient; the clip keeps it inside the frame
    c.translate(GX, GY);
    paintSky(c, frac, GW, GH);
    c.translate(-GX, -GY);

    // the light the sky gives, which everything outside is drawn against
    const light = tr ? tr.light : 0.7;
    /**
     * Whether the position of the sun is actually known.
     *
     * `dayFraction` needs a latitude and returns null without one, so `frac` above has
     * already fallen back to the wall clock — which is fine for tinting a sky (noon is noon
     * everywhere) and is not fine for putting a sun in it. The first pass drew a confident
     * sun over "NO WEATHER DATA", which is the exact shape of small lie the weather widget
     * was rewritten to stop telling. No place, no sun.
     */
    const placed = dayFraction() !== null;

    // sun or moon, on the same arc the day-arc widget uses
    const sun = wxSun();
    const bodyT = frac >= 0.25 && frac <= 0.75
      ? (frac - 0.25) / 0.5
      : (frac > 0.75 ? frac - 0.75 : frac + 0.25) / 0.5;
    const ang = Math.PI - bodyT * Math.PI;
    const bxp = GX + GW / 2 + Math.cos(ang) * (GW * 0.42);
    const byp = GY + GH * 0.86 - Math.sin(ang) * (GH * 0.62);
    // Hidden behind thick weather: a sun blazing through an overcast is the other thing a
    // window can be obviously wrong about. The threshold sits between `overcast` (0.42) and
    // `partly_cloudy` (0.7), so a broken sky still shows one and a closed one does not.
    const bodyA = Math.min(1, Math.max(0, (light - 0.4) / 0.28));
    if (placed && bodyA > 0.02) {
      c.globalAlpha = bodyA;
      if (!night) drawSun(c, bxp, byp, 15, now);
      else drawMoon(c, bxp, byp, 13);
      c.globalAlpha = 1;
    }

    // stars at night, and only when the sky is clear enough to have any
    if (night && light > 0.5) {
      for (let i = 0; i < 18; i++) {
        const sx = GX + 14 + ((i * 97) % (GW - 28));
        const sy = GY + 10 + ((i * 53) % (GH * 0.55));
        c.fillStyle = `rgba(255,255,255,${0.25 + 0.25 * Math.sin(now / 900 + i)})`;
        c.beginPath();
        c.arc(sx, sy, 1.2, 0, 7);
        c.fill();
      }
    }

    // the far hills: a horizon, so the glass is a view rather than a colour field
    const hy = GY + GH * 0.78;
    c.fillStyle = 'rgba(4,10,12,.78)';
    c.beginPath();
    c.moveTo(GX, GY + GH);
    c.lineTo(GX, hy + 10);
    for (let i = 0; i <= 8; i++) {
      const x = GX + (GW * i) / 8;
      c.lineTo(x, hy - (i % 2 ? 12 : 3) - Math.sin(i * 1.7) * 5);
    }
    c.lineTo(GX + GW, GY + GH);
    c.closePath();
    c.fill();

    // clouds, as many as the sky has. None at all when there is no reading: an empty sky is
    // the only one this scene is entitled to draw when it cannot see out
    const clouds = !tr ? 0 : tr.light > 0.85 ? 0 : tr.light > 0.6 ? 1 : tr.light > 0.4 ? 2 : 3;
    for (let i = 0; i < clouds; i++) {
      const ph = WD.cloudPh[i];
      const span = GW + 160;
      const cx = GX - 80 + ((now / (26_000 + i * 9000) + ph / 6.283) % 1) * span;
      const cy = GY + 34 + i * 26 + Math.sin(now / 4200 + ph) * 5;
      drawCloud(c, cx, cy, 0.5 + i * 0.12, 0.32 + (1 - light) * 0.4);
    }

    if (code === 'fog') drawFog(c, GX + GW / 2, GY + GH * 0.5, now);

    // ---- what is falling ----
    const wet = tr?.wet ?? false;
    const snowing = code === 'snow' || code === 'sleet';

    if (wet) {
      // rain on the *glass*: drops crawl and lengthen rather than streaking past
      c.strokeStyle = 'rgba(190,230,255,.6)';
      c.lineWidth = 2;
      c.lineCap = 'round';
      for (const dr of WD.drops) {
        dr.y += dr.v * dt;
        dr.x += dr.drift * dt;
        if (dr.y > GY + GH) {
          dr.y = GY - rnd(0, 30);
          dr.x = rnd(GX + 6, GX + GW - 6);
          dr.v = rnd(24, 70);
          dr.len = rnd(6, 16);
        }
        c.beginPath();
        c.moveTo(dr.x, dr.y);
        c.lineTo(dr.x - dr.drift * 0.08, dr.y + dr.len);
        c.stroke();
      }
    }

    if (snowing) {
      for (const f of WD.flakes) {
        f.y += f.v * dt;
        f.x += Math.sin(now / 1100 + f.ph) * 0.6;
        const col = Math.min(7, Math.max(0, (((f.x - GX) / GW) * 8) | 0));
        if (f.y > GY + GH - WD.sill[col]) {
          if (WD.sill[col] < 14) WD.sill[col] += 0.09;
          f.y = GY - 4;
          f.x = rnd(GX, GX + GW);
        }
        c.fillStyle = `rgba(255,255,255,${0.4 + f.s * 0.15})`;
        c.beginPath();
        c.arc(f.x, f.y, f.s, 0, 7);
        c.fill();
      }
      // the drift that has settled against the bottom of the pane
      c.fillStyle = 'rgba(255,255,255,.28)';
      c.beginPath();
      c.moveTo(GX, GY + GH);
      for (let i = 0; i < 8; i++) c.lineTo(GX + (GW * (i + 0.5)) / 8, GY + GH - WD.sill[i]);
      c.lineTo(GX + GW, GY + GH);
      c.closePath();
      c.fill();
    }

    // ---- thunder ----
    if (code === 'thunder') {
      if (now > WD.nextFlash) {
        WD.nextFlash = now + rnd(6000, 18_000);
        WD.flash = 1;
        if (Math.random() < 0.5) sceneExpression(['bother', 'weird'], { holdMs: 1600 });
      }
      if (WD.flash > 0) {
        WD.flash = Math.max(0, WD.flash - dt * 4.2);
        // two strikes rather than a fade, same as the rain screen: lightning flickers
        const a = WD.flash > 0.72 ? 0.5 : WD.flash > 0.48 ? 0.1 : WD.flash * 0.3;
        c.fillStyle = `rgba(215,240,255,${a})`;
        c.fillRect(GX, GY, GW, GH);
      }
    }

    // ---- condensation ----
    // it fogs up when it is wet or cold outside, and only then. The wipe is what makes the
    // glass feel like glass, and it comes back slowly enough to be worth doing again
    const wantFog = (wet ? 0.55 : 0) + (snowing ? 0.5 : 0) + ((d?.temp_c ?? 12) < 3 ? 0.3 : 0);
    WD.fog += (Math.min(0.85, wantFog) - WD.fog) * ease(dt, 0.045);
    if (WD.fog > 0.02) {
      c.fillStyle = `rgba(226,244,255,${WD.fog * 0.3})`;
      for (const m of WD.mist) {
        c.beginPath();
        c.arc(m.x, m.y, m.r, 0, 7);
        c.fill();
      }
    }
    c.restore();

    // ---- the frame ----
    c.strokeStyle = C(MAIN, 0.55);
    c.lineWidth = 6;
    c.beginPath();
    c.rect(GX, GY, GW, GH);
    c.stroke();
    // mullions
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(GX + GW / 2, GY);
    if (!(d && code)) {
      // broken around the "no place" label below, which would otherwise be cut in two
      c.lineTo(GX + GW / 2, GY + GH * 0.34 - 15);
      c.moveTo(GX + GW / 2, GY + GH * 0.34 + 15);
    }
    c.lineTo(GX + GW / 2, GY + GH);
    c.moveTo(GX, GY + GH * 0.5);
    c.lineTo(GX + GW, GY + GH * 0.5);
    c.stroke();
    // the sill
    c.fillStyle = C(MAIN, 0.3);
    c.beginPath();
    c.roundRect(GX - 12, GY + GH + 2, GW + 24, 12, 3);
    c.fill();

    // ---- indoors ----
    // a lamp after dark, and the glass starts reflecting it. Three flat circles rather than
    // a radial gradient: a gradient here is the one canvas call at 60 Hz worth avoiding
    if (night) {
      for (let i = 3; i >= 1; i--) {
        c.fillStyle = C(ACC, 0.05 / i);
        c.beginPath();
        c.arc(414, 236, 22 * i, 0, 7);
        c.fill();
      }
      c.fillStyle = GOLD;
      c.beginPath();
      c.arc(414, 236, 7 + Math.sin(now / 1700) * 0.6, 0, 7);
      c.fill();
      c.strokeStyle = C(MAIN, 0.4);
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(414, 243);
      c.lineTo(414, 258);
      c.stroke();
    }

    // a plant on the sill: the one living thing indoors, and it leans toward the light
    const lean = (light - 0.5) * 0.25;
    c.strokeStyle = C(MAIN, 0.6);
    c.lineWidth = 3;
    c.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const bx0 = 70 + i * 9;
      c.beginPath();
      c.moveTo(bx0, 244);
      c.quadraticCurveTo(
        bx0 + lean * 26 + Math.sin(now / 2600 + i) * 2,
        232,
        bx0 + lean * 44 + (i - 1) * 9 + Math.sin(now / 2600 + i) * 4,
        220 + i * 3,
      );
      c.stroke();
    }
    c.fillStyle = C(MAIN, 0.35);
    c.beginPath();
    c.roundRect(62, 244, 34, 14, 3);
    c.fill();

    // ---- the one line of text ----
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    if (d && code) {
      const imp = wxImperial();
      const temp = Math.round(imp ? d.temp_c * 1.8 + 32 : d.temp_c);
      c.fillStyle = C(MAIN, 0.7);
      c.font = `700 15px ${MONO}`;
      label(c, `${temp}°`, 120, 250);
      c.fillStyle = C(MAIN, 0.42);
      fitText(c, wt(code), 152, 250, 150, 500, 13);
      if (sun) {
        const golden = Math.abs(sun.minutes) <= 40;
        if (golden && !WD.golden) {
          WD.golden = true;
          sceneExpression(sun.event === 'sunset' ? ['calm', 'quiet'] : ['sun', 'morning'], {
            holdMs: 2800,
          });
        }
        if (!golden) WD.golden = false;
        c.fillStyle = golden ? GOLD : C(MAIN, 0.3);
        const mins = Math.round(Math.abs(sun.minutes));
        fitText(
          c,
          golden ? wt('golden') : `${wt(sun.event)} ${(mins / 60) | 0}:${String(mins % 60).padStart(2, '0')}`,
          306, 250, 98, 500, 12,
        );
      }
    } else {
      c.fillStyle = C(MAIN, 0.35);
      // the line stops short of the night lamp at x 414
      fitText(c, wt('noData'), 120, 250, 280, 500, 13);
      // and on the glass itself, because the bottom line is easy to miss and an empty view
      // could otherwise be read as "it is a clear night out"
      c.textAlign = 'center';
      c.fillStyle = C(MAIN, 0.5);
      fitText(c, wt('noPlace'), GX + GW / 2, GY + GH * 0.34, GW - 40, 600, 18);
    }

    if (WD.fog > 0.12) caption(c, t('scWdWipe'), C(MAIN, 0.5), 264, 11);
  },
};

export const WINDOW_SCREENS = [windowScene];
