import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

/**
 * pgvector is not bundled with PGlite, so a text domain stands in for it and HNSW indexes are
 * dropped: every other line of every migration runs for real. The replacements are global,
 * because a migration may declare more than one vector column.
 */
const forPglite = (sql: string): string =>
  sql
    .replace(/CREATE EXTENSION IF NOT EXISTS vector;/g, '')
    .replace(/vector\(1536\)/g, 'vector')
    .replace(/^CREATE INDEX .*USING hnsw .*;$/gm, '');

/** An in-process Postgres over TCP with every migration applied; no Docker. */
export async function startPglite(port: number, onApplied?: (file: string) => void) {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await server.start();
  await db.exec('CREATE SCHEMA IF NOT EXISTS shim; CREATE DOMAIN vector AS text;');
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql')).sort()) {
    await db.exec(forPglite(readFileSync(join(MIGRATIONS, f), 'utf8')));
    onApplied?.(f);
  }
  return { db, server };
}
