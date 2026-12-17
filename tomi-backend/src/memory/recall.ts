import { q } from '../db/pool.js';
import { embed, vectorLiteral } from '../ai/embeddings.js';
import type { FactRow } from './facts.js';
import type { PromptFact } from '../ai/prompt-user.js';

/**
 * Finding the handful of facts worth spending prompt space on.
 *
 * Two searches, fused. A vector search alone is bad at names, numbers and exact wording —
 * ask about "Барсик" and it happily returns three facts about cats that are not Барсик.
 * Full-text alone is bad at paraphrase: "什么时候放假" finds nothing stored as "holiday".
 * Reciprocal rank fusion combines the two orderings without needing their scores to be
 * comparable, which they are not.
 *
 * On top of the fused rank sit three multipliers, each answering a question ranking has to
 * answer and similarity cannot:
 *   * decayed confidence — how much do we still believe this?
 *   * usefulness — has this fact ever helped before?
 *   * recency of confirmation — was it reaffirmed lately?
 *
 * Identity, boundary and style facts skip the search entirely. There are a handful of them,
 * they are short, and they are what makes a reply feel like it is addressed to a person.
 * Making them compete for a slot with "likes their coffee black" would be a false economy.
 */

const RRF_K = 60;
const CANDIDATES = 40;
/** how many conversations may open with the same unfinished thread on offer */
const THREAD_OFFERS_MAX = 2;

export interface RecalledFact extends FactRow {
  score: number;
}

/**
 * How long a turn waits for the query's embedding before searching full-text only. An uncached
 * embedding is a paid round trip to another provider, and it sits in front of the reply; past
 * this budget the call still finishes (and is billed, and cached) in the background.
 */
export const EMBED_BUDGET_MS = 200;

export interface RecallOptions {
  /** false: full-text only, no embedding (small talk has nothing a vector would find) */
  vector?: boolean;
  embedBudgetMs?: number;
  /** already known whether this user has any embedded fact; undefined = look it up */
  hasEmbeddings?: boolean;
}

async function queryVector(userId: number, text: string, budgetMs: number, known?: boolean): Promise<number[] | null> {
  // nothing embedded to compare against (a new user, embeddings never configured): no call at all
  const any = known ?? (await q('SELECT 1 FROM memory_facts WHERE user_id = $1 AND embedding IS NOT NULL LIMIT 1', [userId])).length > 0;
  if (!any) return null;
  const call = embed(userId, [text]).then(([v]) => v, () => null);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), budgetMs); });
  try {
    return await Promise.race([call, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function recallFacts(
  userId: number,
  query: string,
  limit = 10,
  opts: RecallOptions = {},
): Promise<RecalledFact[]> {
  const text = query.trim().slice(0, 1000);
  if (!text) return [];

  const vec = opts.vector === false || opts.hasEmbeddings === false
    ? null
    : await queryVector(userId, text, opts.embedBudgetMs ?? EMBED_BUDGET_MS, opts.hasEmbeddings);

  // The vector half is assembled only when there is a vector to search with.
  //
  // Not a micro-optimisation: without an embedding — no key configured, no credits, the
  // provider down — the vector CTE would still have to be planned, and `embedding <=> NULL`
  // is not a query, it is an error. Leaving it out means memory degrades to full-text
  // search instead of failing, which is the difference between a worse answer and none.
  const vecCte = vec
    ? `vec AS (
         SELECT id, row_number() OVER (ORDER BY embedding <=> $3::vector) AS rank
           FROM memory_facts
          WHERE user_id = $1 AND superseded_by IS NULL
            AND (valid_to IS NULL OR valid_to > now())
            AND embedding IS NOT NULL
          ORDER BY embedding <=> $3::vector
          LIMIT ${CANDIDATES}
       ),`
    : `vec AS (SELECT NULL::bigint AS id, NULL::bigint AS rank WHERE false),`;

  // the parameter list has to match the SQL exactly: bind one Postgres does not reference
  // and it refuses the statement outright
  const params: unknown[] = vec ? [userId, text, vectorLiteral(vec), limit] : [userId, text, limit];
  const limitParam = vec ? '$4' : '$3';

  const rows = await q<RecalledFact>(
    `WITH ${vecCte}
     fts AS (
       -- Any of the words, not all of them.
       --
       -- plainto_tsquery joins terms with AND, which is right for a search box and wrong
       -- for this: the query here is a whole sentence somebody typed at a companion, so
       -- requiring every word to appear in a one-line fact means matching nothing, ever.
       -- The operators are swapped after parsing so the tokenizer still does the work.
       SELECT f.id, row_number() OVER (ORDER BY ts_rank_cd(f.tsv, qq.q) DESC) AS rank
         FROM memory_facts f,
              (SELECT replace(plainto_tsquery('simple', $2)::text, '&', '|')::tsquery AS q) qq
        WHERE f.user_id = $1 AND f.superseded_by IS NULL
          AND (f.valid_to IS NULL OR f.valid_to > now())
          AND f.tsv @@ qq.q
        ORDER BY ts_rank_cd(f.tsv, qq.q) DESC
        LIMIT ${CANDIDATES}
     )
     SELECT f.id, f.kind, f.subject, f.content, f.confidence, f.pinned, f.valid_from,
            f.valid_to, f.superseded_by, f.last_confirmed_at, f.use_count, f.useful_count,
            (COALESCE(1.0 / (${RRF_K} + v.rank), 0) + COALESCE(1.0 / (${RRF_K} + t.rank), 0))
              * (f.confidence * exp(-ln(2)
                  * extract(epoch FROM now() - f.last_confirmed_at) / 86400 / h.days))
              * (1 + ln(1 + f.useful_count)) AS score
       FROM memory_facts f
       JOIN memory_half_life h ON h.kind = f.kind
       LEFT JOIN vec v ON v.id = f.id
       LEFT JOIN fts t ON t.id = f.id
      WHERE f.user_id = $1 AND (v.id IS NOT NULL OR t.id IS NOT NULL)
      ORDER BY score DESC
      LIMIT ${limitParam}`,
    params,
  );

  return rows;
}

/**
 * Greetings, thanks and one-word acknowledgements, in the languages the app speaks most. Such a
 * turn gets no embedding: there is no meaning in "привет" to search by, only the session topic,
 * which full-text still finds. A miss here only costs an embedding, never a wrong answer.
 */
const PHATIC = new Set((
  'hi hii hey hello yo sup hiya morning evening night good gn gm ok okay k kk thanks thank you thx ty bye ' +
  'cya later yes no yeah yep yup nope sure cool nice great wow lol lmao haha hahaha hm hmm mm ah oh ' +
  'привет приветик прив здравствуй здравствуйте здрасте хай ку салют доброе утро добрый день вечер ' +
  'спокойной ночи пока спасибо спс благодарю ок окей ладно хорошо да нет ага угу неа круто класс ' +
  'супер понятно ясно норм хаха ахах ахаха ммм хм ой ну томи tomi ' +
  'hola gracias adios sí si vale ciao grazie hallo danke tschüss ja nein salut merci bonjour oui non ' +
  'olá oi obrigado obrigada tchau sim não'
).split(' '));

export function isSmallTalk(message: string): boolean {
  const m = message.toLowerCase().normalize('NFC').trim();
  if (!m || m.length > 32 || /\d|\?/.test(m)) return false;
  const words = m.split(/[^\p{L}]+/u).filter(Boolean);
  return words.length > 0 && words.length <= 4 && words.every((w) => PHATIC.has(w));
}

/**
 * Facts that are always in the prompt: who the user is, how to talk to them, what not to bring up.
 * Taken in turn from each kind, so a long list of identity facts cannot crowd out the style ones.
 */
export async function alwaysOnFacts(userId: number, limit = 16): Promise<FactRow[]> {
  return q<FactRow>(
    `SELECT id, kind, subject, content, confidence, pinned, valid_from, valid_to,
            superseded_by, last_confirmed_at, use_count, useful_count
       FROM memory_facts
      WHERE user_id = $1 AND superseded_by IS NULL
        AND (valid_to IS NULL OR valid_to > now())
        AND (kind IN ('identity','boundary','style') OR pinned)
      ORDER BY pinned DESC, (kind = 'boundary') DESC,
               row_number() OVER (PARTITION BY kind ORDER BY last_confirmed_at DESC), kind
      LIMIT $2`,
    [userId, limit],
  );
}

/**
 * What the turn needs from the session and the fact store before it can search, in one round
 * trip: the session's working state (open and owned only), whether any fact is embedded, and
 * when they last talked. `open` is false for a session that closed while the client kept its id:
 * to the person that is a new conversation.
 */
export async function turnState(userId: number, sessionId: number | null): Promise<{
  workingState: any;
  hasEmbeddings: boolean;
  open: boolean;
  lastTalkAt: string | null;
}> {
  const r = await q<{ working_state: any; has_embeddings: boolean; open: boolean; last_talk: Date | string | null }>(
    `SELECT (SELECT working_state FROM sessions WHERE id = $2 AND user_id = $1) AS working_state,
            EXISTS (SELECT 1 FROM memory_facts WHERE user_id = $1 AND embedding IS NOT NULL) AS has_embeddings,
            EXISTS (SELECT 1 FROM sessions WHERE id = $2 AND user_id = $1 AND ended_at IS NULL) AS open,
            (SELECT created_at FROM usage_events
              WHERE user_id = $1 AND kind = 'chat' AND ok AND NOT pending
              ORDER BY created_at DESC LIMIT 1) AS last_talk`,
    [userId, sessionId],
  );
  const last = r[0]?.last_talk;
  return {
    workingState: r[0]?.working_state ?? null, hasEmbeddings: r[0]?.has_embeddings === true,
    open: r[0]?.open === true, lastTalkAt: last ? new Date(last).toISOString() : null,
  };
}

/**
 * The latest live events, projects and states — what a friend would ask about when a new
 * conversation starts. A month is the horizon: older news is not "lately".
 *
 * A thread is offered at most twice and never twice within a day, counted since it was last
 * confirmed: asking about the same interview every morning is how a memory becomes a nuisance.
 */
export async function recentLifeFacts(userId: number, limit = 3): Promise<FactRow[]> {
  return q<FactRow>(
    `SELECT f.id, f.kind, f.subject, f.content, f.confidence, f.pinned, f.valid_from, f.valid_to,
            f.superseded_by, f.last_confirmed_at, f.use_count, f.useful_count
       FROM memory_facts f
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS n, max(r.created_at) AS last
           FROM memory_retrievals r
          WHERE r.fact_id = f.id AND r.score > 0 AND r.created_at >= f.last_confirmed_at
       ) o ON true
      WHERE f.user_id = $1 AND f.superseded_by IS NULL
        AND (f.valid_to IS NULL OR f.valid_to > now())
        AND f.kind IN ('event','project','state')
        AND f.last_confirmed_at > now() - interval '30 days'
        AND o.n < ${THREAD_OFFERS_MAX}
        AND (o.last IS NULL OR o.last < now() - interval '20 hours')
      ORDER BY f.last_confirmed_at DESC
      LIMIT $2`,
    [userId, limit],
  );
}

export interface RecalledContext {
  /** one line per fact, ready to drop into the prompt */
  lines: string[];
  /** what was recalled, for the retrieval log and the usefulness signal */
  factIds: number[];
  /** the same facts, structured for the prompt's grouped memory block */
  facts: PromptFact[];
}

/** YYYY-MM-DD out of whatever the driver handed back for a timestamp. */
export function day(v: unknown): string | null {
  const d = v instanceof Date ? v : typeof v === 'string' ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

/**
 * Everything the prompt should know about this user for this turn.
 *
 * The search query is the last user message plus whatever the session is currently about:
 * on its own, a message like "ага" retrieves nothing useful, and the topic is what makes
 * the recall coherent across a conversation rather than per-sentence.
 */
export async function recallForTurn(args: {
  userId: number;
  lastMessage: string;
  topic?: string | null;
  limit?: number;
  /** alwaysOnFacts, when the caller already started it */
  always?: Promise<FactRow[]>;
  hasEmbeddings?: boolean;
}): Promise<RecalledContext> {
  const query = [args.lastMessage, args.topic].filter(Boolean).join(' ');
  const [always, found] = await Promise.all([
    args.always ?? alwaysOnFacts(args.userId),
    recallFacts(args.userId, query, args.limit ?? 8, {
      vector: !isSmallTalk(args.lastMessage), hasEmbeddings: args.hasEmbeddings,
    }),
  ]);

  const seen = new Set(always.map((f) => f.id));
  const extra = found.filter((f) => !seen.has(f.id));

  const all = [...always, ...extra];
  return {
    lines: all.map((f) => `${f.subject}: ${f.content}`),
    factIds: all.map((f) => f.id),
    facts: all.map((f) => ({ kind: f.kind, subject: f.subject, content: f.content, date: day(f.last_confirmed_at) })),
  };
}

/**
 * Record what was put in front of the model.
 *
 * `use_count` says a fact was recalled; `useful_count` is raised later, when the
 * conversation suggests the recall helped. Ranking uses the ratio, which is how the memory
 * gets better at choosing without anyone labelling anything. `offered` marks the threads put
 * up for Tomi to ask about (score 1), which recentLifeFacts counts.
 */
export async function noteRecall(factIds: number[], sessionId: number | null, offered: number[] = []): Promise<void> {
  const ids = [...new Set(factIds)];
  if (!ids.length) return;
  await q('UPDATE memory_facts SET use_count = use_count + 1 WHERE id = ANY($1)', [ids]);
  await q(
    `INSERT INTO memory_retrievals (fact_id, session_id, score)
     SELECT id, $2, CASE WHEN id = ANY($3::bigint[]) THEN 1 ELSE 0 END FROM unnest($1::bigint[]) AS id`,
    [ids, sessionId, offered],
  );
}

/**
 * The user kept talking after a reply that used these facts, and did not correct anything.
 * Weak evidence, freely available, and the only signal on offer without asking people to
 * rate replies.
 */
export async function markUseful(sessionId: number, withinMinutes = 5): Promise<void> {
  await q(
    `UPDATE memory_facts SET useful_count = useful_count + 1
      WHERE id IN (
        SELECT fact_id FROM memory_retrievals
         WHERE session_id = $1 AND created_at > now() - ($2 || ' minutes')::interval
      )`,
    [sessionId, withinMinutes],
  );
}
