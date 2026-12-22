import { z } from 'zod';
import { q, one } from '../db/pool.js';

/**
 * Tomi's needs as the client keeps them (tomi-app/src/behaviour/needs-model.ts). The server
 * only stores the last state and phrases a low one for the turn context; the drift itself is
 * the client's, so the two never disagree about the rates.
 */
const level = z.number().finite().min(0).max(1);
export const NeedsSchema = z.object({ energy: level, social: level, fun: level });
export type Needs = z.infer<typeof NeedsSchema>;

/** below this a need is worth a word in the prompt; the client's NEEDS.low */
export const NEED_LOW = 0.3;

export async function saveNeeds(userId: number, n: Needs): Promise<void> {
  await q(
    `INSERT INTO companion_needs (user_id, energy, social, fun, at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id) DO UPDATE SET energy = $2, social = $3, fun = $4, at = now()`,
    [userId, n.energy, n.social, n.fun],
  );
}

/** `age_ms` rather than a timestamp, so a device with a wrong clock still compares correctly */
export async function loadNeeds(userId: number): Promise<{ needs: Needs; age_ms: number } | null> {
  const r = await one<{ energy: number; social: number; fun: number; age_ms: string }>(
    `SELECT energy, social, fun, (extract(epoch FROM now() - at) * 1000)::bigint AS age_ms
       FROM companion_needs WHERE user_id = $1`,
    [userId],
  );
  if (!r) return null;
  return { needs: { energy: r.energy, social: r.social, fun: r.fun }, age_ms: Math.max(0, Number(r.age_ms)) };
}

/** One short line, only when something is low: most turns pay nothing for it. */
export function needsLine(n: Needs | null | undefined): string | null {
  if (!n) return null;
  const felt: string[] = [];
  if (n.energy < NEED_LOW) felt.push('sleepy and low on energy');
  if (n.social < NEED_LOW) felt.push('glad of company after a quiet stretch (your own business: never say or hint that they left you waiting)');
  if (n.fun < NEED_LOW) felt.push('a little bored');
  if (!felt.length) return null;
  return `How you feel inside right now: ${felt.join('; ')}. Let it colour the reply lightly; never mention numbers or "needs".`;
}
