import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { log } from '../log.js';
import { ipRateLimit } from '../ratelimit.js';

/**
 * Weather for the widget, fetched by this process rather than by the browser.
 *
 * Not because of CORS — Open-Meteo allows any origin — but because a request made from the
 * page hands the weather service the IP address of every person who ever opens the widget,
 * on a screen they did not ask a question on. Routed through here, the provider sees this
 * server and a coordinate already rounded to ~11 km.
 *
 * Deliberately outside `authenticate`: the widget works before anyone signs up, exactly like
 * the clock, and gating it would turn "look at the weather" into "create an account". What
 * replaces the account as protection is the pair below — a coarse cache key that collapses a
 * city into one upstream call, and a per-address limit tighter than the blanket one.
 */
export const weatherRouter = Router();

export type WeatherCode =
  | 'clear' | 'mainly_clear' | 'partly_cloudy' | 'overcast' | 'fog'
  | 'drizzle' | 'rain' | 'showers' | 'sleet' | 'snow' | 'thunder';

export interface Weather {
  /** always Celsius. Units are a display decision and belong to the client — see below. */
  temp_c: number;
  code: WeatherCode;
  /** percent */
  humidity: number;
  /** metres per second */
  wind_ms: number;
  /** null when the provider does not say; the client then falls back to its own clock */
  is_day: boolean | null;
  lat: number;
  lon: number;
  source: 'open-meteo' | 'met.no';
  /** epoch ms of the observation, not of our fetch */
  observed_at: number;
}

/**
 * The server answers in SI and never in Fahrenheit.
 *
 * Units are presentation: converting here would double every cache key for a multiplication
 * the client can do, and would make the cached body depend on who asked for it first.
 */

/** ~11 km — the resolution of the forecast models themselves, and coarse enough to be a town rather than an address */
const GRID = 10;
const round1 = (n: number): number => {
  const r = Math.round(n * GRID) / GRID;
  // -0 and 0 are different Map keys and the same place
  return r === 0 ? 0 : r;
};

// Weather changes on the scale of tens of minutes and both providers publish on that
// cadence, so a shorter TTL buys nothing but load on a free service.
const OK_TTL_MS = 10 * 60_000;
// A provider that just failed will most likely fail again in a second. One minute of
// remembering that is the difference between one failed call and a thousand.
const ERR_TTL_MS = 60_000;
/** a bounded map: the key comes from the request, so an unbounded one is a slow leak */
const MAX_ENTRIES = 500;
/** a widget must not hang on a slow upstream; both providers together stay under a wait a person will sit through */
const UPSTREAM_TIMEOUT_MS = 5_000;

interface Entry {
  at: number;
  ok?: Weather;
}
const cache = new Map<string, Entry>();
/** one upstream call per key even when twenty people in the same city look at once */
const inflight = new Map<string, Promise<Weather>>();

const fresh = (e: Entry, now: number): boolean =>
  now - e.at < (e.ok ? OK_TTL_MS : ERR_TTL_MS);

/** Called from the hourly housekeeping pass in server.ts. */
export function purgeWeatherCache(): void {
  const now = Date.now();
  for (const [k, e] of cache) if (!fresh(e, now)) cache.delete(k);
}

function remember(key: string, ok?: Weather): void {
  if (cache.size >= MAX_ENTRIES) {
    // insertion order is close enough to age here: entries are rewritten on refresh
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, { at: Date.now(), ok });
}

// ---------------------------------------------------------------------------
// providers
// ---------------------------------------------------------------------------

/**
 * WMO 4677 code → one of the eleven states the widget has a word for in fifteen languages.
 *
 * The buckets are coarse on purpose: "slight, moderate and heavy rain" are three codes and
 * one picture on a 480x270 screen, and every extra bucket is fifteen more strings to keep
 * honest.
 */
function fromWmo(code: number): WeatherCode {
  if (code === 0) return 'clear';
  if (code === 1) return 'mainly_clear';
  if (code === 2) return 'partly_cloudy';
  if (code === 3) return 'overcast';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 55) return 'drizzle';
  // freezing drizzle and freezing rain: the one distinction worth keeping, because it is
  // the one that changes what a person does before going outside
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'sleet';
  if (code >= 61 && code <= 65) return 'rain';
  if (code >= 71 && code <= 77) return 'snow';
  if (code >= 80 && code <= 82) return 'showers';
  if (code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'thunder';
  return 'overcast';
}

/** met.no symbol names ("partlycloudy_day", "heavyrainshowers_night") into the same eleven */
function fromSymbol(symbol: string): WeatherCode {
  const s = symbol.replace(/_(day|night|polartwilight)$/, '');
  if (s.includes('thunder')) return 'thunder';
  if (s.includes('sleet')) return 'sleet';
  if (s.includes('snow')) return 'snow';
  if (s.includes('showers')) return 'showers';
  if (s.includes('drizzle')) return 'drizzle';
  if (s.includes('rain')) return 'rain';
  if (s === 'fog') return 'fog';
  if (s === 'clearsky') return 'clear';
  if (s === 'fair') return 'mainly_clear';
  if (s === 'partlycloudy') return 'partly_cloudy';
  return 'overcast';
}

const OpenMeteoRes = z.object({
  current: z.object({
    time: z.number(),
    temperature_2m: z.number(),
    relative_humidity_2m: z.number(),
    wind_speed_10m: z.number(),
    weather_code: z.number().int(),
    is_day: z.number().int(),
  }),
});

/**
 * Primary: Open-Meteo. No key, no registration, no account to lose — the only provider that
 * can be wired up and then forgotten about.
 *
 * `wind_speed_unit=ms` is load-bearing: the default is km/h, and a widget silently reporting
 * "3" when the truth is 3 km/h is worse than one reporting nothing.
 */
async function fromOpenMeteo(lat: number, lon: number): Promise<Weather> {
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day' +
    '&wind_speed_unit=ms&timeformat=unixtime';

  const r = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`open-meteo http ${r.status}`);
  const j = OpenMeteoRes.parse(await r.json());
  const c = j.current;

  return {
    temp_c: c.temperature_2m,
    code: fromWmo(c.weather_code),
    humidity: Math.round(c.relative_humidity_2m),
    wind_ms: c.wind_speed_10m,
    is_day: c.is_day === 1,
    lat,
    lon,
    source: 'open-meteo',
    observed_at: c.time * 1000,
  };
}

const MetNoRes = z.object({
  properties: z.object({
    timeseries: z
      .array(
        z.object({
          time: z.string(),
          data: z.object({
            instant: z.object({
              details: z.object({
                air_temperature: z.number(),
                relative_humidity: z.number(),
                wind_speed: z.number(),
              }),
            }),
            next_1_hours: z.object({ summary: z.object({ symbol_code: z.string() }) }).optional(),
            next_6_hours: z.object({ summary: z.object({ symbol_code: z.string() }) }).optional(),
          }),
        }),
      )
      .min(1),
  }),
});

/**
 * Fallback: MET Norway's Locationforecast. Also keyless and also registration-free, which is
 * the whole reason it was picked over OpenWeatherMap — a fallback that needs a key is a
 * fallback that is missing on the day it is needed, because nobody notices an unset variable
 * until the primary is already down.
 *
 * Its terms are the price: a User-Agent that identifies the caller (a missing or generic one
 * is answered with 403), coordinates truncated to four decimals — ours carry one — and CC BY
 * 4.0 attribution wherever the data is shown.
 */
async function fromMetNo(lat: number, lon: number): Promise<Weather> {
  const r = await fetch(
    `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`,
    {
      headers: {
        // identifies the deployment, as their terms require
        'user-agent': `Tomi/2.0 (${config.publicAppUrl})`,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    },
  );
  if (!r.ok) throw new Error(`met.no http ${r.status}`);
  const j = MetNoRes.parse(await r.json());

  const first = j.properties.timeseries[0]!;
  const d = first.data.instant.details;
  const symbol = first.data.next_1_hours?.summary.symbol_code ?? first.data.next_6_hours?.summary.symbol_code;
  const observed = Date.parse(first.time);

  return {
    temp_c: d.air_temperature,
    code: symbol ? fromSymbol(symbol) : 'overcast',
    humidity: Math.round(d.relative_humidity),
    wind_ms: d.wind_speed,
    // only the day/night symbols carry it, and the cloudy ones do not; saying "unknown"
    // lets the client use its own clock instead of guessing wrong
    is_day: symbol?.endsWith('_day') ? true : symbol?.endsWith('_night') ? false : null,
    lat,
    lon,
    source: 'met.no',
    observed_at: Number.isFinite(observed) ? observed : Date.now(),
  };
}

async function load(lat: number, lon: number): Promise<Weather> {
  try {
    return await fromOpenMeteo(lat, lon);
  } catch (e) {
    // the provider's own words stay in the log and never reach the client
    log.warn('weather primary failed', { err: (e as Error).message });
  }
  return fromMetNo(lat, lon);
}

// ---------------------------------------------------------------------------
// where the person is
// ---------------------------------------------------------------------------

/**
 * IANA time zone → the coordinates of the city the zone is named after.
 *
 * This is what makes it possible to show weather without ever asking for permission to know
 * where someone is: the browser already knows its zone, the zone names a city, and a city is
 * as much as a widget needs. It is a guess — a zone can span a country — so the widget says
 * so and offers a tap to do better.
 *
 * The table lives here rather than in the client for two reasons: it stays out of the
 * bundle, and the request then carries a zone name instead of a coordinate.
 */
const ZONE_COORDS: Record<string, readonly [number, number]> = {
  'africa/abidjan': [5.3, -4.0],
  'africa/accra': [5.6, -0.2],
  'africa/addis_ababa': [9.0, 38.7],
  'africa/algiers': [36.8, 3.1],
  'africa/cairo': [30.0, 31.2],
  'africa/casablanca': [33.6, -7.6],
  'africa/dar_es_salaam': [-6.8, 39.3],
  'africa/dakar': [14.7, -17.5],
  'africa/harare': [-17.8, 31.0],
  'africa/johannesburg': [-26.2, 28.0],
  'africa/kampala': [0.3, 32.6],
  'africa/khartoum': [15.6, 32.5],
  'africa/kinshasa': [-4.3, 15.3],
  'africa/lagos': [6.5, 3.4],
  'africa/luanda': [-8.8, 13.2],
  'africa/maputo': [-25.9, 32.6],
  'africa/nairobi': [-1.3, 36.8],
  'africa/tripoli': [32.9, 13.2],
  'africa/tunis': [36.8, 10.2],
  'africa/windhoek': [-22.6, 17.1],

  'america/anchorage': [61.2, -149.9],
  'america/argentina/buenos_aires': [-34.6, -58.4],
  'america/barbados': [13.1, -59.6],
  'america/bogota': [4.7, -74.1],
  'america/boise': [43.6, -116.2],
  'america/buenos_aires': [-34.6, -58.4],
  'america/caracas': [10.5, -66.9],
  'america/chicago': [41.9, -87.6],
  'america/costa_rica': [9.9, -84.1],
  'america/denver': [39.7, -105.0],
  'america/detroit': [42.3, -83.0],
  'america/edmonton': [53.5, -113.5],
  'america/el_salvador': [13.7, -89.2],
  'america/fortaleza': [-3.7, -38.5],
  'america/guatemala': [14.6, -90.5],
  'america/guayaquil': [-2.2, -79.9],
  'america/halifax': [44.6, -63.6],
  'america/havana': [23.1, -82.4],
  'america/indiana/indianapolis': [39.8, -86.2],
  'america/jamaica': [18.0, -76.8],
  'america/la_paz': [-16.5, -68.1],
  'america/lima': [-12.0, -77.0],
  'america/los_angeles': [34.1, -118.2],
  'america/managua': [12.1, -86.3],
  'america/manaus': [-3.1, -60.0],
  'america/mexico_city': [19.4, -99.1],
  'america/monterrey': [25.7, -100.3],
  'america/montevideo': [-34.9, -56.2],
  'america/nassau': [25.1, -77.3],
  'america/new_york': [40.7, -74.0],
  'america/panama': [9.0, -79.5],
  'america/phoenix': [33.4, -112.1],
  'america/port-au-prince': [18.5, -72.3],
  'america/puerto_rico': [18.5, -66.1],
  'america/recife': [-8.1, -34.9],
  'america/regina': [50.5, -104.6],
  'america/santiago': [-33.4, -70.6],
  'america/santo_domingo': [18.5, -69.9],
  'america/sao_paulo': [-23.5, -46.6],
  'america/st_johns': [47.6, -52.7],
  'america/tegucigalpa': [14.1, -87.2],
  'america/tijuana': [32.5, -117.0],
  'america/toronto': [43.7, -79.4],
  'america/vancouver': [49.3, -123.1],
  'america/winnipeg': [49.9, -97.1],

  'asia/almaty': [43.2, 76.9],
  'asia/amman': [31.9, 35.9],
  'asia/ashgabat': [37.9, 58.4],
  'asia/baghdad': [33.3, 44.4],
  'asia/baku': [40.4, 49.9],
  'asia/bangkok': [13.8, 100.5],
  'asia/beirut': [33.9, 35.5],
  'asia/bishkek': [42.9, 74.6],
  'asia/calcutta': [22.6, 88.4],
  'asia/colombo': [6.9, 79.9],
  'asia/damascus': [33.5, 36.3],
  'asia/dhaka': [23.8, 90.4],
  'asia/dubai': [25.2, 55.3],
  'asia/dushanbe': [38.6, 68.8],
  'asia/ho_chi_minh': [10.8, 106.7],
  'asia/hong_kong': [22.3, 114.2],
  'asia/irkutsk': [52.3, 104.3],
  'asia/jakarta': [-6.2, 106.8],
  'asia/jayapura': [-2.5, 140.7],
  'asia/jerusalem': [31.8, 35.2],
  'asia/kabul': [34.5, 69.2],
  'asia/karachi': [24.9, 67.0],
  'asia/kathmandu': [27.7, 85.3],
  'asia/katmandu': [27.7, 85.3],
  'asia/kolkata': [22.6, 88.4],
  'asia/krasnoyarsk': [56.0, 92.9],
  'asia/kuala_lumpur': [3.1, 101.7],
  'asia/kuwait': [29.4, 48.0],
  'asia/macau': [22.2, 113.5],
  'asia/makassar': [-5.1, 119.4],
  'asia/manila': [14.6, 121.0],
  'asia/nicosia': [35.2, 33.4],
  'asia/novosibirsk': [55.0, 82.9],
  'asia/omsk': [55.0, 73.4],
  'asia/qatar': [25.3, 51.5],
  'asia/rangoon': [16.8, 96.2],
  'asia/riyadh': [24.7, 46.7],
  'asia/saigon': [10.8, 106.7],
  'asia/seoul': [37.6, 127.0],
  'asia/shanghai': [31.2, 121.5],
  'asia/singapore': [1.3, 103.8],
  'asia/taipei': [25.0, 121.6],
  'asia/tashkent': [41.3, 69.2],
  'asia/tbilisi': [41.7, 44.8],
  'asia/tehran': [35.7, 51.4],
  'asia/tokyo': [35.7, 139.7],
  'asia/ulaanbaatar': [47.9, 106.9],
  'asia/vladivostok': [43.1, 131.9],
  'asia/yangon': [16.8, 96.2],
  'asia/yekaterinburg': [56.8, 60.6],
  'asia/yerevan': [40.2, 44.5],

  'atlantic/canary': [28.1, -15.4],
  'atlantic/reykjavik': [64.1, -21.9],

  'australia/adelaide': [-34.9, 138.6],
  'australia/brisbane': [-27.5, 153.0],
  'australia/darwin': [-12.5, 130.8],
  'australia/hobart': [-42.9, 147.3],
  'australia/melbourne': [-37.8, 145.0],
  'australia/perth': [-31.9, 115.9],
  'australia/sydney': [-33.9, 151.2],

  'europe/amsterdam': [52.4, 4.9],
  'europe/athens': [38.0, 23.7],
  'europe/belgrade': [44.8, 20.5],
  'europe/berlin': [52.5, 13.4],
  'europe/bratislava': [48.1, 17.1],
  'europe/brussels': [50.8, 4.4],
  'europe/bucharest': [44.4, 26.1],
  'europe/budapest': [47.5, 19.0],
  'europe/chisinau': [47.0, 28.9],
  'europe/copenhagen': [55.7, 12.6],
  'europe/dublin': [53.3, -6.3],
  'europe/helsinki': [60.2, 24.9],
  'europe/istanbul': [41.0, 29.0],
  'europe/kaliningrad': [54.7, 20.5],
  'europe/kiev': [50.5, 30.5],
  'europe/kyiv': [50.5, 30.5],
  'europe/lisbon': [38.7, -9.1],
  'europe/ljubljana': [46.1, 14.5],
  'europe/london': [51.5, -0.1],
  'europe/luxembourg': [49.6, 6.1],
  'europe/madrid': [40.4, -3.7],
  'europe/malta': [35.9, 14.5],
  'europe/minsk': [53.9, 27.6],
  'europe/moscow': [55.8, 37.6],
  'europe/oslo': [59.9, 10.8],
  'europe/paris': [48.9, 2.3],
  'europe/prague': [50.1, 14.4],
  'europe/riga': [56.9, 24.1],
  'europe/rome': [41.9, 12.5],
  'europe/samara': [53.2, 50.2],
  'europe/sarajevo': [43.9, 18.4],
  'europe/skopje': [42.0, 21.4],
  'europe/sofia': [42.7, 23.3],
  'europe/stockholm': [59.3, 18.1],
  'europe/tallinn': [59.4, 24.8],
  'europe/tirane': [41.3, 19.8],
  'europe/vienna': [48.2, 16.4],
  'europe/vilnius': [54.7, 25.3],
  'europe/warsaw': [52.2, 21.0],
  'europe/zagreb': [45.8, 16.0],
  'europe/zurich': [47.4, 8.5],

  'pacific/auckland': [-36.9, 174.8],
  'pacific/fiji': [-18.1, 178.4],
  'pacific/guam': [13.5, 144.8],
  'pacific/honolulu': [21.3, -157.9],
  'pacific/port_moresby': [-9.5, 147.2],
};

/** The city a zone is named after, or null — `Europe/Berlin` → Berlin's coordinates. */
export function zoneCoords(tz: string | null | undefined): readonly [number, number] | null {
  return (tz && ZONE_COORDS[tz.toLowerCase()]) || null;
}

export const roundCoord = round1;

export class WeatherUnavailable extends Error {}

/**
 * Current weather at an already rounded coordinate, cache first. Shared by the widget route
 * and the model's `get_weather` tool, so both collapse onto the same upstream call and the
 * same failure memory. Throws WeatherUnavailable; the provider's words stay in the log.
 */
export async function weatherAt(lat: number, lon: number): Promise<{ weather: Weather; ageMs: number }> {
  const key = `${lat}:${lon}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && fresh(hit, now)) {
    if (hit.ok) return { weather: hit.ok, ageMs: now - hit.at };
    throw new WeatherUnavailable('weather unavailable');
  }

  let pending = inflight.get(key);
  if (!pending) {
    pending = load(lat, lon);
    inflight.set(key, pending);
    void pending.finally(() => inflight.delete(key)).catch(() => undefined);
  }

  try {
    const w = await pending;
    remember(key, w);
    return { weather: w, ageMs: 0 };
  } catch (e) {
    remember(key);
    log.warn('weather unavailable', { lat, lon, err: (e as Error).message });
    throw new WeatherUnavailable('weather unavailable');
  }
}

// ---------------------------------------------------------------------------
// route
// ---------------------------------------------------------------------------

const Query = z
  .object({
    // an IANA zone name and nothing else; it is used as a lookup key, never as a path
    tz: z.string().max(60).regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/).optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lon: z.coerce.number().min(-180).max(180).optional(),
  })
  // half a coordinate is not a place
  .refine((q) => (q.lat === undefined) === (q.lon === undefined), 'lat and lon go together');

/**
 * Twelve a minute per address.
 *
 * The widget refreshes every ten minutes and the cache answers most of that without leaving
 * the process, so twelve is roughly twenty times what an honest client needs — and still far
 * below what would make a free service notice us.
 */
weatherRouter.get('/weather', ipRateLimit({ windowMs: 60_000, max: 12 }), async (req, res) => {
  const q = Query.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: 'bad location' });
    return;
  }

  let lat: number;
  let lon: number;
  if (q.data.lat !== undefined && q.data.lon !== undefined) {
    // rounded before it is used for anything, so the precise position the browser handed
    // over never reaches a provider, a cache key or a log line
    lat = round1(q.data.lat);
    lon = round1(q.data.lon);
  } else {
    const z = q.data.tz ? ZONE_COORDS[q.data.tz.toLowerCase()] : undefined;
    if (!z) {
      // an honest "I do not know where you are" — the widget then offers the tap
      res.status(404).json({ error: 'unknown location' });
      return;
    }
    [lat, lon] = z;
  }

  try {
    const { weather, ageMs } = await weatherAt(lat, lon);
    res.json({ ...weather, ttl: Math.max(0, Math.round((OK_TTL_MS - ageMs) / 1000)) });
  } catch {
    res.status(503).json({ error: 'weather unavailable' });
  }
});
