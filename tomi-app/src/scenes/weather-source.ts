import { S } from '@/settings/store';
import { api, ApiError } from '@/ai/backend';
import type { WeatherCode } from '@/i18n/weather';
import { publishWeather } from '@/behaviour/signals';
import { publishSky } from './signals';

/**
 * The sky, fetched once for the whole app.
 *
 * This used to live inside `scenes/widgets.ts` as private state, which had two
 * consequences. The behaviour layer could not read it, so `behaviour/signals.ts` polled the
 * same route on a second timer of its own — two requests for one fact, and two copies free
 * to disagree. And the new `sky` widget would have been a third poll. So the fetch is a
 * module: one owner, one cache, and `publishSky`/`publishWeather` at the end of the happy
 * path so the face knows what the widget knows.
 *
 * Three rules held over from the widget and still load-bearing: the browser never talks to a
 * weather service directly (that is about the IP address, not about CORS); the sky is
 * described by a word from i18n rather than by the provider's English; and a reading too old
 * to be "now" is not shown at all, because yesterday evening's numbers left on screen are a
 * small lie the widget would be telling on purpose.
 */

interface WxData {
  temp_c: number;
  code: WeatherCode;
  humidity: number;
  wind_ms: number;
  is_day: boolean | null;
  lat: number;
  lon: number;
  observed_at: number;
}

/** matches the server's cache window — asking more often only ever returns the same row */
const WX_REFRESH_MS = 10 * 60_000;
/**
 * Older than this and the reading is not shown at all.
 *
 * Two hours rather than one: MET Norway publishes on the hour, so a perfectly good answer
 * from the fallback can already be fifty minutes old when it arrives. What this rules out is
 * the thing worth ruling out — a widget that keeps yesterday evening on screen because the
 * network went away overnight.
 */
const WX_MAX_AGE_MS = 2 * 60 * 60_000;

const WX: {
  data: WxData | null;
  loading: boolean;
  /** failure backoff: a backend that is down must not be asked sixty times a second */
  nextTryAt: number;
  backoff: number;
  geo: 'idle' | 'asking' | 'denied' | 'unsupported';
} = { data: null, loading: false, nextTryAt: 0, backoff: 0, geo: 'idle' };

/** ~11 km, the same grid the server rounds to — applied here so the precise fix never leaves the device */
const wxRound = (n: number): number => Math.round(n * 10) / 10;

const PLACE_KEY = 'tomi.weather.place';
/** `undefined` = not read yet; `null` = no override, use the time zone */
let wxPlace: { lat: number; lon: number } | null | undefined;

function wxStoredPlace(): { lat: number; lon: number } | null {
  if (wxPlace !== undefined) return wxPlace;
  wxPlace = null;
  try {
    const raw = localStorage.getItem(PLACE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as { lat?: unknown; lon?: unknown };
      if (typeof p.lat === 'number' && typeof p.lon === 'number') wxPlace = { lat: p.lat, lon: p.lon };
    }
  } catch {
    /* private mode, or someone edited the value by hand */
  }
  return wxPlace;
}

/**
 * Where to ask about, without ever asking the person.
 *
 * The browser's time zone names a city, and the server turns that name into coordinates. It
 * is a guess — a zone can be the size of India — but it is a guess that costs no permission
 * prompt in the first minute of owning an AI pet, which is when a request for your location
 * reads worst.
 */
function wxQuery(): string {
  const p = wxStoredPlace();
  if (p) return `lat=${p.lat}&lon=${p.lon}`;
  let tz = 'UTC';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    /* ancient engine — the server answers 404 and the widget offers the tap */
  }
  return `tz=${encodeURIComponent(tz)}`;
}

/** Hand the fresh reading to the behaviour layer. The only place that does. */
function announce(d: WxData): void {
  const day = d.is_day ?? dayByClock();
  const sun = sunAhead(d.lat, d.lon);
  publishSky({
    code: d.code,
    isDay: day,
    tempC: d.temp_c,
    sunMinutes: sun?.minutes ?? null,
    sunEvent: sun?.event ?? null,
  });
  // the field set behaviour/signals.ts already had. Calling it also parks that module's own
  // poll for a quarter of an hour, which is what makes this the single fetch it claims to be
  publishWeather(d.code, day, d.temp_c, d.wind_ms);
}

/** a tap sets `force`: the same request, now, without waiting out the refresh window */
export function wxLoad(force = false): void {
  const now = Date.now();
  if (WX.loading || (!force && now < WX.nextTryAt)) return;
  if (!force && WX.data && now - WX.data.observed_at < WX_REFRESH_MS) return;
  // no backend configured means no route to a provider; say nothing rather than retry forever
  if (!S.useBackend) {
    WX.nextTryAt = now + WX_REFRESH_MS;
    return;
  }

  WX.loading = true;
  void api<WxData>(`/api/weather?${wxQuery()}`)
    .then((j) => {
      WX.data = j;
      WX.backoff = 0;
      WX.nextTryAt = 0;
      announce(j);
    })
    .catch((e: unknown) => {
      // a failed refresh does not erase a reading that is still inside WX_MAX_AGE_MS —
      // "the last hour" is true, and dropping it would be its own small lie
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 400 || status === 404) {
        // the server does not recognise this place and never will: retrying is pure noise
        // against a free service. Only a tap — which offers real coordinates — changes it.
        WX.nextTryAt = Number.MAX_SAFE_INTEGER;
        return;
      }
      WX.backoff = Math.min(WX.backoff ? WX.backoff * 2 : 60_000, 15 * 60_000);
      WX.nextTryAt = Date.now() + WX.backoff;
    })
    .finally(() => {
      WX.loading = false;
    });
}

/**
 * Ask once at boot, and keep asking while the tab is visible.
 *
 * Called from `scenes/index.ts`, so the app has exactly one weather timer. Two reasons it is
 * a timer here rather than only a fetch-on-open in the widget:
 *
 * The first is the duplicate poll. `behaviour/signals.ts` runs its own quarter-hour poll and
 * parks it for fifteen minutes each time `publishWeather` is called — but its `wxNext` starts
 * at zero, so on a cold start it fires on the first frame, before any widget has been opened.
 * Priming here is what closes that window: the shared fetch goes out at boot, the reading
 * lands, and the other timer never gets a turn. (With this in place that poll can be deleted
 * outright — see the handoff.)
 *
 * The second is that the *face* wants the sky whether or not anybody looks at a widget. The
 * rules react to rain; the `window` scene should already know what is outside the moment it
 * opens. One unauthenticated GET every fifteen minutes against a server-cached route, only
 * while the tab is visible, and never a model call.
 */
let primed = false;
export function wxPrime(): void {
  if (primed) return;
  primed = true;
  /**
   * Not under the catalogue generator.
   *
   * `scripts/gen-catalogs.mjs` imports this whole graph through Vite's SSR runner to read the
   * scene registry out of it, against a handful of DOM stubs. A background poll there would
   * fetch nothing useful and — because the script has no explicit exit — a live
   * `setInterval` would hold the process open forever, turning a CI job three directories
   * away into a hang. `import.meta.env.SSR` is the first-class way to ask, rather than
   * sniffing which properties the stubs happen to have.
   */
  if (import.meta.env.SSR) return;
  const beat = (): void => {
    if (!document.hidden) wxLoad();
  };
  beat();
  setInterval(beat, WX_REFRESH_MS);
  // a tab that was hidden across a whole refresh window comes back with a stale reading
  document.addEventListener('visibilitychange', beat);
}

/** The reading, or null when there is nothing current enough to show as "now". */
export function wxCurrent(): WxData | null {
  const d = WX.data;
  if (!d) return null;
  return Math.max(0, Date.now() - d.observed_at) < WX_MAX_AGE_MS ? d : null;
}

export const wxLoading = (): boolean => WX.loading;

export const wxCanLocate = (): boolean =>
  !wxStoredPlace() && WX.geo !== 'denied' && WX.geo !== 'unsupported' && Boolean(navigator.geolocation);

/**
 * The precise position, and only ever from a tap.
 *
 * The coordinates are rounded to the same ~11 km grid before they are stored or sent, so
 * even the person who asked for accuracy does not hand over their street.
 */
export function wxLocate(): void {
  if (WX.geo === 'asking') return;
  if (!navigator.geolocation) {
    WX.geo = 'unsupported';
    return;
  }
  WX.geo = 'asking';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      WX.geo = 'idle';
      wxPlace = { lat: wxRound(pos.coords.latitude), lon: wxRound(pos.coords.longitude) };
      try {
        localStorage.setItem(PLACE_KEY, JSON.stringify(wxPlace));
      } catch {
        /* not being able to remember it is not a reason to not use it now */
      }
      WX.data = null;
      WX.backoff = 0;
      WX.nextTryAt = 0;
      wxLoad(true);
    },
    () => {
      WX.geo = 'denied';
    },
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 30 * 60_000 },
  );
}

/**
 * Follow the person around, quietly: re-read the position and refresh the sky. The caller
 * runs this only when geolocation is already granted, so it never prompts. Unlike `wxLocate`
 * the current reading stays up until the new one lands, and an unchanged grid cell is only
 * a refresh.
 */
export function wxRelocate(): void {
  if (WX.geo === 'asking' || !navigator.geolocation) return;
  WX.geo = 'asking';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      WX.geo = 'idle';
      const p = { lat: wxRound(pos.coords.latitude), lon: wxRound(pos.coords.longitude) };
      const prev = wxStoredPlace();
      if (!prev || prev.lat !== p.lat || prev.lon !== p.lon) {
        wxPlace = p;
        try {
          localStorage.setItem(PLACE_KEY, JSON.stringify(p));
        } catch {
          /* not being able to remember it is not a reason to not use it now */
        }
        WX.nextTryAt = 0;
        WX.backoff = 0;
        wxLoad(true);
      } else wxLoad();
    },
    () => {
      WX.geo = 'idle';
    },
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 15 * 60_000 },
  );
}

/** Clears the backoff and asks again now — what a tap means once the place is known. */
export function wxRetry(): void {
  WX.backoff = 0;
  WX.nextTryAt = 0;
  wxLoad(true);
}

/**
 * Fahrenheit for en-US and metric for everyone else.
 *
 * The interface language decides, because that is the one unit choice the person actually
 * made — someone who set the interface to Russian wants °C wherever they are standing. But
 * 'en' alone cannot tell Boston from Bristol, and Britain, Ireland, India and Australia are
 * all metric, so the browser's own region breaks that tie and nothing else does.
 */
const FAHRENHEIT = new Set(['US', 'AS', 'BS', 'BZ', 'FM', 'GU', 'KY', 'MH', 'MP', 'PR', 'PW', 'VI']);
export function wxImperial(): boolean {
  if (S.lang !== 'en') return false;
  try {
    const region = new Intl.Locale(navigator.language || 'en-US').maximize().region;
    return region ? FAHRENHEIT.has(region) : false;
  } catch {
    return false;
  }
}

/** The fallback when the provider does not say: seven to eight in the evening is daytime. */
export function dayByClock(d = new Date()): boolean {
  const h = d.getHours();
  return h >= 7 && h < 20;
}

// ---- the sun ----------------------------------------------------------------------------

/**
 * Sunrise and sunset, computed on the device.
 *
 * Free, offline and exact enough: the standard low-precision solar position, good to about a
 * minute, which is far inside the error of guessing the place from a time zone anyway. It
 * needs a latitude, and a latitude cannot be guessed from a time-zone offset the way a
 * longitude can — so without a fix from the server or from a tap there is simply no answer,
 * and every caller here handles null rather than inventing a dawn.
 */
const RAD = Math.PI / 180;
const J1970 = 2440588;
const J2000 = 2451545;
const DAY_MS = 86400000;
/** Earth's axial tilt */
const OBLIQ = 23.4397 * RAD;
/** the standard refraction-and-radius correction: the disc's top touches the horizon */
const H0 = -0.833 * RAD;

const toJulian = (ms: number): number => ms / DAY_MS - 0.5 + J1970;
const fromJulian = (j: number): number => (j + 0.5 - J1970) * DAY_MS;

interface SunDay {
  rise: number;
  set: number;
}

/** Cached per day and per place: the maths is cheap but not free, and it answers once a day. */
let sunCache: { key: string; val: SunDay | null } | null = null;

function sunTimes(lat: number, lon: number, when = new Date()): SunDay | null {
  const key = `${when.getFullYear()}-${when.getMonth()}-${when.getDate()}|${lat}|${lon}`;
  if (sunCache && sunCache.key === key) return sunCache.val;

  const lw = -lon * RAD;
  const phi = lat * RAD;
  const d = toJulian(when.getTime()) - J2000;

  // the day's solar noon, iterated once from an approximation — the textbook two-step
  const n = Math.round(d - 0.0009 - lw / (2 * Math.PI));
  const ds = 0.0009 + lw / (2 * Math.PI) + n;
  const M = RAD * (357.5291 + 0.98560028 * ds);
  const eqCentre = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + eqCentre + RAD * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(OBLIQ) * Math.sin(L));
  const noon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);

  const cosW = (Math.sin(H0) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  // |cosW| > 1 is polar day or polar night: there is no sunrise today, and saying so is the
  // correct answer rather than an edge case
  let val: SunDay | null = null;
  if (cosW >= -1 && cosW <= 1) {
    const w = Math.acos(cosW);
    const setJ = J2000 + (0.0009 + (w + lw) / (2 * Math.PI) + n)
      + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
    val = { rise: fromJulian(noon - (setJ - noon)), set: fromJulian(setJ) };
  }
  sunCache = { key, val };
  return val;
}

interface SunAhead {
  event: 'sunrise' | 'sunset';
  /** minutes until it; negative for the few minutes after it has just happened */
  minutes: number;
  rise: number;
  set: number;
}

/**
 * The next sun event, or the one just gone.
 *
 * Signed minutes rather than "in N minutes": the forty minutes *after* sunset are as much
 * golden hour as the forty before, and a rule that only knew about the future would light
 * the face at dusk and drop it the instant the sun went down.
 */
function sunAhead(lat: number, lon: number, at = Date.now()): SunAhead | null {
  const t = sunTimes(lat, lon, new Date(at));
  if (!t) return null;
  const dRise = (t.rise - at) / 60_000;
  const dSet = (t.set - at) / 60_000;
  // whichever is closest in absolute time, so a just-passed event still reads as the event
  const event = Math.abs(dRise) <= Math.abs(dSet) ? 'sunrise' : 'sunset';
  return { event, minutes: event === 'sunrise' ? dRise : dSet, rise: t.rise, set: t.set };
}

/** Sun times for the place the weather came from, when there is one. */
export function wxSun(): SunAhead | null {
  const d = wxCurrent();
  return d ? sunAhead(d.lat, d.lon) : null;
}

/**
 * 0 at midnight, 0.5 at noon — but stretched so that sunrise lands at 0.25 and sunset at
 * 0.75 whatever the season. What the day-arc widget draws along.
 */
export function dayFraction(at = Date.now()): number | null {
  const d = wxCurrent();
  if (!d) return null;
  const t = sunTimes(d.lat, d.lon, new Date(at));
  if (!t) return null;
  if (at < t.rise) {
    const prevSet = t.set - DAY_MS; // yesterday's, near enough at this resolution
    return 0.75 + (0.5 * (at - prevSet)) / (t.rise - prevSet);
  }
  if (at > t.set) {
    const nextRise = t.rise + DAY_MS;
    return 0.75 + (0.25 * (at - t.set)) / (nextRise - t.set);
  }
  return 0.25 + (0.5 * (at - t.rise)) / (t.set - t.rise);
}
