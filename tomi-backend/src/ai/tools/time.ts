/**
 * Wall-clock arithmetic in a named IANA zone, with nothing but Intl — no timezone database
 * dependency for three functions' worth of work.
 */

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'long',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    // bounded by the number of zones that exist; validated names only reach here
    if (formatters.size < 600) formatters.set(tz, f);
  }
  return f;
}

export function localParts(at: Date, tz: string): LocalParts {
  const parts = Object.fromEntries(formatter(tz).formatToParts(at).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second),
    weekday: String(parts.weekday),
  };
}

/** Milliseconds the zone is ahead of UTC at that instant. */
export function zoneOffsetMs(at: Date, tz: string): number {
  const p = localParts(at, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The instant at which the clocks in `tz` show this wall time.
 *
 * Two passes because the offset depends on the answer: near a DST switch the first guess
 * lands on the wrong side of it. A wall time skipped by a spring-forward resolves to the
 * instant just after the gap, which is what a person setting an alarm for it means.
 */
export function zonedToUtc(
  y: number, mo: number, d: number, h: number, mi: number, tz: string,
): Date {
  const wall = Date.UTC(y, mo - 1, d, h, mi, 0);
  let t = wall - zoneOffsetMs(new Date(wall), tz);
  t = wall - zoneOffsetMs(new Date(t), tz);
  return new Date(t);
}

const pad = (n: number): string => String(n).padStart(2, '0');

export function formatOffset(ms: number): string {
  const sign = ms < 0 ? '-' : '+';
  const m = Math.round(Math.abs(ms) / 60_000);
  return `${sign}${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** `2026-09-22T14:05` in that zone — what a person reads, not what a database stores. */
export function localIso(at: Date, tz: string): string {
  const p = localParts(at, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}
