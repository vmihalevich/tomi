import { q, one, tx } from '../db/pool.js';
import { embed, vectorLiteral, parseVector, cosine } from '../ai/embeddings.js';
import { log } from '../log.js';

/**
 * Writing facts down, and deciding when a new one replaces an old one.
 *
 * The resolution is deliberately arithmetic rather than another model call. mem0 shipped
 * an LLM that chose ADD/UPDATE/DELETE per candidate and then, in its 2026 rewrite, moved
 * away from it: a second model in the write path doubles the cost, doubles the latency and
 * adds a second thing that can be wrong in a way you cannot reproduce. Cosine distance
 * against the user's existing facts answers the same question well enough, in
 * milliseconds, for a hundredth of the price.
 *
 * Nothing is ever deleted by this module. A contradicted fact gets an end date and a
 * pointer to its successor, which is what makes "you used to work at X" possible and what
 * lets a user see why the bot believes something.
 */

export type FactKind =
  | 'identity' | 'preference' | 'relation' | 'project' | 'event' | 'boundary' | 'state' | 'style';

export interface FactCandidate {
  kind: FactKind;
  subject: string;
  content: string;
  confidence?: number;
  /** ISO date after which the fact stops being true — for anything inherently temporary */
  validTo?: string | null;
  /** the extractor believes this replaces what is already known about the subject */
  replaces?: boolean;
  pinned?: boolean;
}

export interface FactRow {
  id: number;
  kind: FactKind;
  subject: string;
  content: string;
  confidence: number;
  pinned: boolean;
  valid_from: string;
  valid_to: string | null;
  superseded_by: number | null;
  last_confirmed_at: string;
  use_count: number;
  useful_count: number;
  embedding?: string | null;
}

/**
 * Near-identical: the same thing said twice. Confirms rather than duplicates.
 *
 * Related but different: probably an update to what we knew. Only treated as one when the
 * subject matches or the extractor said so — "likes coffee" and "likes tea" are close in
 * vector space and are not a contradiction. Both at once need no similarity at all: "interview
 * on Thursday" and "got the job" are far apart and one still ends the other.
 */
const SAME = 0.93;
const RELATED = 0.8;

const MAX_FACTS_PER_USER = 2000;

/** Anything key-shaped or card-shaped never becomes a memory, whatever the model thought. */
const SECRETS = [
  /\b(?:\d[ -]?){13,19}\b/,          // card numbers
  /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // jwt
  /\bsk-[A-Za-z0-9_-]{12,}/,
  /\b(?:password|пароль|passwort|contraseña|mot de passe)\b\s*[:=]/i,
];

export function looksSecret(text: string): boolean {
  return SECRETS.some((re) => re.test(text));
}

export async function liveFacts(userId: number, kinds?: FactKind[]): Promise<FactRow[]> {
  const rows = await q<FactRow>(
    `SELECT id, kind, subject, content, confidence, pinned, valid_from, valid_to,
            superseded_by, last_confirmed_at, use_count, useful_count, embedding
       FROM memory_facts
      WHERE user_id = $1
        AND superseded_by IS NULL
        AND (valid_to IS NULL OR valid_to > now())
        AND ($2::text[] IS NULL OR kind = ANY($2))
      ORDER BY pinned DESC, last_confirmed_at DESC
      LIMIT 500`,
    [userId, kinds ?? null],
  );
  return rows;
}

/**
 * Store a batch of candidates, resolving each against what is already known.
 *
 * Returns what happened per candidate, which is what the memory panel shows the user and
 * what the admin panel counts to tell whether the extractor is producing noise.
 */
export async function rememberFacts(
  userId: number,
  candidates: FactCandidate[],
  sessionId?: number | null,
): Promise<{ added: number; confirmed: number; superseded: number; rejected: number }> {
  const stats = { added: 0, confirmed: 0, superseded: 0, rejected: 0 };
  const usable = candidates.filter((c) => {
    const bad = !c.content?.trim() || c.content.length > 400 || looksSecret(c.content) || looksSecret(c.subject);
    if (bad) stats.rejected++;
    return !bad;
  });
  if (!usable.length) return stats;

  const count = await one<{ c: number }>(
    'SELECT count(*)::int AS c FROM memory_facts WHERE user_id = $1 AND superseded_by IS NULL', [userId],
  );
  if ((count?.c ?? 0) >= MAX_FACTS_PER_USER) {
    log.warn('memory is full, dropping new facts', { user: userId, facts: count?.c });
    stats.rejected += usable.length;
    return stats;
  }

  const vectors = await embed(userId, usable.map((c) => `${c.subject}: ${c.content}`));
  const existing = await liveFacts(userId);

  for (let i = 0; i < usable.length; i++) {
    const c = usable[i];
    const v = vectors[i];

    let duplicate: FactRow | null = null;
    let outdated: FactRow | null = null;

    if (v) {
      for (const e of existing) {
        if (e.kind !== c.kind) continue;
        const sameSubject = e.subject.toLowerCase() === c.subject.toLowerCase();
        if (c.replaces && sameSubject) outdated = e;
        const ev = parseVector(e.embedding);
        if (!ev) continue;
        const sim = cosine(v, ev);
        if (sim >= SAME) { duplicate = e; break; }
        if (sim >= RELATED && (c.replaces || sameSubject)) {
          outdated = e;
        }
      }
    } else {
      // No vector this round — the embedding provider is unreachable, out of credits, or
      // not configured. Fall back to what can be decided without one: an identical
      // statement is a duplicate, and a different statement about the same subject is a
      // replacement only when the extractor explicitly said so. Guessing at replacement
      // from the subject alone would collapse "drinks it black" and "drinks three a day"
      // into one fact.
      const sameSubject = existing.filter(
        (e) => e.kind === c.kind && e.subject.toLowerCase() === c.subject.toLowerCase(),
      );
      duplicate = sameSubject.find(
        (e) => e.content.trim().toLowerCase() === c.content.trim().toLowerCase(),
      ) ?? null;
      if (!duplicate && c.replaces) outdated = sameSubject[0] ?? null;
    }

    if (duplicate) {
      // Hearing it again is evidence, not noise: raise confidence and reset the decay clock.
      await q(
        `UPDATE memory_facts
            SET last_confirmed_at = now(), confidence = LEAST(1, confidence + 0.05)
          WHERE id = $1`,
        [duplicate.id],
      );
      stats.confirmed++;
      continue;
    }

    const inserted = await tx(async (client) => {
      const r = await client.query<{ id: number }>(
        `INSERT INTO memory_facts
           (user_id, kind, subject, content, confidence, pinned, source_session_id, valid_to, embedding)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          userId, c.kind, c.subject.slice(0, 120), c.content.trim().slice(0, 400),
          Math.min(1, Math.max(0, c.confidence ?? 0.8)), c.pinned ?? false,
          sessionId ?? null, c.validTo ?? null, v ? vectorLiteral(v) : null,
        ],
      );
      const id = r.rows[0].id;
      if (outdated) {
        await client.query(
          'UPDATE memory_facts SET superseded_by = $1, valid_to = now() WHERE id = $2 AND superseded_by IS NULL',
          [id, outdated.id],
        );
      }
      return id;
    });

    if (outdated) stats.superseded++;
    else stats.added++;

    // keep the in-memory copy current so two candidates in the same batch resolve against
    // each other, not just against the database
    existing.push({
      id: inserted, kind: c.kind, subject: c.subject, content: c.content,
      confidence: c.confidence ?? 0.8, pinned: false, valid_from: new Date().toISOString(),
      valid_to: c.validTo ?? null, superseded_by: null, last_confirmed_at: new Date().toISOString(),
      use_count: 0, useful_count: 0, embedding: v ? vectorLiteral(v) : null,
    });
  }

  return stats;
}

/** The user said it explicitly: pinned, certain, never decays into the verification queue. */
export async function pinFact(userId: number, factId: number, pinned: boolean): Promise<void> {
  await q('UPDATE memory_facts SET pinned = $1 WHERE id = $2 AND user_id = $3', [pinned, factId, userId]);
}

/**
 * "Forget that."
 *
 * Closes the fact instead of deleting it: the row stays for the export and for the
 * "why do you think that" answer, but nothing will retrieve it again. Actual erasure is a
 * separate, explicit endpoint.
 */
export async function forgetFact(userId: number, factId: number): Promise<void> {
  await q(
    `UPDATE memory_facts SET valid_to = now()
      WHERE id = $1 AND user_id = $2 AND (valid_to IS NULL OR valid_to > now())`,
    [factId, userId],
  );
}

export async function editFact(userId: number, factId: number, content: string): Promise<void> {
  const [v] = await embed(userId, [content]);
  await q(
    `UPDATE memory_facts
        SET content = $1, embedding = $2, confidence = 1, last_confirmed_at = now(), pinned = true
      WHERE id = $3 AND user_id = $4`,
    [content.slice(0, 400), v ? vectorLiteral(v) : null, factId, userId],
  );
}

/**
 * A correction made in conversation (the `memory_edit` tool): a new fact replaces the old one,
 * which keeps its row with an end date and a pointer to its successor.
 *
 * Unlike `editFact` — the person fixing a typo in the memory panel — this keeps the history:
 * "you used to think X" survives a model's edit. Null when the id is not a live fact of this
 * user or the new text is refused.
 */
export async function supersedeFact(
  userId: number,
  factId: number,
  content: string,
  sessionId?: number | null,
): Promise<number | null> {
  const text = content.trim();
  if (!text || text.length > 400 || looksSecret(text)) return null;
  const old = await one<{ kind: FactKind; subject: string }>(
    `SELECT kind, subject FROM memory_facts
      WHERE id = $1 AND user_id = $2 AND superseded_by IS NULL AND (valid_to IS NULL OR valid_to > now())`,
    [factId, userId],
  );
  if (!old) return null;
  const [v] = await embed(userId, [`${old.subject}: ${text}`]);
  return tx(async (c) => {
    const r = await c.query<{ id: number }>(
      `INSERT INTO memory_facts (user_id, kind, subject, content, confidence, source_session_id, embedding)
       VALUES ($1,$2,$3,$4,1,$5,$6) RETURNING id`,
      [userId, old.kind, old.subject, text, sessionId ?? null, v ? vectorLiteral(v) : null],
    );
    const id = r.rows[0].id;
    // the guard repeats the liveness check: a parallel edit of the same fact must not leave two heirs
    const closed = await c.query(
      `UPDATE memory_facts SET superseded_by = $1, valid_to = now()
        WHERE id = $2 AND user_id = $3 AND superseded_by IS NULL`,
      [id, factId, userId],
    );
    if (!closed.rowCount) throw new Error('fact was superseded concurrently');
    return id;
  }).catch((e: Error) => {
    if (e.message === 'fact was superseded concurrently') return null;
    throw e;
  });
}

/** true when the id is a live fact of this user — the tools check before acting on a model's id */
export async function ownsLiveFact(userId: number, factId: number): Promise<boolean> {
  const r = await one(
    `SELECT 1 FROM memory_facts
      WHERE id = $1 AND user_id = $2 AND superseded_by IS NULL AND (valid_to IS NULL OR valid_to > now())`,
    [factId, userId],
  );
  return !!r;
}

/**
 * Facts worth checking with the user.
 *
 * Confidence decays at a rate that depends on the kind — a name does not go stale, what
 * someone is working on this month does. Once the decayed value drops far enough, the
 * honest move is to ask rather than to keep asserting it. Identity and boundaries are
 * excluded: re-litigating "what should I not bring up" is worse than trusting the old
 * answer.
 */
export async function factsToVerify(userId: number, limit = 1): Promise<FactRow[]> {
  return q<FactRow>(
    `SELECT f.id, f.kind, f.subject, f.content, f.confidence, f.pinned, f.valid_from, f.valid_to,
            f.superseded_by, f.last_confirmed_at, f.use_count, f.useful_count
       FROM memory_facts f
       JOIN memory_half_life h ON h.kind = f.kind
      WHERE f.user_id = $1
        AND f.superseded_by IS NULL
        AND (f.valid_to IS NULL OR f.valid_to > now())
        AND NOT f.pinned
        AND f.kind IN ('project','preference','relation')
        AND f.last_confirmed_at < now() - interval '60 days'
        AND f.confidence * exp(-ln(2) * extract(epoch FROM now() - f.last_confirmed_at) / 86400 / h.days) < 0.45
      ORDER BY f.last_confirmed_at
      LIMIT $2`,
    [userId, limit],
  );
}

/** Something the user confirmed in conversation: full confidence, clock reset. */
export async function confirmFact(userId: number, factId: number): Promise<void> {
  await q(
    'UPDATE memory_facts SET confidence = 1, last_confirmed_at = now() WHERE id = $1 AND user_id = $2',
    [factId, userId],
  );
}
