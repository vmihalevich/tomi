import { q, one } from '../db/pool.js';
import { callProvider, ProviderError, redactSecrets } from '../ai/providers.js';
import { embed, vectorLiteral } from '../ai/embeddings.js';
import {
  modelForUser, reserve, settle, refillIfDue, OutOfCredits, RateLimited,
} from '../billing.js';
import { log } from '../log.js';

/**
 * Session summaries: what makes a conversation three weeks ago something Tomi can bring up.
 *
 * Facts answer "what is true about this person"; a summary answers "what did we talk about
 * last time, and how did it end". Both are needed for continuity, and only the second one
 * can carry "you were nervous about the exam on Friday".
 *
 * Written once per session, when it closes (closeIdleSessions) or on request, through one
 * code path, billed as kind 'summary' with reserve → call → settle like every other call.
 */

export const SUMMARY_SYSTEM = [
  'You write a short memory of one conversation between a companion called Tomi and its user,',
  'so that Tomi can naturally refer back to it next time.',
  'Write 2-4 plain sentences, no bullet points, no markdown, no quotes, in the language the user speaks.',
  'Cover: what was discussed, how the user seemed to feel, and anything left open',
  '(a plan, a worry, something Tomi promised or should ask about later).',
  'Refer to the user as "the user" or by name if they gave one. Leave out small talk,',
  'greetings and anything a person would call a secret (passwords, card numbers, addresses).',
].join(' ');

/** Fewer user turns than this and there is nothing worth summarising. */
export const MIN_SUMMARY_USER_TURNS = 4;
const MAX_TRANSCRIPT_CHARS = 20_000;
const MAX_SUMMARY_CHARS = 1_200;

export type SummaryOutcome =
  | { ok: true; summary: string }
  | { ok: false; reason: 'memory_mode'; mode: string }
  | { ok: false; reason: 'already' | 'empty' | 'too_short' }
  | { ok: false; reason: 'rate_limited'; retryAfter: number }
  | { ok: false; reason: 'out_of_credits'; balance: number }
  | { ok: false; reason: 'provider'; publicMessage: string };

/** Model output → stored text: no fences, no wrapping quotes, bounded. */
export function cleanSummary(raw: string): string {
  let s = raw.trim().replace(/^```[a-z]*\s*/i, '').replace(/```$/, '').trim();
  if (/^["«“].*["»”]$/s.test(s)) s = s.slice(1, -1).trim();
  s = s.replace(/\s+/g, ' ');
  if (s.length <= MAX_SUMMARY_CHARS) return s;
  const cut = s.slice(0, MAX_SUMMARY_CHARS);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (stop > MAX_SUMMARY_CHARS * 0.5 ? cut.slice(0, stop + 1) : cut).trim();
}

/**
 * Summarise one session. Never throws for anything a caller can act on — every refusal is a
 * value — so the route can map it to a status and the idle sweeper can log it and move on.
 *
 * `minUserTurns` is 0 for an explicit request (the person asked) and MIN_SUMMARY_USER_TURNS
 * for the automatic one.
 */
export async function summarizeSession(
  userId: number,
  sessionId: number,
  opts: { minUserTurns?: number; requestId?: string | null } = {},
): Promise<SummaryOutcome> {
  const mode = await one<{ memory_mode: string }>('SELECT memory_mode FROM users WHERE id = $1', [userId]);
  if (!mode || mode.memory_mode === 'off' || mode.memory_mode === 'important') {
    return { ok: false, reason: 'memory_mode', mode: mode?.memory_mode ?? 'unknown' };
  }

  // a session is summarised once; re-running it is just a way to burn tokens
  const already = await one('SELECT 1 FROM summaries WHERE session_id = $1 AND user_id = $2', [sessionId, userId]);
  if (already) return { ok: false, reason: 'already' };

  const msgs = await q<{ role: string; content: string }>(
    `SELECT m.role, m.content FROM messages m
       JOIN sessions s ON s.id = m.session_id
      WHERE m.session_id = $1 AND s.user_id = $2
      ORDER BY m.id`,
    [sessionId, userId],
  );
  if (!msgs.length) return { ok: false, reason: 'empty' };
  if (msgs.filter((m) => m.role === 'user').length < (opts.minUserTurns ?? 0)) {
    return { ok: false, reason: 'too_short' };
  }

  await refillIfDue(userId);
  const model = await modelForUser(userId);
  // the tail, not the head: how a conversation ended is what the next one picks up from
  const messages = [
    { role: 'user' as const, content: msgs.map((m) => `${m.role}: ${m.content}`).join('\n').slice(-MAX_TRANSCRIPT_CHARS) },
  ];

  let held;
  try {
    held = await reserve({
      userId, model, system: SUMMARY_SYSTEM, messages, kind: 'summary',
      requestId: opts.requestId ?? null, sessionId,
    });
  } catch (e) {
    if (e instanceof RateLimited) return { ok: false, reason: 'rate_limited', retryAfter: e.retryAfter };
    if (e instanceof OutOfCredits) return { ok: false, reason: 'out_of_credits', balance: e.balance };
    throw e;
  }

  const started = Date.now();
  let raw: string;
  try {
    const r = await callProvider({
      provider: model.provider,
      modelId: model.model_id,
      system: SUMMARY_SYSTEM,
      messages,
      temperature: 0.3,
      maxTokens: model.max_output_tokens,
      charsPerToken: model.chars_per_token,
      paramStyle: model.param_style,
      reasoning: model.reasoning_floor,
    });
    await settle({
      userId, res: held,
      use: { in: r.inTokens, out: r.outTokens, cacheRead: r.cacheReadTokens, cacheWrite: r.cacheWriteTokens,
        providerCostMicros: r.providerCostMicros },
      estimated: r.estimated, ok: true, latencyMs: Date.now() - started,
    });
    raw = r.raw;
  } catch (e) {
    const err = e as Error;
    await settle({
      userId, res: held, use: { in: 0, out: 0 }, estimated: false,
      ok: false, error: redactSecrets(err.message).slice(0, 500), latencyMs: Date.now() - started,
    });
    log.warn('summary call failed', { user: userId, session: sessionId, err: redactSecrets(err.message) });
    return {
      ok: false, reason: 'provider',
      publicMessage: e instanceof ProviderError ? e.publicMessage : 'the model is unavailable right now',
    };
  }

  const summary = cleanSummary(raw);
  if (!summary) return { ok: false, reason: 'empty' };

  // Paid for already, so it is stored even if the vector is not: full-text search still
  // finds it, and a summary lost to an embedding hiccup would be money spent for nothing.
  let vector: string | null = null;
  try {
    const [v] = await embed(userId, [summary]);
    vector = v ? vectorLiteral(v) : null;
  } catch (e) {
    log.warn('summary embedding failed', { user: userId, session: sessionId, err: (e as Error).message });
  }

  // the unique index is what settles two concurrent summarisers, not the check above
  await q(
    `INSERT INTO summaries (user_id, session_id, content, embedding) VALUES ($1,$2,$3,$4)
     ON CONFLICT (session_id) WHERE session_id IS NOT NULL DO NOTHING`,
    [userId, sessionId, summary, vector],
  );
  return { ok: true, summary };
}

/**
 * The automatic summary on close: only for sessions with something in them, and never an exception — a failed summary must not keep a session open.
 */
export async function summarizeOnClose(userId: number, sessionId: number): Promise<SummaryOutcome | null> {
  try {
    const out = await summarizeSession(userId, sessionId, { minUserTurns: MIN_SUMMARY_USER_TURNS });
    if (out.ok) log.info('session summarised', { user: userId, session: sessionId });
    else if (out.reason !== 'too_short' && out.reason !== 'memory_mode') {
      log.info('session not summarised', { user: userId, session: sessionId, reason: out.reason });
    }
    return out;
  } catch (e) {
    log.warn('summary on close failed', { user: userId, session: sessionId, err: (e as Error).message });
    return null;
  }
}

export interface SummaryRow {
  session_id: number | null;
  content: string;
  /** when the conversation ended, or when the summary was written if that is unknown */
  at: string;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

/** The latest summaries, newest first, for the prompt's "previous conversations". */
export async function recentSummaries(
  userId: number,
  limit = 3,
  excludeSessionId: number | null = null,
): Promise<SummaryRow[]> {
  const rows = await q<{ session_id: number | null; content: string; at: unknown }>(
    `SELECT s.session_id, s.content, COALESCE(x.ended_at, s.created_at) AS at
       FROM summaries s LEFT JOIN sessions x ON x.id = s.session_id
      WHERE s.user_id = $1 AND s.session_id IS DISTINCT FROM $2
      ORDER BY s.id DESC LIMIT $3`,
    [userId, excludeSessionId, limit],
  );
  return rows.map((r) => ({ session_id: r.session_id, content: r.content, at: iso(r.at) }));
}

/**
 * Search past conversations by their summaries: full text, plus vector similarity when an
 * embedding is available, fused by rank the same way recall.ts fuses facts.
 */
export async function searchSummaries(userId: number, query: string, limit = 5): Promise<SummaryRow[]> {
  const text = query.trim().slice(0, 500);
  if (!text) return [];
  let vec: number[] | null = null;
  try {
    [vec] = await embed(userId, [text]);
  } catch {
    vec = null;
  }

  const vecCte = vec
    ? `vec AS (SELECT id, row_number() OVER (ORDER BY embedding <=> $3::vector) AS rank
                 FROM summaries WHERE user_id = $1 AND embedding IS NOT NULL
                ORDER BY embedding <=> $3::vector LIMIT 20),`
    : `vec AS (SELECT NULL::bigint AS id, NULL::bigint AS rank WHERE false),`;
  const params: unknown[] = vec ? [userId, text, vectorLiteral(vec), limit] : [userId, text, limit];

  const rows = await q<{ session_id: number | null; content: string; at: unknown }>(
    `WITH ${vecCte}
     fts AS (
       SELECT s.id, row_number() OVER (ORDER BY ts_rank_cd(s.tsv, qq.q) DESC) AS rank
         FROM summaries s,
              (SELECT replace(plainto_tsquery('simple', $2)::text, '&', '|')::tsquery AS q) qq
        WHERE s.user_id = $1 AND s.tsv @@ qq.q
        ORDER BY ts_rank_cd(s.tsv, qq.q) DESC LIMIT 20
     )
     SELECT s.session_id, s.content, COALESCE(x.ended_at, s.created_at) AS at
       FROM summaries s
       LEFT JOIN sessions x ON x.id = s.session_id
       LEFT JOIN vec v ON v.id = s.id
       LEFT JOIN fts t ON t.id = s.id
      WHERE s.user_id = $1 AND (v.id IS NOT NULL OR t.id IS NOT NULL)
      ORDER BY COALESCE(1.0 / (60 + v.rank), 0) + COALESCE(1.0 / (60 + t.rank), 0) DESC, s.id DESC
      LIMIT ${vec ? '$4' : '$3'}`,
    params,
  );
  return rows.map((r) => ({ session_id: r.session_id, content: r.content, at: iso(r.at) }));
}
