import pg from 'pg';
import { config } from '../config.js';

// BIGINT comes back from pg as a string by default (it can exceed Number.MAX_SAFE_INTEGER).
// Our money values are micro-dollars and stay far below 2^53, so parsing them to number is
// safe and saves a cast at every call site. If balances ever approach $9 quadrillion,
// revisit this line.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // the smoke test runs against an in-process Postgres that accepts one connection
  max: Number(process.env.DB_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
  // Without this a request that arrives when all ten connections are busy waits forever:
  // no error, no timeout, just a socket the client eventually gives up on while the server
  // still thinks it is working. Five seconds of queueing means the database is in trouble
  // and the honest answer is 500, not silence.
  connectionTimeoutMillis: 5_000,
});

/**
 * A statement ceiling on every connection.
 *
 * One runaway analytics query — and the admin panel is about to grow several — otherwise
 * holds a pool slot until the process restarts. Set per connection rather than through the
 * `options` startup parameter, because not every Postgres-compatible server accepts startup
 * options (PGlite, used by the smoke suite, is one).
 */
const STATEMENT_TIMEOUT_MS = Number(process.env.STATEMENT_TIMEOUT_MS ?? 15_000);
pool.on('connect', (c) => {
  void c.query(`SET statement_timeout = ${STATEMENT_TIMEOUT_MS}`).catch(() => {
    /* a server that refuses the setting still works — it just has no ceiling */
  });
});

/**
 * Run something with a longer statement ceiling: dashboard aggregates over a year of rows
 * are legitimately slow, and killing them at 15s would just make the panel look broken.
 * Scoped with SET LOCAL, so it lasts exactly one transaction.
 */
export async function withLongQueries<T>(ms: number, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return tx(async (c) => {
    await c.query(`SET LOCAL statement_timeout = ${Math.floor(ms)}`);
    return fn(c);
  });
}

export type Row = Record<string, any>;

export async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool.query(sql, params as any[]);
  return r.rows as T[];
}

export async function one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(sql, params);
  return rows[0] ?? null;
}

/** Run a set of statements in a transaction; rolls back on any throw. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  let broken: Error | undefined;
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    try {
      await c.query('ROLLBACK');
    } catch (rollbackFailed) {
      // the connection itself is sick — destroy it instead of handing it back to the pool
      broken = rollbackFailed as Error;
    }
    throw e;
  } finally {
    c.release(broken);
  }
}
