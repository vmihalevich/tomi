import { q, one, tx } from './db/pool.js';
import { LOCK_NS } from './db/locks.js';
import { config } from './config.js';
import { log } from './log.js';
import { promptChars, estimateTokens } from './ai/tokens.js';

export interface ModelRow {
  id: number;
  provider: string;
  model_id: string;
  label: string;
  price_in_micros_per_mtok: number;
  price_out_micros_per_mtok: number;
  price_cache_read_micros_per_mtok: number;
  price_cache_write_micros_per_mtok: number;
  max_output_tokens: number;
  /** NUMERIC — pg hands it over as a string; always read it through estimateTokens */
  chars_per_token: number | string;
  enabled: boolean;
  is_default: boolean;
  /** what a priced unit is for this row: mtok | minute | mchar | second */
  unit?: string;
  /** OpenAI-compatible API root; null = api.openai.com */
  base_url?: string | null;
  /** provider-imposed floor per request, in this row's unit (Groq bills 10s minimum) */
  min_billed_units?: number;
  /** comma-separated voice names this row accepts, default first; null = pass-through */
  voices?: string | null;
  /** which chat-parameter dialect this model speaks: 'classic' | 'reasoning' (see 018) */
  param_style?: string;
  /** lowest reasoning setting the model accepts, in its dialect; null = off (see 025) */
  reasoning_floor?: string | null;
  /** chat rows: reads images (031) */
  vision?: boolean;
}

/**
 * What a call consumed. Cache reads and writes are separate axes because they are
 * separately priced — a read is a fraction of the input price, a write is a premium on it.
 */
export interface TokenUse {
  in: number;
  out: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** the provider's own figure for the call, if it reports one — compared with ours, not charged */
  providerCostMicros?: number;
}

/**
 * Nothing on this server can answer a conversation right now — every chat model is
 * switched off, or the last enabled one was just disabled.
 *
 * A distinct type because the routes have to tell it apart from a bug: it used to escape as
 * a plain Error from outside the request's try block, reach the express error handler, and
 * answer every user "internal error" for what is an owner turning a toggle off.
 */
export class NoModelAvailable extends Error {
  constructor() {
    super('no enabled chat model — set one in the admin panel');
  }
}

/**
 * Which model answers this user. The client has no say in this per request: `/api/chat`
 * refuses to read `model` from a body.
 *
 * The user's own pick while it is still an enabled chat row, otherwise the global default, so
 * an admin toggle demotes the pick rather than failing the turn.
 */
export async function modelForUser(userId: number): Promise<ModelRow> {
  const picked = await one<ModelRow>(
    `SELECT m.* FROM users u JOIN models m ON m.id = u.preferred_model_pk
      WHERE u.id = $1 AND m.enabled AND m.kind = 'chat'`,
    [userId],
  );
  if (picked) return picked;

  // `kind` matters: embedding, speech and chat rows each have their own default.
  const d = await one<ModelRow>(`SELECT * FROM models WHERE is_default AND enabled AND kind = 'chat'`);
  if (!d) throw new NoModelAvailable();
  return d;
}

export interface OfferedModel {
  id: number;
  label: string;
  provider: string;
  /** true for the row that will answer the next turn, picked or the default */
  selected: boolean;
}

/** Every enabled chat model, cheapest first. Disabled rows never appear: picking one would silently demote. */
export async function modelsForUser(userId: number): Promise<OfferedModel[]> {
  const current = await modelForUser(userId).catch((e: unknown) => {
    if (e instanceof NoModelAvailable) return null;
    throw e;
  });
  const rows = await q<{ id: number; label: string; provider: string }>(
    `SELECT id, label, provider FROM models
      WHERE enabled AND kind = 'chat'
      ORDER BY price_in_micros_per_mtok, id`,
  );
  return rows.map((r) => ({ ...r, selected: r.id === current?.id }));
}

/**
 * Record which model this user wants, validated here once, which is why the chat endpoint
 * never looks at a model name from a client. `null` hands the user back to the default.
 * Returns false when the id is not an enabled chat model.
 */
export async function selectModel(userId: number, modelPk: number | null): Promise<boolean> {
  if (modelPk === null) {
    await q('UPDATE users SET preferred_model_pk = NULL WHERE id = $1', [userId]);
    return true;
  }
  const r = await q<{ id: number }>(
    `UPDATE users SET preferred_model_pk = $2
      WHERE id = $1
        AND EXISTS (SELECT 1 FROM models m WHERE m.id = $2 AND m.enabled AND m.kind = 'chat')
      RETURNING id`,
    [userId, modelPk],
  );
  return r.length === 1;
}

/** The model that turns text into vectors. Same table, same prices, different unit. */
export async function embeddingModel(): Promise<ModelRow> {
  const m = await one<ModelRow>(`SELECT * FROM models WHERE is_default AND enabled AND kind = 'embedding'`);
  if (!m) throw new Error('no enabled embedding model — set one in the admin panel');
  return m;
}

/**
 * Cost in micro-dollars. Integer arithmetic all the way: no float ever touches money.
 *
 * The four products are summed before the single division, rather than each being rounded
 * and the roundings added. Same result on round numbers, but it cannot accumulate four
 * half-micro errors on awkward ones. The numerator stays far below 2^53: a million tokens
 * at a hundred dollars per million is 1e14, and there are four such terms.
 */
export function costMicros(m: ModelRow, u: TokenUse): number {
  const micros =
    u.in * m.price_in_micros_per_mtok +
    u.out * m.price_out_micros_per_mtok +
    (u.cacheRead ?? 0) * m.price_cache_read_micros_per_mtok +
    (u.cacheWrite ?? 0) * m.price_cache_write_micros_per_mtok;
  return Math.round(micros / 1_000_000);
}

/**
 * Worst case this call could cost, used as the reservation.
 *
 * Input is estimated from the text we are about to send, at the model's own characters-per-
 * token ratio (`models.chars_per_token`, 2.0 by default — three was an English-only
 * assumption that under-reserved every Russian conversation). Output is assumed to hit the
 * model's ceiling. Overshooting is fine: whatever isn't spent is refunded within the
 * second. Undershooting is not fine, which is why the input side is priced at the
 * cache-write rate when that is dearer — on a cache miss the whole prefix is written, and a
 * write costs more than a plain input token.
 *
 * The `system` and `messages` handed in must be the *final* assembled prompt, including
 * anything the server injects. Estimating from what the client sent and then adding
 * server-side memory to the real call would reserve less than the call can cost.
 */
export function worstCaseMicros(
  m: ModelRow,
  system: string,
  messages: { content: string }[],
  /** for calls whose input is not text — STT estimates tokens from audio duration */
  inTokensOverride?: number,
  /** a tool turn is several calls, each allowed the full output ceiling */
  outTokensOverride?: number,
): number {
  const inTokens = inTokensOverride ?? estimateTokens(promptChars(system, messages), m.chars_per_token);
  const outTokens = outTokensOverride ?? m.max_output_tokens;
  const worstInPrice = Math.max(m.price_in_micros_per_mtok, m.price_cache_write_micros_per_mtok);
  const micros = inTokens * worstInPrice + outTokens * m.price_out_micros_per_mtok;
  return Math.round(micros / 1_000_000);
}

export interface Limits {
  monthly_credits_micros: number;
  rpm_limit: number;
  rpd_limit: number;
}

/** The one row of `usage_limits`: the same allowance and rate limits for every account. */
export async function limits(): Promise<Limits> {
  const l = await one<Limits>('SELECT monthly_credits_micros, rpm_limit, rpd_limit FROM usage_limits');
  if (!l) throw new Error('usage_limits row missing');
  return { ...l, monthly_credits_micros: Number(l.monthly_credits_micros) };
}

export interface Balance extends Limits {
  /** trusted account: no balance check, no rate limit */
  unlimited: boolean;
  credits_micros: number;
}

export async function balanceOf(userId: number): Promise<Balance> {
  const b = await one<Balance>(
    `SELECT u.unlimited, u.credits_micros, l.monthly_credits_micros, l.rpm_limit, l.rpd_limit
       FROM users u CROSS JOIN usage_limits l
      WHERE u.id = $1`,
    [userId],
  );
  if (!b) throw new Error('user not found');
  return b;
}

/**
 * The month's ceiling is spent.
 *
 * `resetsAt` travels with the error because that is the only honest thing to tell someone
 * who has just been refused: the balance is not "gone", it comes back on the first of the
 * month. Computing it in the route instead would be a second round trip on the one path
 * where the user is already being told no.
 */
export class OutOfCredits extends Error {
  constructor(readonly balance: number, readonly resetsAt: string) {
    super('monthly limit reached');
  }
}

export class RateLimited extends Error {
  constructor(readonly retryAfter: number) {
    super('rate limit reached');
  }
}

/** A per-kind daily ceiling (`reserve({cap})`) is full. */
export class DailyCapReached extends Error {
  constructor(readonly kind: string, readonly max: number) {
    super(`daily ${kind} limit reached`);
  }
}

/** First moment of the next month, when refillIfDue tops the balance back up. */
export async function nextRefillAt(): Promise<string> {
  const r = await one<{ at: Date }>(`SELECT date_trunc('month', now()) + interval '1 month' AS at`);
  return (r?.at ?? new Date()).toISOString();
}

export type UsageKind = 'chat' | 'summary' | 'extract' | 'embed' | 'tts' | 'stt' | 'initiative';

/**
 * Kinds a person waits on. Only these count toward rpm/rpd: background calls
 * (embeddings, extraction, summaries) eating that window would refuse the very extraction
 * that keeps memory, once the user talks fast enough.
 */
export const USER_FACING_KINDS: UsageKind[] = ['chat', 'initiative', 'stt', 'tts'];
/** Background kinds get their own window, this many times the limits, counting only themselves. */
export const BACKGROUND_RATE_FACTOR = 3;

export interface Reservation {
  usageId: number;
  reserved: number;
  model: ModelRow;
  unlimited: boolean;
  /** with `cap`: rows of that kind still allowed in the rolling day after this one */
  capLeft?: number;
}

/**
 * Atomically: check the rate limit, take the worst-case cost off the balance, and drop a
 * `pending` row into the audit trail — all in one transaction, all under a per-user lock.
 *
 * The advisory lock serialises a single user's concurrent requests. Without it, two
 * requests could both pass the rate-limit count before either had inserted its row.
 * It costs nothing when there is no contention, and it is per-user, so users don't block
 * each other.
 */
export async function reserve(args: {
  userId: number;
  model: ModelRow;
  system: string;
  messages: { content: string }[];
  kind?: UsageKind;
  /** worst-case input tokens for non-text inputs (audio) or a multi-call tool turn */
  worstInTokens?: number;
  /** worst-case output tokens; a tool turn reserves every step's ceiling (ai/tool-loop.ts) */
  worstOutTokens?: number;
  /** ties the spend to a line in the log and to the conversation it belonged to */
  requestId?: string | null;
  sessionId?: number | null;
  /**
   * At most `max` rows of this reservation's kind per rolling day, failed calls not counted.
   * Counted under the same lock as the insert, so parallel requests cannot all read the last free slot.
   */
  cap?: { max: number };
}): Promise<Reservation> {
  const worst = worstCaseMicros(args.model, args.system, args.messages, args.worstInTokens, args.worstOutTokens);
  const kind = args.kind ?? 'chat';
  const facing = USER_FACING_KINDS.includes(kind);

  // After the lock, one statement reads every check and one makes every write: each round trip
  // to the database sits in front of the reply.
  return tx(async (c) => {
    // its own statement: the reads below must take their snapshot after the lock is held
    await c.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK_NS.user, args.userId]);

    // pending rows are counted too, so in-flight calls fill the window
    const b = await c.query<Balance & { resets_at: Date; last_min: number; last_day: number; cap_used: number }>(
      `SELECT u.unlimited, l.rpm_limit, l.rpd_limit, u.credits_micros,
              date_trunc('month', now()) + interval '1 month' AS resets_at,
              w.last_min, w.last_day, w.cap_used
         FROM users u CROSS JOIN usage_limits l,
         LATERAL (
           SELECT count(*) FILTER (WHERE e.created_at > now() - interval '1 minute'
                                     AND (e.kind = ANY($2::text[])) = $3)::int AS last_min,
                  count(*) FILTER (WHERE (e.kind = ANY($2::text[])) = $3)::int AS last_day,
                  count(*) FILTER (WHERE e.kind = $4 AND e.ok)::int AS cap_used
             FROM usage_events e
            WHERE e.user_id = u.id AND e.created_at > now() - interval '1 day'
         ) w
        WHERE u.id = $1`,
      [args.userId, USER_FACING_KINDS, facing, kind],
    );
    const bal = b.rows[0];
    if (!bal) throw new Error('user not found');

    let capLeft: number | undefined;
    if (args.cap) {
      const used = Number(bal.cap_used);
      if (used >= args.cap.max) throw new DailyCapReached(kind, args.cap.max);
      capLeft = args.cap.max - used - 1;
    }

    if (!bal.unlimited) {
      const scale = facing ? 1 : BACKGROUND_RATE_FACTOR;
      if (Number(bal.last_min) >= bal.rpm_limit * scale) throw new RateLimited(60);
      if (Number(bal.last_day) >= bal.rpd_limit * scale) throw new RateLimited(3600);
    }

    // The debit's WHERE clause is the whole defence: it either succeeds atomically or refuses,
    // and the two inserts read from it, so a refused debit writes nothing.
    const u = await c.query<{ id: number }>(
      `WITH debit AS (
         UPDATE users SET credits_micros = credits_micros - $6::bigint
          WHERE id = $1::int AND NOT $9::boolean AND credits_micros >= $6::bigint
          RETURNING id
       ), go AS (
         SELECT 1 WHERE $9::boolean OR EXISTS (SELECT 1 FROM debit)
       ), ev AS (
         INSERT INTO usage_events
           (user_id, model_pk, provider, model_id, kind, pending, reserved_micros, cost_micros,
            request_id, session_id)
         SELECT $1, $2::int, $3::text, $4::text, $5::text, true, $6, 0, $7::text, $8::bigint FROM go
         RETURNING id
       ), ledger AS (
         INSERT INTO credit_events (user_id, delta_micros, reason, usage_id)
         SELECT $1, -($6::bigint), 'usage', ev.id FROM ev WHERE NOT $9::boolean
       )
       SELECT id FROM ev`,
      [
        args.userId, args.model.id, args.model.provider, args.model.model_id, kind, worst,
        args.requestId ?? null, args.sessionId ?? null, bal.unlimited,
      ],
    );
    if (!u.rowCount) throw new OutOfCredits(bal.credits_micros, new Date(bal.resets_at).toISOString());

    return { usageId: u.rows[0].id, reserved: worst, model: args.model, unlimited: bal.unlimited, capLeft };
  });
}

/**
 * Close a reservation with what the call actually cost, and hand back the difference.
 *
 * The cost is whatever `use` says, `ok` or not. Every single-call failure passes zero use, so
 * it costs nothing and the whole reservation comes back; a tool turn that dies on its last
 * step passes the steps the provider already billed us for, and those are not free.
 */
export async function settle(args: {
  userId: number;
  res: Reservation;
  use: TokenUse;
  estimated: boolean;
  ok: boolean;
  error?: string | null;
  latencyMs: number;
}): Promise<{ cost: number; remaining: number }> {
  const cost = costMicros(args.res.model, args.use);
  const refund = args.res.reserved - cost;

  return tx(async (c) => {
    const upd = await c.query(
      `UPDATE usage_events
          SET pending = false, in_tokens = $1, out_tokens = $2, cost_micros = $3,
              estimated = $4, ok = $5, error = $6, latency_ms = $7,
              cache_read_tokens = $9, cache_write_tokens = $10, provider_cost_micros = $11
        WHERE id = $8 AND pending`,
      [
        args.use.in, args.use.out, cost, args.estimated, args.ok, args.error ?? null,
        args.latencyMs, args.res.usageId, args.use.cacheRead ?? 0, args.use.cacheWrite ?? 0,
        args.use.providerCostMicros == null ? null : Math.round(args.use.providerCostMicros),
      ],
    );
    // the sweeper already refunded this one — don't refund twice
    if (!upd.rowCount) {
      const b = await c.query<{ credits_micros: number }>('SELECT credits_micros FROM users WHERE id = $1', [args.userId]);
      return { cost, remaining: b.rows[0]?.credits_micros ?? 0 };
    }

    if (args.res.unlimited || refund === 0) {
      const b = await c.query<{ credits_micros: number }>('SELECT credits_micros FROM users WHERE id = $1', [args.userId]);
      return { cost, remaining: b.rows[0]?.credits_micros ?? 0 };
    }

    // GREATEST(0, …) and the ledger writes what actually moved, not what we asked to move.
    //
    // A refund is normally positive. It goes negative when the call cost more than was
    // reserved — an under-estimated prompt. The old statement handed that straight to the
    // non-negative CHECK, which aborted the transaction; the caller's error path then
    // settled the still-pending row as a failure and refunded the entire reservation, so a
    // completed, paid-for call became free. Clamping keeps the balance honest at zero and
    // keeps the call settled.
    //
    // The ledger gets the applied delta, never the requested one: the ledger is the source
    // of truth for the balance, and a ledger that disagrees with the balance is worse than
    // either being wrong on its own.
    const r = await c.query<{ before: number; after: number }>(
      `WITH old AS (SELECT credits_micros AS before FROM users WHERE id = $2 FOR UPDATE)
       UPDATE users SET credits_micros = GREATEST(0, credits_micros + $1)
         FROM old WHERE users.id = $2
       RETURNING old.before AS before, users.credits_micros AS after`,
      [refund, args.userId],
    );
    const applied = r.rows[0].after - r.rows[0].before;
    await c.query(
      `INSERT INTO credit_events (user_id, delta_micros, reason, usage_id) VALUES ($1,$2,'usage',$3)`,
      [args.userId, applied, args.res.usageId],
    );
    if (applied !== refund) {
      // the reservation was too small for the call: chars_per_token for this model is
      // optimistic and should be lowered. Silent here would mean quietly eating the gap.
      log.warn('reservation short of actual cost', {
        usage_id: args.res.usageId, user: args.userId, model: args.res.model.model_id,
        reserved: args.res.reserved, cost, shortfall: refund - applied,
      });
    }
    return { cost, remaining: r.rows[0].after };
  });
}

/**
 * How old a pending reservation has to be before it counts as abandoned.
 *
 * A whole chat turn — every step of a tool loop included — runs inside one providerTimeoutMs
 * budget (ai/tool-loop.ts TURN_BUDGET_MS), and the 30 s on top covers tool handlers, settle
 * and persist. Raise the turn budget without raising this and live turns get refunded
 * mid-flight, and settle then finds nothing pending and charges nothing.
 */
export const RESERVATION_STALE_MS = config.providerTimeoutMs + 30_000;

/**
 * A process that dies mid-call leaves credits reserved forever. Refund anything still
 * pending after the timeout — the provider call cannot outlive it.
 */
export async function sweepStaleReservations(): Promise<number> {
  const stale = await q<{ id: number; user_id: number; reserved_micros: number; unlimited: boolean }>(
    `SELECT e.id, e.user_id, e.reserved_micros, u.unlimited
       FROM usage_events e
       JOIN users u ON u.id = e.user_id
      WHERE e.pending AND e.created_at < now() - ($1 || ' milliseconds')::interval`,
    [RESERVATION_STALE_MS],
  );

  for (const s of stale) {
    await tx(async (c) => {
      const upd = await c.query(
        `UPDATE usage_events SET pending = false, ok = false, error = 'abandoned — process died mid-call'
          WHERE id = $1 AND pending`,
        [s.id],
      );
      if (!upd.rowCount || s.unlimited || !s.reserved_micros) return;
      await c.query('UPDATE users SET credits_micros = credits_micros + $1 WHERE id = $2', [
        s.reserved_micros,
        s.user_id,
      ]);
      await c.query(
        `INSERT INTO credit_events (user_id, delta_micros, reason, usage_id, note)
         VALUES ($1,$2,'usage',$3,'refund: abandoned reservation')`,
        [s.user_id, s.reserved_micros, s.id],
      );
    });
  }
  if (stale.length) console.warn(`swept ${stale.length} abandoned reservation(s)`);
  return stale.length;
}

export async function grantCredits(args: {
  userId: number;
  micros: number;
  reason: 'signup' | 'refill' | 'admin_grant' | 'admin_deduct';
  actorId?: number;
  note?: string;
}): Promise<number> {
  return tx(async (c) => {
    // A negative grant must not push the balance below zero — the CHECK would reject it.
    // The ledger then records what actually moved, not what was asked for: deducting 500
    // from a balance of 100 moves 100. Writing -500 into the ledger while the balance drops
    // by 100 breaks the invariant that the ledger sums to the balance, permanently, and
    // that invariant is the only reason the balance can be trusted at all.
    const r = await c.query<{ before: number; after: number }>(
      `WITH old AS (SELECT credits_micros AS before FROM users WHERE id = $2 FOR UPDATE)
       UPDATE users SET credits_micros = GREATEST(0, credits_micros + $1)
         FROM old WHERE users.id = $2
       RETURNING old.before AS before, users.credits_micros AS after`,
      [args.micros, args.userId],
    );
    if (!r.rowCount) throw new Error('user not found');
    const applied = r.rows[0].after - r.rows[0].before;
    await c.query(
      'INSERT INTO credit_events (user_id, delta_micros, reason, actor_id, note) VALUES ($1,$2,$3,$4,$5)',
      [args.userId, applied, args.reason, args.actorId ?? null, args.note ?? null],
    );
    if (applied !== args.micros) {
      log.warn('credit change clamped at zero', {
        user: args.userId, reason: args.reason, requested: args.micros, applied,
      });
    }
    return r.rows[0].after;
  });
}

/**
 * Monthly top-up, applied lazily on first use of a new month rather than by a cron job —
 * one less moving part, and a user who never logs in costs nothing.
 *
 * It raises the balance **to** the monthly allowance, it does not add to it: an allowance
 * that accumulates is not a limit, and six quiet months would buy a seventh at six times the
 * spend. A balance already above it (an admin grant) is left alone: `GREATEST` never takes
 * anything away. Unlimited accounts have no balance to top up.
 */
export async function refillIfDue(userId: number): Promise<void> {
  const u = await one<{ due: boolean; amount: number }>(
    `SELECT (u.credits_refilled_at IS NULL
             OR u.credits_refilled_at < date_trunc('month', now())) AS due,
            l.monthly_credits_micros AS amount
       FROM users u CROSS JOIN usage_limits l
      WHERE u.id = $1 AND NOT u.unlimited`,
    [userId],
  );
  if (!u?.due || !Number(u.amount)) return;

  await tx(async (c) => {
    // re-check inside the transaction: two parallel requests must not both top up
    const r = await c.query<{ before: number; after: number }>(
      `WITH old AS (SELECT credits_micros AS before FROM users WHERE id = $2 FOR UPDATE)
       UPDATE users SET credits_micros = GREATEST(users.credits_micros, $1),
                        credits_refilled_at = now()
         FROM old
        WHERE users.id = $2
          AND (users.credits_refilled_at IS NULL
               OR users.credits_refilled_at < date_trunc('month', now()))
        RETURNING old.before AS before, users.credits_micros AS after`,
      [u.amount, userId],
    );
    if (!r.rowCount) return;
    // The ledger records what actually moved: raising 800000 to an allowance of 1000000
    // moves 200000, and a ledger that claimed the full figure would stop summing to the balance.
    const applied = r.rows[0].after - r.rows[0].before;
    if (applied === 0) return;
    await c.query(
      `INSERT INTO credit_events (user_id, delta_micros, reason) VALUES ($1,$2,'refill')`,
      [userId, applied],
    );
  });
}
