import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';
import { LOCK_NS } from './locks.js';

/**
 * Migrations are plain .sql files applied once, in filename order, each in its own
 * transaction. No ORM, no rollback scripts: to undo, write a new forward migration.
 */
const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

async function main(): Promise<void> {
  // two deploys racing would otherwise both try to apply the same file
  await pool.query('SELECT pg_advisory_lock($1, $2)', [LOCK_NS.migrate, 1]);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const done = new Set(
    (await pool.query<{ name: string }>('SELECT name FROM _migrations')).rows.map((r) => r.name),
  );
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

  let applied = 0;
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(DIR, f), 'utf8');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(sql);
      await c.query('INSERT INTO _migrations(name) VALUES($1)', [f]);
      await c.query('COMMIT');
      console.log(`applied ${f}`);
      applied++;
    } catch (e) {
      await c.query('ROLLBACK');
      console.error(`FAILED ${f}:`, (e as Error).message);
      process.exit(1);
    } finally {
      c.release();
    }
  }

  console.log(applied ? `${applied} migration(s) applied` : 'nothing to apply');
  await pool.end();
}

void main();
