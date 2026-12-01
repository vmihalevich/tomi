import { S, MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { wt } from '@/i18n/weather';
import { MONO, fitText, caption, label, durationText } from './draw';
import { soften } from '@/ui/soft-case';
import { drawSun, drawMoon, paintSky } from './sky-art';
import { wxCurrent, wxSun, wxCanLocate, wxLocate, wxRetry, wxLoad, dayFraction } from './weather-source';
import { sceneExpression } from './face-link';
import type { Scene } from './registry';

/**
 * Where the sun is.
 *
 * The scene list had ten widgets and not one of them answered a question about *today*: two
 * clocks that know the minute, a calendar that knows the date, a weather widget that knows
 * the sky right now. None of them could tell you it gets dark in forty minutes, which is the
 * single most useful thing a device on a desk can say in the afternoon.
 *
 * All of it is computed on the device from a latitude and a longitude — see the sun maths in
 * `weather-source.ts`. No request, no key, no cost. It needs a place, and the honest failure
 * when there is none is to say so and offer the one tap that fixes it, exactly as the weather
 * widget does; a day arc drawn around a guessed latitude would be a picture of somewhere else.
 */

const HORIZON = 196;
/**
 * 116, not 132.
 *
 * At 132 the apex of the arc sits at y 64 and the sun's rays reach 42px beyond its centre,
 * so around the middle of the day the body was drawn straight through the headline. Pulling
 * the arc in clears it, and the two horizon marks still land well inside the frame.
 */
const ARC_R = 116;

/** Local time, in the interface language, with the engine's own idea of 12- vs 24-hour. */
function clockText(ms: number): string {
  const d = new Date(ms);
  try {
    return d.toLocaleTimeString(S.lang, { hour: '2-digit', minute: '2-digit' });
  } catch {
    return d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' });
  }
}


/** Told once per entry, and again if the golden hour arrives while the widget is open. */
let goldenShown = false;

const sky: Scene = {
  id: 'sky',
  kind: 'widget',
  enter() {
    goldenShown = false;
    wxLoad();
  },
  tap() {
    if (wxCanLocate()) {
      wxLocate();
      return;
    }
    wxRetry();
  },
  draw({ c, now }) {
    wxLoad();
    const d = wxCurrent();
    const sun = wxSun();
    const f = dayFraction();

    // no place means no sun times, so there is no hour to paint either: the night band
    // rather than a confident noon, which would be a picture of a day we cannot vouch for
    paintSky(c, f ?? 0, 480, HORIZON);

    // the ground, and the arc the sun runs along
    c.fillStyle = 'rgba(6,10,14,.85)';
    c.fillRect(0, HORIZON, 480, 270 - HORIZON);
    c.strokeStyle = C(MAIN, 0.5);
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, HORIZON);
    c.lineTo(480, HORIZON);
    c.stroke();

    c.strokeStyle = C(MAIN, 0.22);
    c.lineWidth = 2;
    c.setLineDash([5, 7]);
    c.beginPath();
    c.arc(240, HORIZON, ARC_R, Math.PI, 0);
    c.stroke();
    c.setLineDash([]);

    c.textAlign = 'center';
    c.textBaseline = 'middle';

    if (!d || !sun || f === null) {
      c.fillStyle = C(MAIN, 0.7);
      fitText(c, wt(d && !sun ? (new Date().getHours() > 12 ? 'polarDay' : 'polarNight') : 'noPlace'),
        240, 120, 430, 600, 22);
      if (wxCanLocate()) {
        c.fillStyle = C(MAIN, 0.4);
        fitText(c, wt('tapLocate'), 240, 232, 420, 500, 14);
      }
      return;
    }

    // 0.25 is sunrise on the left horizon, 0.75 sunset on the right; night runs the same arc
    // for the moon, so the widget is never blank and never lies about which body is up
    const day = f >= 0.25 && f <= 0.75;
    const t = day ? (f - 0.25) / 0.5 : ((f > 0.75 ? f - 0.75 : f + 0.25) / 0.5);
    const ang = Math.PI - t * Math.PI;
    const bx = 240 + Math.cos(ang) * ARC_R;
    const by = HORIZON - Math.sin(ang) * ARC_R;

    /*
     * The travelled part of the arc, solid, so the shape of the day so far is visible.
     *
     * The end angle is `2π − ang`, and the mirror is the whole point. Canvas puts angle `a`
     * at `cy + r·sin a`, so the top of the circle is angles π…2π — which is why the dashed
     * guide above is `π → 0` and comes out over the horizon. But the body's position is
     * computed as `HORIZON − sin(ang)·R`, i.e. at canvas angle `−ang`. Passing `ang`
     * straight to `arc` therefore asked for π → ang+2π: the top half *plus* `2·ang` of the
     * bottom half, so a gold arc dived below the horizon on the right, and at dawn the whole
     * circle was stroked. Reflecting the angle makes the stroke end exactly under the sun.
     */
    c.strokeStyle = day ? GOLD : C(MAIN, 0.45);
    c.lineWidth = 3;
    c.beginPath();
    c.arc(240, HORIZON, ARC_R, Math.PI, 2 * Math.PI - ang, false);
    c.stroke();

    if (day) drawSun(c, bx, by, 20, now);
    else drawMoon(c, bx, by, 18);

    const golden = Math.abs(sun.minutes) <= 40;
    if (golden && !goldenShown) {
      goldenShown = true;
      // the sky's own moment: squinting into a low sun, or the calm of the last light
      sceneExpression(sun.event === 'sunset' ? ['calm', 'quiet'] : ['sun', 'morning'], { holdMs: 2800 });
    }
    if (!golden) goldenShown = false;

    // the two horizon marks, labelled with the actual times
    for (const [x, key, at] of [[240 - ARC_R, 'sunrise', sun.rise], [240 + ARC_R, 'sunset', sun.set]] as const) {
      c.fillStyle = C(ACC, 0.9);
      c.beginPath();
      c.arc(x, HORIZON, 4, 0, 7);
      c.fill();
      c.fillStyle = C(MAIN, 0.75);
      c.font = `700 15px ${MONO}`;
      label(c, clockText(at), x, HORIZON + 20, true);
      c.fillStyle = C(MAIN, 0.4);
      fitText(c, wt(key), x, HORIZON + 38, 150, 500, 12);
    }

    // the headline: how long until the next event, which is what the widget is for
    const mins = Math.round(Math.abs(sun.minutes));
    c.fillStyle = golden ? GOLD : C(MAIN, 0.9);
    fitText(
      c,
      golden ? wt('golden') : `${wt(sun.event)} · ${(mins / 60) | 0}:${String(mins % 60).padStart(2, '0')}`,
      240, 26, 400, 700, 18,
    );

    caption(c, `${soften(wt('daylight'))} ${durationText((sun.set - sun.rise) / 60_000)}`, C(MAIN, 0.45), 262, 14);
  },
};

export const SKY_WIDGETS = [sky];
