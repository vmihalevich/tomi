/**
 * Which part of the conversation goes up with a turn: the pure half of `ai/client.ts`, so
 * `npm run check:mind` can drive it without a browser.
 *
 * The window is chunked, not sliding: its start stays on one message while the window grows
 * from `min` to `max`, then jumps forward to the last `min`. Consecutive requests therefore
 * share a byte-identical history prefix the provider can cache; a sliding window drops the
 * first message every turn and never hits. The sizes come from the server (`history` in every
 * chat reply, MAX_MESSAGES / MAX_HISTORY_CHARS there), so changing them is an env edit.
 */

export interface WindowLimits {
  /** where a fresh window starts: the last `min` messages */
  min: number;
  /** the window grows to this, then jumps */
  max: number;
  /** total characters of history; the oldest messages go first past it */
  chars: number;
}

export const DEFAULT_LIMITS: WindowLimits = { min: 50, max: 70, chars: 24_000 };

/** The server's advertised limits, made into a window. A bad or missing value keeps the default. */
export function limitsFrom(adv: { max_messages?: unknown; max_chars?: unknown } | null | undefined): WindowLimits {
  const max = Number(adv?.max_messages);
  const chars = Number(adv?.max_chars);
  const okMax = Number.isInteger(max) && max >= 2 && max <= 500 ? max : DEFAULT_LIMITS.max;
  const okChars = Number.isInteger(chars) && chars >= 1000 ? chars : DEFAULT_LIMITS.chars;
  // a jump of about a quarter of the window: one cache miss every ten turns or so at 70
  const min = Math.max(1, okMax - Math.max(4, Math.round(okMax * 0.28)));
  return { min, max: okMax, chars: okChars };
}

export interface Msg {
  role: string;
  content: string;
}

/**
 * The window's first index. `anchor` is where the last window started (-1: none); `opens(i)`
 * says a message may open a window (a user turn, or a line Tomi said unprompted).
 */
export function windowStart(history: readonly Msg[], anchor: number, lim: WindowLimits, opens: (i: number) => boolean): number {
  const n = history.length;
  if (!n) return 0;
  const charsFrom = (from: number): number => {
    let c = 0;
    for (let i = from; i < n; i++) c += history[i].content.length;
    return c;
  };
  const toOpen = (from: number): number => {
    while (from < n - 1 && !opens(from)) from++;
    return from;
  };
  if (anchor >= 0 && anchor < n && n - anchor <= lim.max && charsFrom(anchor) <= lim.chars) return anchor;
  let start = toOpen(Math.max(0, n - lim.min));
  while (start < n - 1 && charsFrom(start) > lim.chars) start = toOpen(start + 1);
  return start;
}
