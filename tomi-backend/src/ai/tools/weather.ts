import { z } from 'zod';
import { log } from '../../log.js';
import { oneLine } from '../../memory/profile.js';
import { roundCoord, weatherAt, zoneCoords, WeatherUnavailable } from '../../routes/weather.js';
import { ToolFailure, type ToolDef } from './types.js';

/**
 * Weather for a named city, through the same cache and providers as the widget.
 *
 * A city name needs a coordinate: Open-Meteo's geocoder, keyless like the forecast itself.
 * Results are remembered for a day — a city does not move — in a bounded map, because the
 * key is text a model wrote.
 */

const GEO_TTL_MS = 24 * 3600_000;
const GEO_MAX = 500;
const GEO_TIMEOUT_MS = 4_000;

interface Place { name: string; country: string | null; lat: number; lon: number }
const geoCache = new Map<string, { at: number; place: Place | null }>();

async function geocode(city: string, lang: string): Promise<Place | null> {
  const key = `${lang}:${city.toLowerCase()}`;
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < GEO_TTL_MS) return hit.place;

  const url = 'https://geocoding-api.open-meteo.com/v1/search' +
    `?name=${encodeURIComponent(city)}&count=1&language=${encodeURIComponent(lang)}&format=json`;
  const r = await fetch(url, { signal: AbortSignal.timeout(GEO_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`geocoding http ${r.status}`);
  const j = (await r.json()) as { results?: { name?: unknown; country?: unknown; latitude?: unknown; longitude?: unknown }[] };
  const first = Array.isArray(j.results) ? j.results[0] : undefined;
  const place = first && typeof first.latitude === 'number' && typeof first.longitude === 'number'
    ? {
        name: String(first.name ?? city).slice(0, 80),
        country: typeof first.country === 'string' ? first.country.slice(0, 60) : null,
        lat: first.latitude, lon: first.longitude,
      }
    : null;

  if (geoCache.size >= GEO_MAX) {
    const oldest = geoCache.keys().next();
    if (!oldest.done) geoCache.delete(oldest.value);
  }
  geoCache.set(key, { at: Date.now(), place });
  return place;
}

export const getWeather: ToolDef<{ city?: string }> = {
  name: 'get_weather',
  description:
    "Current weather. Pass the city the user named; without one, the user's own city is used if it is known.",
  args: z.object({ city: z.string().min(1).max(100).optional() }),
  forChildren: true,
  timeoutMs: 9_000,
  handler: async (ctx, { city }) => {
    const named = city ? oneLine(city) : '';
    let place: Place | null = null;
    let label: string;
    try {
      if (named) {
        place = await geocode(named, /^[a-z]{2}$/.test(ctx.lang) ? ctx.lang : 'en');
        if (!place) throw new ToolFailure('unknown_city', 'no such city found');
        label = place.country ? `${place.name}, ${place.country}` : place.name;
      } else if (ctx.audience === 'child') {
        // a child's whereabouts are never used, stored or guessed — only a city they name
        throw new ToolFailure('city_required', 'ask which city');
      } else if (ctx.location) {
        place = await geocode(ctx.location, /^[a-z]{2}$/.test(ctx.lang) ? ctx.lang : 'en');
        if (!place) throw new ToolFailure('location_unknown', "the user's city could not be found; ask which city");
        label = place.name;
      } else {
        const z = zoneCoords(ctx.timezone);
        if (!z) throw new ToolFailure('location_unknown', 'ask which city');
        place = { name: ctx.timezone!.split('/').pop()!.replace(/_/g, ' '), country: null, lat: z[0], lon: z[1] };
        label = `${place.name} (guessed from the timezone)`;
      }
      const { weather: w } = await weatherAt(roundCoord(place.lat), roundCoord(place.lon));
      return {
        place: label,
        temp_c: w.temp_c,
        condition: w.code.replace(/_/g, ' '),
        humidity_pct: w.humidity,
        wind_ms: w.wind_ms,
        is_day: w.is_day,
        observed_at: new Date(w.observed_at).toISOString(),
      };
    } catch (e) {
      if (e instanceof ToolFailure) throw e;
      if (!(e instanceof WeatherUnavailable)) log.warn('weather tool failed', { err: (e as Error).message });
      throw new ToolFailure('weather_unavailable', 'weather is unavailable right now');
    }
  },
};
