/**
 * Advisory-lock namespaces.
 *
 * Postgres keeps one flat bigint keyspace for the single-argument advisory lock functions.
 * `pg_advisory_lock(4242)` in the migration runner and `pg_advisory_xact_lock(userId)` in
 * the billing path therefore shared a keyspace, and user id 4242 contended with migrations
 * for no reason anyone would ever guess from the symptom.
 *
 * The two-argument form takes (namespace, key) as a pair of int4, so each subsystem gets
 * its own keyspace and ids are free to overlap.
 */
export const LOCK_NS = {
  /** key = user id — serialises one user's concurrent billing transactions */
  user: 1,
  /** key = 1 — one migration runner at a time across deploys */
  migrate: 2,
  /** key = hashtext(ip) — serialises auth attempts from one address */
  authIp: 3,
  /** key = user id — the open-reminder cap (reminders.ts) */
  reminders: 4,
} as const;
