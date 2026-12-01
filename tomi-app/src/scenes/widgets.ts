import { openMedia, release, SenseBlocked, onRevoke } from '@/platform/senses';
import { S, MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { wt, WEATHER_TRAITS } from '@/i18n/weather';
import { MONO, fitText, font, pad2, ease, gate, px, label, durationText } from './draw';
import { t } from '@/i18n';
import { soften } from '@/ui/soft-case';
import { drawCloud, wxArt } from './sky-art';
import {
  wxLoad, wxCurrent, wxLoading, wxCanLocate, wxLocate, wxRetry, wxImperial, wxSun, dayByClock,
} from './weather-source';
import { publishSceneAudio, clearSceneAudio, noteSceneMoment } from './signals';
import { sceneExpression } from './face-link';
import { batteryH, batteryV } from './battery-widget';
import type { Scene } from './registry';

// ---- digital clock ----
/**
 * The date line used to be `toLocaleDateString('en-US', …)` — a hardcoded locale on a screen
 * that exists in fifteen languages, three lines away from a `calendar` widget doing it
 * correctly. Same fallback as there: an engine that does not know the tag gets English
 * rather than an exception.
 */
function localeDate(d: Date, opts: Intl.DateTimeFormatOptions): string {
  try {
    return d.toLocaleDateString(S.lang, opts);
  } catch {
    return d.toLocaleDateString('en', opts);
  }
}

/**
 * The hour, noticed.
 *
 * Both clocks and the calendar were on the list of scenes that never once changed the
 * expression, and for a clock that is a real miss rather than a tidiness point: the whole
 * appeal of a clock on a companion's screen is that the companion is also watching it. So
 * the top of the hour gets a look, and nothing else does — a face on every minute is a tic,
 * and a face on every second is a fault.
 *
 * `gate` keeps it to once per hour even though the condition is true for a whole second, and
 * `sceneExpression` draws from the pool so eleven o'clock is not a repeat of ten.
 */
function markHour(d: Date, now: number): void {
  if (d.getMinutes() !== 0 || d.getSeconds() > 1) return;
  if (!gate('clock-hour', now, 90_000)) return;
  const h = d.getHours();
  const tags = h === 0 ? ['night', 'quiet']
    : h < 6 ? ['night', 'tired']
      : h < 11 ? ['morning', 'up']
        : h === 12 ? ['up', 'social']
          : h < 18 ? ['idle', 'work']
            : h < 22 ? ['calm', 'quiet'] : ['night', 'tired'];
  sceneExpression(tags, { holdMs: 2600 });
}

const clockD: Scene = {
  id: 'clockD',
  kind: 'widget',
  draw({ c, now }) {
    const d = new Date();
    markHour(d, now);
    const blink = d.getMilliseconds() < 500 ? ':' : ' ';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = C(MAIN, 1);
    c.font = `700 88px ${MONO}`;
    c.fillText(
      pad2(d.getHours()) + blink + pad2(d.getMinutes()) + blink + pad2(d.getSeconds()),
      240, 112,
    );
    c.fillStyle = C(MAIN, 0.55);
    fitText(c, localeDate(d, { weekday: 'short', day: '2-digit', month: 'short' })
      .toUpperCase().replace(/,/g, ''), 240, 172, 430, 500, 24);

    // sixty ticks, one lit per second — the minute made visible, which is the one thing a
    // digital clock cannot show and the reason it reads as dead next to the analog one
    const sec = d.getSeconds();
    for (let i = 0; i < 60; i++) {
      const on = i <= sec;
      const maj = i % 5 === 0;
      c.fillStyle = on ? C(i === sec ? ACC : MAIN, i === sec ? 1 : 0.75) : C(MAIN, maj ? 0.28 : 0.13);
      const h = i === sec ? 14 : maj ? 10 : 6;
      c.beginPath();
      c.roundRect(48 + i * 6.4, 224 - h / 2, 3.4, h, 1.6);
      c.fill();
    }
  },
};

// ---- analog clock ----
const clockA: Scene = {
  id: 'clockA',
  kind: 'widget',
  draw({ c, now }) {
    // one Date for the frame: the hands and the hour mark read the same instant, and the
    // draw path does not allocate twice for it
    const d = new Date();
    markHour(d, now);
    const cx = 240;
    const cy = 135;
    const R = 112;
    c.strokeStyle = C(MAIN, 0.3);
    c.lineWidth = 3;
    c.beginPath();
    c.arc(cx, cy, R, 0, 7);
    c.stroke();

    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const maj = i % 3 === 0;
      c.strokeStyle = C(MAIN, maj ? 1 : 0.5);
      c.lineWidth = maj ? 5 : 3;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(cx + Math.sin(a) * (R - 14), cy - Math.cos(a) * (R - 14));
      c.lineTo(cx + Math.sin(a) * (R - (maj ? 30 : 22)), cy - Math.cos(a) * (R - (maj ? 30 : 22)));
      c.stroke();
    }

    const sec = d.getSeconds() + d.getMilliseconds() / 1000;
    const min = d.getMinutes() + sec / 60;
    const hr = (d.getHours() % 12) + min / 60;

    const hand = (a: number, len: number, w: number, col: string) => {
      c.strokeStyle = col;
      c.lineWidth = w;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(cx - Math.sin(a) * len * 0.18, cy + Math.cos(a) * len * 0.18);
      c.lineTo(cx + Math.sin(a) * len, cy - Math.cos(a) * len);
      c.stroke();
    };
    hand((hr * Math.PI) / 6, 56, 11, C(MAIN, 1));
    hand((min * Math.PI) / 30, 82, 7, C(MAIN, 1));
    hand((sec * Math.PI) / 30, 94, 3, C(ACC, 1));

    c.fillStyle = C(ACC, 1);
    c.beginPath();
    c.arc(cx, cy, 6, 0, 7);
    c.fill();
  },
};

// ---- weather ----
/**
 * Real weather, fetched through our own backend (`GET /api/weather`).
 *
 * It used to be "21°, PARTLY CLOUDY, HUMIDITY 64%" — the same four numbers in English on all
 * fifteen languages, on every screen, forever. Meanwhile `weather` was in the catalogue the
 * model is handed, so the bot could quite reasonably talk about a sky it had never seen.
 *
 * The fetch itself now lives in `weather-source.ts`, which is also where the reading enters
 * the behaviour layer. That move is the fix for the duplicate poll: `behaviour/signals.ts`
 * was asking the same route on its own quarter-hour timer because this widget's copy was
 * private to this file.
 *
 * What the widget kept is the honesty: the sky is described by a word from i18n rather than
 * by the provider's English, a reading too old to be "now" is not shown at all, and the age
 * of the one on screen is printed rather than implied.
 */

/** how long the widget has had the sky it is currently showing, so a change can be noticed */
let wxShown: string | null = null;

/** Something in the face about the sky, drawn from the condition's own tags. */
function reactToSky(): void {
  const d = wxCurrent();
  if (!d) return;
  const tr = WEATHER_TRAITS[d.code];
  // severity 0 skies — a clear or partly cloudy day — are not news; reacting to them every
  // time the widget opens is how a companion starts feeling like a slot machine
  if (tr.severity === 0 && Math.random() > 0.35) return;
  sceneExpression(tr.tags, { holdMs: 2600 });
}

function agoText(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 1 ? '' : ` · ${min}M`;
}

const weather: Scene = {
  id: 'weather',
  kind: 'widget',
  enter() {
    wxShown = null;
    wxLoad();
    reactToSky();
  },
  tap() {
    // the one explicit action that is allowed to ask for a location; afterwards a tap is
    // just "try again now"
    if (wxCanLocate()) {
      wxLocate();
      return;
    }
    wxRetry();
  },
  draw({ c, now }) {
    wxLoad();
    const d = wxCurrent();
    c.textAlign = 'center';
    c.textBaseline = 'middle';

    if (!d) {
      wxShown = null;
      // the crossed-out cloud: no reading, said plainly, rather than yesterday's numbers
      drawCloud(c, 240, 84, 1, 0.3);
      c.strokeStyle = C(MAIN, 0.45);
      c.lineWidth = 5;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(196, 122);
      c.lineTo(284, 50);
      c.stroke();
      c.fillStyle = C(MAIN, 0.7);
      fitText(c, wxLoading() ? '· · ·' : wt('noData'), 240, 176, 430, 500, 20);
    } else {
      // the sky changing while the widget is open is the one moment worth a face here
      if (wxShown !== null && wxShown !== d.code) reactToSky();
      wxShown = d.code;

      const day = d.is_day ?? dayByClock();
      wxArt(c, now, d.code, day);

      const imp = wxImperial();
      const temp = Math.round(imp ? d.temp_c * 1.8 + 32 : d.temp_c);
      const wind = imp ? d.wind_ms * 2.23694 : d.wind_ms;
      const windTxt = wind < 10 ? wind.toFixed(1) : String(Math.round(wind));

      c.fillStyle = C(MAIN, 1);
      fitText(c, `${temp}°`, 366, 92, 180, 700, 62);
      c.fillStyle = C(MAIN, 0.7);
      fitText(c, wt(d.code) + agoText(Date.now() - d.observed_at), 240, 172, 430, 500, 19);
      c.fillStyle = C(MAIN, 0.45);
      fitText(
        c,
        `${wt('humidity')} ${d.humidity}% · ${wt('wind')} ${windTxt} ${imp ? wt('unitMph') : wt('unitMs')}`,
        240, 204, 440, 500, 17,
      );

      // the next sun event, computed on the device from the same coordinates. Free, offline,
      // and the one piece of "what happens next" this widget can promise truthfully
      const sun = wxSun();
      if (sun) {
        const mins = Math.round(Math.abs(sun.minutes));
        const golden = Math.abs(sun.minutes) <= 40;
        c.fillStyle = golden ? GOLD : C(MAIN, 0.4);
        const event = soften(wt(sun.event === 'sunrise' ? 'sunrise' : 'sunset'));
        const span = durationText(mins);
        const when = t(sun.minutes >= 0 ? 'wxSpanIn' : 'wxSpanAgo').replace('{span}', span);
        fitText(c, golden ? `${soften(wt('golden'))} · ${event}` : `${event} ${when}`, 240, 232, 430, 500, 15);
      }
    }

    // the guess is a guess, and the only way out of it is offered rather than demanded
    if (wxCanLocate()) {
      c.fillStyle = C(MAIN, 0.35);
      fitText(c, wt('tapLocate'), 240, 256, 420, 500, 13);
    }
  },
};

// ---- calendar ----
/**
 * Which day the week starts on.
 *
 * `Intl.Locale.prototype.getWeekInfo()` would answer this properly and is still missing from
 * Firefox, so it is a table — six languages whose calendars start on Sunday, and Monday for
 * everyone else. Wrong for a handful of regions inside a language (Portuguese in Brazil), and
 * a table that is right fifteen times out of fifteen at the language level is worth more than
 * a feature detection that answers "undefined" on a third of browsers.
 */
const SUNDAY_FIRST = new Set(['en', 'ja', 'ko', 'hi', 'ar', 'zh']);

/** Narrow weekday initials in the interface language, in the interface's own week order. */
function weekdayInitials(): string[] {
  const shift = SUNDAY_FIRST.has(S.lang) ? 0 : 1;
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    // 2024-01-07 was a Sunday; adding the index walks the week in order
    const d = new Date(2024, 0, 7 + ((i + shift) % 7));
    out.push(localeDate(d, { weekday: 'narrow' }).toUpperCase());
  }
  return out;
}

/** Rebuilt only when the language or the month changes — not sixty times a second. */
let calCache: { key: string; initials: string[] } | null = null;

const calendar: Scene = {
  id: 'calendar',
  kind: 'widget',
  /**
   * A calendar has an opinion about which day it is, and it is the only widget in the list
   * that can have one for free. Friday afternoon and Monday morning are not the same fact,
   * and a wall calendar that felt nothing about either would be a strange thing to keep on a
   * companion's screen.
   */
  enter() {
    const d = new Date();
    const dow = d.getDay();
    const tags = dow === 0 || dow === 6 ? ['calm', 'up', 'idle']
      : dow === 5 ? ['up', 'play', 'social']
        : dow === 1 ? ['work', 'tired'] : ['work', 'idle'];
    sceneExpression(tags, { holdMs: 2600 });
  },
  draw({ c }) {
    const d = new Date();
    const y = d.getFullYear();
    const m = d.getMonth();
    const today = d.getDate();

    const key = `${S.lang}|${y}-${m}`;
    if (!calCache || calCache.key !== key) calCache = { key, initials: weekdayInitials() };

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = C(ACC, 0.9);
    fitText(c, localeDate(d, { weekday: 'long' }).toUpperCase(), 240, 24, 300, 700, 18);
    c.fillStyle = C(MAIN, 1);
    fitText(c, localeDate(d, { month: 'long', year: 'numeric' }).toUpperCase(), 240, 50, 380, 700, 22);

    // the month itself, which is what a calendar is for. The widget used to show one huge
    // number and a month name — a date display, not a calendar; you could not see that the
    // weekend was in two days, which is the only question anyone asks a wall calendar
    const first = new Date(y, m, 1).getDay();
    const shift = SUNDAY_FIRST.has(S.lang) ? 0 : 1;
    const lead = (first - shift + 7) % 7;
    const days = new Date(y, m + 1, 0).getDate();

    const cw = 54;
    const x0 = 240 - (cw * 7) / 2;
    font(c, 700, 13);
    for (let i = 0; i < 7; i++) {
      const weekend = (i + shift) % 7 === 0 || (i + shift) % 7 === 6;
      c.fillStyle = C(weekend ? ACC : MAIN, 0.5);
      label(c, calCache.initials[i], x0 + i * cw + cw / 2, 78);
    }

    const rows = Math.ceil((lead + days) / 7);
    const rh = Math.min(30, 168 / rows);
    for (let n = 1; n <= days; n++) {
      const cell = lead + n - 1;
      const cx = x0 + (cell % 7) * cw + cw / 2;
      const cy = 98 + ((cell / 7) | 0) * rh + rh / 2;
      if (n === today) {
        c.fillStyle = C(ACC, 0.9);
        c.beginPath();
        c.roundRect(cx - 22, cy - rh / 2 + 1, 44, rh - 2, 6);
        c.fill();
        c.fillStyle = '#04211c';
      } else {
        const weekend = (cell % 7 + shift) % 7 === 0 || (cell % 7 + shift) % 7 === 6;
        c.fillStyle = C(MAIN, weekend ? 0.5 : 0.85);
      }
      // legible on a phone, but never taller than the row it sits in
      c.font = `${n === today ? 700 : 500} ${Math.min(rh * 0.8, px(Math.min(18, rh * 0.62))) | 0}px ${MONO}`;
      label(c, String(n), cx, cy);
    }
  },
};

// ---- music: live equaliser off the microphone, demo animation until granted ----
const BARS = 18;
const MUS = {
  bars: new Float32Array(BARS).fill(0.2),
  targ: new Float32Array(BARS).fill(0.2),
  /** peak-hold caps, the one thing that makes a bar graph read as an instrument */
  peak: new Float32Array(BARS),
  last: 0,
  /** separate clock from `last`: one paces the demo, one rate-limits the raised eyebrow */
  loudAt: 0,
};
const MIC: {
  an: AnalyserNode | null;
  data: Uint8Array<ArrayBuffer> | null;
  stream: MediaStream | null;
  actx: AudioContext | null;
  pending: boolean;
  denied: boolean;
} = { an: null, data: null, stream: null, actx: null, pending: false, denied: false };

/** false the moment the scene is left, so a permission grant that lands late is dropped */
let micWanted = false;

function micInit(): void {
  micWanted = true;
  if (MIC.pending || MIC.an || MIC.denied) return;
  // mediaDevices is undefined entirely on a non-secure origin — that's a denial, not a pending state
  if (!navigator.mediaDevices) {
    MIC.denied = true;
    return;
  }
  MIC.pending = true;
  openMedia('mic', { audio: true })
    .then((st) => {
      MIC.pending = false;
      if (!micWanted) {
        release(st);
        return;
      }
      const c = new AudioContext();
      const an = c.createAnalyser();
      an.fftSize = 64;
      c.createMediaStreamSource(st).connect(an);
      MIC.stream = st;
      MIC.actx = c;
      MIC.an = an;
      MIC.data = new Uint8Array(an.frequencyBinCount);
    })
    .catch((e) => {
      MIC.pending = false;
      // a switched-off microphone is not a refusal: switching it on later should just work
      if (!(e instanceof SenseBlocked)) MIC.denied = true;
    });
}

/** the recording indicator must go out with the scene — nothing else releases the mic */
function micStop(): void {
  micWanted = false;
  release(MIC.stream);
  MIC.an?.disconnect();
  void MIC.actx?.close().catch(() => {
    /* already closed */
  });
  MIC.stream = null;
  MIC.actx = null;
  MIC.an = null;
  MIC.data = null;
}

/**
 * The mic is only worth holding while someone can see the bars move.
 *
 * `micStop` used to fire on scene change alone, so leaving the equaliser on screen and
 * switching tabs held the stream for as long as the tab stayed hidden: the OS recording
 * indicator lit, the mic powered, the context running — while the render loop was suspended
 * and `getByteFrequencyData` was never called. All of the cost, none of the output, and the
 * one symptom a user notices immediately because their own OS tells them about it.
 *
 * Re-calling `getUserMedia` after a grant does not prompt again, so resuming is silent.
 */
let micHidden = false;
onRevoke('mic', () => {
  if (MIC.stream || MIC.pending) micStop();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (!MIC.stream && !MIC.pending) return;
    micHidden = true;
    micStop();
  } else if (micHidden) {
    micHidden = false;
    micInit();
  }
});

const music: Scene = {
  id: 'music',
  kind: 'widget',
  enter: micInit,
  exit() {
    micHidden = false;
    micStop();
    clearSceneAudio();
    MUS.peak.fill(0);
  },
  draw({ c, now, dt }) {
    const x0 = 70;
    const bw = 340 / BARS;
    const live = Boolean(MIC.an && MIC.data);

    if (MIC.an && MIC.data) {
      MIC.an.getByteFrequencyData(MIC.data);
      const d = MIC.data;
      for (let i = 0; i < BARS; i++) MUS.bars[i] = d[Math.floor((i * d.length) / BARS)] / 255;
    } else {
      if (now - MUS.last > 170) {
        MUS.last = now;
        for (let i = 0; i < BARS; i++) MUS.targ[i] = Math.random() ** 1.6;
      }
      const k = ease(dt, 10);
      for (let i = 0; i < BARS; i++) MUS.bars[i] += (MUS.targ[i] - MUS.bars[i]) * k;
    }

    // the loudness the room is at, published for the behaviour layer. Only when the mic is
    // actually open: a rule that made the face dance to the demo animation would be dancing
    // to a random number generator
    let loud = 0;
    for (let i = 0; i < BARS; i++) loud = Math.max(loud, MUS.bars[i]);
    if (live) publishSceneAudio(loud, dt);

    const fall = 0.55 * dt;
    for (let i = 0; i < BARS; i++) {
      const b = MUS.bars[i];
      MUS.peak[i] = Math.max(b, MUS.peak[i] - fall);
      const h = 12 + b * 140;
      c.fillStyle = C(MAIN, 0.35 + b * 0.65);
      c.beginPath();
      c.roundRect(x0 + i * bw, 218 - h, bw * 0.62, h, 3);
      c.fill();
      // the cap, held and sinking: the difference between "a bar" and "a level meter"
      const ph = 12 + MUS.peak[i] * 140;
      c.fillStyle = C(ACC, 0.55 + MUS.peak[i] * 0.45);
      c.beginPath();
      c.roundRect(x0 + i * bw, 218 - ph - 4, bw * 0.62, 3, 1.5);
      c.fill();
    }

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = C(MAIN, 0.7);
    fitText(c, t(live ? 'scMuLive' : MIC.denied ? 'scMuDenied' : 'scMuEq'), 240, 42, 440, 600, 18);
    if (!live && !MIC.denied) {
      c.fillStyle = C(MAIN, 0.55);
      fitText(c, t('scMuAllow'), 240, 246, 440, 500, 13);
    } else if (live) {
      // a room that just got loud is worth one raised eyebrow, at most once every few seconds
      if (loud > 0.82 && now - MUS.loudAt > 4000) {
        MUS.loudAt = now;
        noteSceneMoment('jackpot');
        sceneExpression(['music', 'up'], { holdMs: 1800 });
      }
      c.fillStyle = C(MAIN, 0.5);
      fitText(c, t('scMuPeak', { n: (loud * 100) | 0 }), 240, 246, 440, 500, 13);
    }
  },
};

export const WIDGETS = [clockD, clockA, weather, calendar, batteryH, batteryV, music];
