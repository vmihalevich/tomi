/**
 * The vector half of memory, tested against the real thing.
 *
 * PGlite ships no pgvector, so the main smoke suite shims `vector` as text and drops the
 * HNSW indexes — every line of migration SQL applies there, but *distance* is never
 * exercised. This suite runs the missing half on a genuine Postgres with the extension:
 * index creation, nearest-neighbour ordering, and the fused recall query end to end.
 *
 * Locally: `npm run db:up`, then `npm run smoke:pg`. CI provides the server as a service
 * container. The suite creates its own scratch database and drops it afterwards, so it can
 * share a server with real data without touching it.
 *
 * No provider is called: the one query embedding it needs is planted in embedding_cache,
 * which is also a test that the cache short-circuits the paid path.
 */
import { Client } from 'pg';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ADMIN_URL = process.env.SMOKE_PG_URL ?? 'postgres://tomi:tomi@localhost:5433/tomi';
const DB_NAME = 'tomi_smoke_vectors';
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail = ''): void => {
  if (ok) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

/** a 1536-wide vector as pgvector literal; entries is a sparse {index: value} map */
const vec = (entries: Record<number, number>): string => {
  const v = new Array<number>(1536).fill(0);
  for (const [i, x] of Object.entries(entries)) v[Number(i)] = x;
  return `[${v.join(',')}]`;
};

async function main(): Promise<void> {
  const admin = new Client({ connectionString: ADMIN_URL });
  try {
    await admin.connect();
  } catch (e) {
    console.error(
      `cannot reach Postgres at ${ADMIN_URL} — run \`npm run db:up\` first, or set SMOKE_PG_URL (${(e as Error).message})`,
    );
    process.exit(2);
  }

  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DB_NAME}`);

  const url = new URL(ADMIN_URL);
  url.pathname = `/${DB_NAME}`;
  process.env.DATABASE_URL = url.toString();
  process.env.JWT_SECRET = 'smoke-test-secret';
  process.env.NODE_ENV = 'test';
  // hermetic, same as the main suite: nothing here may spend anyone's money
  for (const k of [
    'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GOOGLE_API_KEY',
    'XAI_API_KEY', 'DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY',
  ]) {
    delete process.env[k];
  }

  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql')).sort()) {
    await db.query(readFileSync(join(MIGRATIONS, f), 'utf8'));
    console.log(`applied ${f}`);
  }
  console.log('');

  // ---- the indexes the main suite has to drop ----
  const idx = await db.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE indexdef ILIKE '%using hnsw%'`,
  );
  check('the HNSW indexes exist for real', idx.rows.length >= 2,
    idx.rows.map((r) => r.indexname).join(',') || 'none');

  // ---- raw nearest-neighbour ordering ----
  const u = await db.query<{ id: number }>(
    `INSERT INTO users (email, pass, email_confirmed_at) VALUES ('vec@test.io', 'x', now()) RETURNING id`,
  );
  const userId = u.rows[0].id;

  // three orthogonal facts; the query vector leans hard toward the first
  const near = vec({ 0: 1 });
  const mid = vec({ 1: 1 });
  const far = vec({ 2: 1 });
  const ids: number[] = [];
  for (const [content, v] of [
    ['Пьёт кофе без сахара по утрам', near],
    ['У него есть кот Барсик', mid],
    ['Работает над проектом Tomi', far],
  ] as const) {
    const r = await db.query<{ id: number }>(
      `INSERT INTO memory_facts (user_id, kind, subject, content, embedding)
       VALUES ($1, 'preference', 'test', $2, $3::vector) RETURNING id`,
      [userId, content, v],
    );
    ids.push(r.rows[0].id);
  }

  const query = vec({ 0: 0.95, 1: 0.05 });
  const nearest = await db.query<{ id: number }>(
    `SELECT id FROM memory_facts WHERE user_id = $1 ORDER BY embedding <=> $2::vector LIMIT 1`,
    [userId, query],
  );
  check('cosine distance orders neighbours correctly', nearest.rows[0]?.id === ids[0],
    `got ${nearest.rows[0]?.id}, wanted ${ids[0]}`);

  // ---- the fused recall query, end to end ----
  // The query embedding is planted in the cache, so embed() finds it without a provider —
  // which doubles as proof that a cache hit never reaches the paid path.
  // deliberately shares not a single lexeme with the target fact ('simple' does not stem,
  // so 'утренний' ≠ 'утрам'): if this comes back first, only the vector could have done it
  const queryText = 'любимый утренний напиток';
  // NUL separator, same as embeddings.ts — it is the one byte a model id cannot contain
  const hash = createHash('sha256').update(`text-embedding-3-small\0${queryText}`).digest();
  await db.query(
    `INSERT INTO embedding_cache (hash, model_id, embedding) VALUES ($1, 'text-embedding-3-small', $2::vector)`,
    [hash, query],
  );

  // imported only now: the pool reads DATABASE_URL at module load
  const { recallFacts } = await import('../memory/recall.js');
  const recalled = await recallFacts(userId, queryText);
  check('recall returns the semantically nearest fact first',
    recalled.length > 0 && recalled[0].content.includes('кофе'),
    recalled.map((f) => f.content).join(' | ') || 'nothing recalled');
  const embedSpend = await db.query<{ c: string }>(
    `SELECT count(*)::int AS c FROM usage_events WHERE kind = 'embed'`);
  check('the cached query embedding never touched the paid path',
    Number(embedSpend.rows[0]?.c) === 0, `${embedSpend.rows[0]?.c} embed usage row(s)`);
  check('fused scores are positive and ordered',
    recalled.every((f) => f.score > 0) &&
      recalled.every((f, i) => i === 0 || Number(f.score) <= Number(recalled[i - 1].score)),
    recalled.map((f) => String(f.score)).join(','));

  // no cached embedding for this one and no key → the vector half is skipped, full-text
  // still answers: memory degrades instead of failing
  const textOnly = await recallFacts(userId, 'Барсик');
  check('recall without an embedding falls back to full-text and still finds the cat',
    textOnly.length > 0 && textOnly[0].content.includes('Барсик'),
    textOnly.map((f) => f.content).join(' | ') || 'nothing recalled');

  const { pool } = await import('../db/pool.js');
  await pool.end();
  await db.end();
  await admin.query(`DROP DATABASE ${DB_NAME} WITH (FORCE)`);
  await admin.end();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
