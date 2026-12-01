import { one } from '../../db/pool.js';

/**
 * Take one unit of a per-user daily allowance; false when it is spent.
 *
 * The check and the increment are one statement — the upsert's WHERE refuses the update at
 * the cap — so parallel turns cannot both take the last unit.
 */
export async function takeDailyQuota(userId: number, tool: string, cap: number): Promise<boolean> {
  const r = await one<{ count: number }>(
    `INSERT INTO tool_quota AS t (user_id, tool, day, count) VALUES ($1, $2, current_date, 1)
     ON CONFLICT (user_id, tool, day) DO UPDATE SET count = t.count + 1 WHERE t.count < $3
     RETURNING count`,
    [userId, tool, cap],
  );
  return r !== null;
}
