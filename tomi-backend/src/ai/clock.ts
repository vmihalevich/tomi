import { localParts } from './tools/time.js';

/**
 * The person's wall clock and the time since they last talked. Facts carry absolute dates, so
 * without today's date the model cannot tell an interview that is over from one still ahead.
 */
export interface Clock {
  timezone: string | null;
  /** ISO; null when they have not talked before or memory is off */
  lastTalkAt?: string | null;
  /** first turn of a conversation: the only one where the gap matters */
  fresh?: boolean;
}

const GAP_WORTH_SAYING_MS = 3 * 3_600_000;

/** Calendar days apart in their zone: 23:00 to 08:00 is yesterday, not "9 hours ago". */
function daysBetween(from: Date, to: Date, tz: string): number {
  const a = localParts(from, tz);
  const b = localParts(to, tz);
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

/** Said once, on the very first message; a guest who is greeted like an old friend feels it. */
export function firstMeetingLine(c: Clock | null | undefined): string | null {
  if (!c?.fresh || c.lastTalkAt) return null;
  return 'You two have never talked before. Curious, not familiar: assume nothing about them, one easy question is fine.';
}

export function clockLine(c: Clock | null | undefined, now: Date = new Date()): string | null {
  if (!c) return null;
  const parts: string[] = [];
  const tz = c.timezone;
  if (tz) {
    const p = localParts(now, tz);
    const two = (n: number): string => String(n).padStart(2, '0');
    parts.push(`Now for them: ${p.weekday} ${p.year}-${two(p.month)}-${two(p.day)}, ${two(p.hour)}:${two(p.minute)}.`);
  } else {
    parts.push(`Today is ${now.toISOString().slice(0, 10)}; their local time is unknown.`);
  }
  const last = c.lastTalkAt ? new Date(c.lastTalkAt) : null;
  if (c.fresh && last && !Number.isNaN(last.getTime())) {
    const ms = now.getTime() - last.getTime();
    const days = daysBetween(last, now, tz ?? 'UTC');
    if (ms >= GAP_WORTH_SAYING_MS) {
      parts.push(`You last talked ${days <= 0 ? 'earlier today' : days === 1 ? 'yesterday' : `${days} days ago`}.`);
    }
    if (days >= 14) parts.push('A long gap: a light word about it is fine, no reproach.');
  }
  return parts.join(' ');
}
