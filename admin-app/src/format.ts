/**
 * Display formatting. Money enters as integer micro-dollars and is divided exactly once,
 * here, on its way to a string — no arithmetic on the raw values happens before this.
 */

export function usd(micros: number | null | undefined): string {
  if (micros == null) return '∞';
  const d = micros / 1_000_000;
  if (d === 0) return '$0';
  const sign = d < 0 ? '-' : '';
  const a = Math.abs(d);
  // per-call costs live in the fifth decimal; anything that reads as real money gets cents
  if (a < 0.01) return `${sign}$${a.toFixed(5)}`;
  if (a < 0.1) return `${sign}$${a.toFixed(4)}`;
  return `${sign}$${a.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Two decimals always — for chart axes and totals, where a jumping precision reads as noise. */
export const usd2 = (micros: number): string =>
  `$${(micros / 1_000_000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const perMTok = (micros: number | null): string => (micros == null ? '—' : `$${(micros / 1_000_000).toFixed(2)}`);

export const num = (n: number | null | undefined): string => (n == null ? '—' : n.toLocaleString());

export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

export function bytes(n: number): string {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 1 : 0)} ${u[i]}`;
}

export const pct = (part: number, whole: number, digits = 1): string =>
  whole ? `${((part / whole) * 100).toFixed(digits)}%` : '—';

/** Timestamps are rendered in the viewer's timezone; the browser already knows it. */
export const dt = (s: string | null | undefined): string => (s ? new Date(s).toLocaleString() : '—');

export const dtShort = (s: string | null | undefined): string =>
  s ? new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

/**
 * A calendar day from the server, shown as-is.
 *
 * Parsing 'YYYY-MM-DD' with Date() would read it as UTC midnight and shift the label a day
 * back for anyone west of Greenwich — the one place where the viewer's timezone is wrong.
 * Some endpoints send a full ISO timestamp for the same field, hence the slice.
 */
export const dayLabel = (s: string): string => s.slice(5, 10);

export function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
