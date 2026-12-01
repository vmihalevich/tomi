import { S } from '@/settings/store';
import { startFor, type AgeBand } from './progression';

/**
 * A middle age for each onboarding bracket — the table in progression.ts wants a number.
 * Same values as tomi-backend/src/ai/persona.ts; '35-64' is no longer offered but stays stored.
 */
const RANGE_AGE: Record<string, number> = {
  '0-12': 9,
  '13-17': 15,
  '18-34': 25,
  '35-44': 40,
  '45-64': 50,
  '35-64': 45,
  '65+': 70,
};

/**
 * The server's `effective_age`, which ages with the calendar; set by reading/progress.ts
 * after a sync and restored from its local copy at boot.
 */
let serverAge: number | null = null;
export function setServerAge(n: number | null): void {
  serverAge = typeof n === 'number' && n >= 1 && n <= 120 ? Math.round(n) : null;
}
export const knownServerAge = (): number | null => serverAge;

function readerAge(): number | null {
  if (serverAge !== null) return serverAge;
  const n = parseInt(String(S.user.age).replace(/\D/g, ''), 10);
  if (n >= 1 && n <= 120) return n;
  return RANGE_AGE[S.user.ageRange] ?? null;
}

export const readerBand = (): AgeBand => startFor(readerAge());
