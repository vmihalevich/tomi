import { q, one } from '../db/pool.js';
import { callProvider, redactSecrets } from '../ai/providers.js';
import { modelForUser, reserve, settle } from '../billing.js';
import { log } from '../log.js';
import { clockLine } from '../ai/clock.js';
import { liveFacts, rememberFacts, looksSecret, type FactCandidate, type FactKind } from './facts.js';
import {
  getProfile, updateProfile, audienceFor, validBirthDate, canonicalTimezone, oneLine, LIMITS,
  type ProfilePatch, type UserProfile,
} from './profile.js';
import { summarizeOnClose } from './summaries.js';

/**
 * Deciding what is worth remembering, and paying as little as possible to decide it.
 *
 * The expensive way is to ask a model after every message. This is a three-stage funnel
 * instead:
 *
 *   1. A free gate. Extraction runs after a window of turns, or when a session goes quiet,
 *      and never on a window too short to contain anything. No keyword heuristics: they
 *      would have to work in fifteen languages, and they do not.
 *   2. One cheap model call per window, returning strict JSON.
 *   3. Resolution without a model — see facts.ts.
 *
 * Cost per window is one short call on the user's own model, by default the cheap one. A
 * conversation of sixty turns costs ten of them, not sixty.
 */

const WINDOW_TURNS = 6;
const MIN_CHARS = 200;
const MAX_WINDOW_CHARS = 6000;
/** subjects named to the extractor so an outcome can replace the plan it belongs to */
const OPEN_THREADS_MAX = 8;

const KINDS: FactKind[] = ['identity', 'preference', 'relation', 'project', 'event', 'boundary', 'state', 'style'];

/**
 * The profile rides along in the same call, as an optional object next to the facts.
 *
 * A separate "profile distiller" call would read the same transcript a second time and bill
 * it a second time to learn a name and an age — facts this call is already looking at. The
 * cost of doing it here is a few hundred characters of instructions.
 */
export const SYSTEM = [
  'You extract durable facts about the user from a conversation, for a companion app that must remember them.',
  'Return STRICT JSON only, no markdown:',
  '{"facts":[{"kind":"preference","subject":"coffee","content":"Drinks coffee without sugar",',
  '"confidence":0.9,"temporal":"permanent","valid_to":null,"replaces":false}],',
  '"working":{"topic":"short phrase or null","mood":"one word or null","open_loops":["promise made, if any"]},',
  '"profile":{"preferred_name":null,"age_years":null,"birth_date":null,"occupation":null,',
  '"location":null,"timezone":null,"preferred_language":null,"gender":null,"companion_gender":null}}',
  '',
  'RULES:',
  `- kind is one of: ${KINDS.join(', ')}.`,
  '- identity: name, age, location, language. preference: likes and dislikes about things.',
  '  relation: people and pets in their life. project: work, study, goals. event: something that happened or is coming,',
  '  always with the calendar date written out in the content ("Interview at a bank on 2026-03-12"), never "tomorrow".',
  '  boundary: subjects they asked you NOT to raise — always extract these, they matter most.',
  '  state: mood or situation that will not be true next week.',
  '  style: how they write and want to be talked to. A habit that shows several times or a direct request, not one message.',
  '  Subject is one of: "tone", "address" (formal or informal), "reply length", "emoji", "swearing", "humour",',
  '  "running joke" (a joke the two of you share), "lands well", "annoys", "cheers up".',
  '- One statement per fact. Never combine two things with "and".',
  '- Record what stays true, not what was said. "Asked about the weather" is not a fact.',
  '- temporal: "permanent" for things that do not expire, "until" with an ISO date in valid_to for',
  '  anything with an end ("on holiday until the 10th"), "session" for a mood or a current task.',
  '- replaces: true when this contradicts or finishes something known before: they told how the interview went, so the',
  '  outcome replaces it. Use the same subject; "Open threads" lists the subjects in use.',
  '- A date of birth is special: kind "identity", subject exactly the English word "birthday",',
  '  and content STARTING with the date as YYYY-MM-DD, or --MM-DD when the year is unknown',
  '  ("--04-12, said in passing"). The client reads that date to wish them a happy birthday,',
  '  and it can only read digits — a month spelled out in words is a birthday nobody gets.',
  '  Only the user\'s own; someone else\'s birthday is a "relation".',
  '- Never extract passwords, card numbers, tokens or anything a person would call a secret.',
  '- Nothing worth keeping? Return {"facts":[],"working":{...}}. An empty answer is a correct answer.',
  '- Write facts in the language the user speaks.',
  '',
  'PROFILE (all fields optional; omit or null whatever is not clearly stated):',
  '- Only what the user clearly said about THEMSELVES in this conversation. If unsure, omit.',
  '- preferred_name: the name they introduced themselves with or asked to be called. Never',
  '  anyone else\'s name — not a friend, relative, pet or character.',
  '- age_years: a whole number they stated. birth_date: YYYY-MM-DD, only with day, month and year.',
  '- occupation: a short phrase. location: city or region only, never a street or address.',
  '- timezone: an IANA name (Europe/Berlin) only when their location or local time makes it certain.',
  '- preferred_language: a code (en, ru, pt-BR) only when they asked to talk in a language.',
  '- gender: "m" or "f" only when they said it, or their own grammar in a gendered language shows it',
  '  beyond doubt (Russian past-tense endings about themselves).',
  '- companion_gender: "m", "f" or "n" only when they asked YOU, the companion, to be male, female or neither.',
  '- "Known profile" lists what is already stored. Do not repeat unchanged values; give a new',
  '  value only when the user corrected or overturned the stored one.',
].join('\n');

/** Appended when the user is known to be a child: what must not be kept at all. */
const CHILD_RULE =
  'The user is a child. Never extract their full name, address, school, phone number or photos, ' +
  'and leave profile.location empty. For style keep only tone, reply length and what cheers them up.';

/** Style subjects a child's memory does without, whatever the model returned. */
const CHILD_STYLE_DENY = /^(?:address|swearing|running joke|lands well|annoys)$/i;

/** An event stays alive this long past its date: that is when a friend asks how it went. */
const SESSION_FACT_MS = 6 * 3600_000;
const STATE_MS = 36 * 3600_000;
const AFTERMATH_MS = 7 * 86_400_000;

interface Extracted {
  facts: {
    kind?: string;
    subject?: string;
    content?: string;
    confidence?: number;
    temporal?: string;
    valid_to?: string | null;
    replaces?: boolean;
  }[];
  working?: { topic?: string | null; mood?: string | null; open_loops?: string[] } | null;
  /** unvalidated; see sanitizeProfile */
  profile?: unknown;
}

export function parseExtraction(raw: string): Extracted | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(raw.slice(start, end + 1));
    if (!j || typeof j !== 'object') return null;
    return {
      facts: Array.isArray(j.facts) ? j.facts.filter((f: unknown) => f && typeof f === 'object') : [],
      working: j.working && typeof j.working === 'object' ? j.working : null,
      profile: j.profile ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * The model's profile object -> a patch the profile module will accept, or nothing.
 *
 * Strict on purpose: this is text a model wrote after reading text a user wrote, and it
 * lands in every future prompt. Anything malformed is dropped field by field, never
 * coerced; empty values are dropped rather than treated as "clear" — extraction never
 * erases what is known.
 */
export function sanitizeProfile(
  v: unknown,
  opts: { now?: Date; child?: boolean } = {},
): ProfilePatch {
  const out: ProfilePatch = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const p = v as Record<string, unknown>;
  const str = (x: unknown, max: number): string | null => {
    if (typeof x !== 'string') return null;
    const t = oneLine(x);
    return t && t.length <= max && !looksSecret(t) ? t : null;
  };

  const name = str(p.preferred_name, LIMITS.name);
  // a name has letters in it; "12345" or "@@@" is a model filling a slot
  if (name && /\p{L}/u.test(name) && name.split(' ').length <= 4) out.preferred_name = name;

  const age = typeof p.age_years === 'number' ? p.age_years
    : typeof p.age_years === 'string' && /^\d{1,3}$/.test(p.age_years.trim()) ? Number(p.age_years) : NaN;
  if (Number.isInteger(age) && age >= 1 && age <= 120) out.age_years = age;

  if (typeof p.birth_date === 'string' && validBirthDate(p.birth_date.trim(), opts.now)) {
    out.birth_date = p.birth_date.trim();
  }

  const occupation = str(p.occupation, LIMITS.short);
  if (occupation) out.occupation = occupation;

  const location = str(p.location, LIMITS.short);
  // a digit in a "city" is usually a street number or a postcode — no longer city-level
  if (location && !opts.child && !/\d/.test(location)) out.location = location;

  const tz = str(p.timezone, LIMITS.timezone);
  const zone = tz && tz.includes('/') ? canonicalTimezone(tz) : null;
  if (zone) out.timezone = zone;

  if (p.gender === 'm' || p.gender === 'f') out.gender = p.gender;
  if (p.companion_gender === 'm' || p.companion_gender === 'f' || p.companion_gender === 'n') {
    out.companion_gender = p.companion_gender;
  }

  const lang = str(p.preferred_language, LIMITS.language);
  if (lang && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(lang)) out.preferred_language = lang;

  return out;
}

/**
 * A full date of birth out of the `identity/birthday` fact convention. The fact
 * itself is stored untouched — the client reads it for the
 * greeting; this only mirrors a complete date into the profile. `--MM-DD` has no year and
 * therefore no age, so it stays a fact only.
 */
export function birthDateFromFacts(facts: FactCandidate[], now: Date = new Date()): string | null {
  for (const f of facts) {
    if (f.kind !== 'identity' || f.subject.trim().toLowerCase() !== 'birthday') continue;
    const m = /^\s*(\d{4}-\d{2}-\d{2})(?!\d)/.exec(f.content);
    if (m && validBirthDate(m[1], now)) return m[1];
  }
  return null;
}

/** One line of what is stored, so the model can tell a correction from a repeat. */
export function knownProfileLine(p: UserProfile | null): string {
  const parts = p
    ? [
        p.preferred_name && `preferred_name=${p.preferred_name}`,
        p.age_years != null && `age_years=${p.age_years}`,
        p.birth_date && `birth_date=${p.birth_date}`,
        p.occupation && `occupation=${p.occupation}`,
        p.location && `location=${p.location}`,
        p.timezone && `timezone=${p.timezone}`,
        p.preferred_language && `preferred_language=${p.preferred_language}`,
        p.gender && `gender=${p.gender}`,
        p.companion_gender && `companion_gender=${p.companion_gender}`,
      ].filter(Boolean)
    : [];
  return `Known profile: ${parts.length ? parts.join('; ') : 'nothing yet'}.`;
}

/** ISO date, or null. A model that invents "next tuesday" here must not become a timestamp. */
function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function toCandidates(e: Extracted, opts: { child?: boolean } = {}): FactCandidate[] {
  const out: FactCandidate[] = [];
  for (const f of e.facts.slice(0, 12)) {
    const kind = KINDS.includes(f.kind as FactKind) ? (f.kind as FactKind) : null;
    if (!kind || typeof f.content !== 'string' || typeof f.subject !== 'string') continue;
    if (!f.content.trim() || !f.subject.trim()) continue;
    if (opts.child && kind === 'style' && CHILD_STYLE_DENY.test(f.subject.trim())) continue;

    // A "session" fact is short-term by definition: it belongs to the working state, and
    // giving it a few hours of validity keeps it out of the long-term store even if the
    // model insisted it was a fact. A mood or a situation lives until the end of the next
    // day, whatever the model called it, so "better than yesterday?" is possible.
    const temporal = String(f.temporal ?? 'permanent');
    let validTo: string | null = null;
    if (temporal === 'until') {
      validTo = isoOrNull(f.valid_to);
      if (validTo && (kind === 'event' || kind === 'project')) {
        validTo = new Date(Date.parse(validTo) + AFTERMATH_MS).toISOString();
      }
    }
    else if (kind === 'state') validTo = new Date(Date.now() + STATE_MS).toISOString();
    else if (temporal === 'session') validTo = new Date(Date.now() + SESSION_FACT_MS).toISOString();

    out.push({
      kind,
      subject: f.subject.trim(),
      content: f.content.trim(),
      confidence: typeof f.confidence === 'number' ? f.confidence : 0.8,
      validTo,
      replaces: f.replaces === true,
    });
  }
  return out;
}

/**
 * Profile fields learned in this window, written as source 'extract' — which the profile
 * module never lets overwrite what the person typed. A failure here costs the profile an
 * update, not the facts that were already stored.
 */
async function applyExtractedProfile(
  userId: number,
  raw: unknown,
  facts: FactCandidate[],
  child: boolean,
): Promise<void> {
  try {
    const patch = sanitizeProfile(raw, { child });
    const born = birthDateFromFacts(facts);
    if (born && !patch.birth_date) patch.birth_date = born;
    if (Object.keys(patch).length) await updateProfile(userId, patch, 'extract');
  } catch (e) {
    log.warn('applying the extracted profile failed', { user: userId, err: (e as Error).message });
  }
}

interface Turn { role: string; content: string; id: number; created_at: Date | string }

/**
 * Extract from whatever part of a session has not been read yet.
 *
 * `extracted_upto` is why the same messages are not paid for twice: without it, every run
 * would re-read the session from the beginning and the cost would grow quadratically with
 * its length.
 */
export async function extractSession(
  userId: number,
  sessionId: number,
  opts: { force?: boolean } = {},
): Promise<{
  ran: boolean;
  /** skipped for a reason that may pass (no credits, rate limit, provider failure): try again later */
  deferred?: boolean;
  added?: number;
  confirmed?: number;
  superseded?: number;
}> {
  const s = await one<{ extracted_upto: number; memory_mode: string }>(
    `SELECT s.extracted_upto, u.memory_mode
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.user_id = $2`,
    [sessionId, userId],
  );
  if (!s) return { ran: false };
  // 'off' means off. Every other mode keeps facts — that is the whole point of the setting
  // existing, and the old code kept nothing for three of the four values.
  if (s.memory_mode === 'off') return { ran: false };

  const turns = await q<Turn>(
    `SELECT id, role, content, created_at FROM messages
      WHERE session_id = $1 AND id > $2 ORDER BY id LIMIT 40`,
    [sessionId, s.extracted_upto],
  );
  if (!turns.length) return { ran: false };

  const userTurns = turns.filter((t) => t.role === 'user').length;
  const chars = turns.reduce((n, t) => n + t.content.length, 0);
  if (!opts.force && (userTurns < WINDOW_TURNS || chars < MIN_CHARS)) return { ran: false };
  if (opts.force && chars < MIN_CHARS) {
    // read, and nothing worth a call: marked so the purge and the retry sweep see it as done
    await q('UPDATE sessions SET extracted_upto = $1 WHERE id = $2', [turns[turns.length - 1].id, sessionId]);
    return { ran: false };
  }

  const transcript = turns
    .map((t) => `${t.role}: ${t.content}`)
    .join('\n')
    .slice(-MAX_WINDOW_CHARS);

  const model = await modelForUser(userId);
  const profile = await getProfile(userId);
  const child = audienceFor(profile) === 'child';
  // the stable instructions stay the system prompt; what varies per user rides in the message
  const system = child ? `${SYSTEM}\n- ${CHILD_RULE}` : SYSTEM;
  // the day they talked, not the day of this call: a deferred extraction may run a week later
  const when = clockLine({ timezone: profile?.timezone ?? null }, new Date(turns[turns.length - 1].created_at));
  const threads = (await liveFacts(userId, ['event', 'project'])).slice(0, OPEN_THREADS_MAX).map((f) => f.subject);
  const head = [
    when, knownProfileLine(profile), threads.length && `Open threads: ${[...new Set(threads)].join('; ')}.`,
  ].filter(Boolean).join('\n');
  const messages = [{ role: 'user' as const, content: `${head}\n\nConversation:\n${transcript}` }];

  let held;
  try {
    held = await reserve({ userId, model, system, messages, kind: 'extract' });
  } catch (e) {
    // no credits, or too many requests: memory pauses, the conversation does not
    log.info('extraction skipped', { user: userId, session: sessionId, err: (e as Error).message });
    return { ran: false, deferred: true };
  }

  const started = Date.now();
  try {
    const r = await callProvider({
      provider: model.provider,
      modelId: model.model_id,
      system,
      messages,
      // Honoured only by a classic row: a reasoning model accepts no sampling knobs at
      // all, and extraction is kept deterministic there by the prompt and by nothing else.
      temperature: 0,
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

    const parsed = parseExtraction(r.raw);
    if (!parsed) {
      log.warn('extraction returned unparseable json', { user: userId, session: sessionId });
      await q('UPDATE sessions SET extracted_upto = $1 WHERE id = $2', [turns[turns.length - 1].id, sessionId]);
      return { ran: true, added: 0 };
    }

    // 'important' keeps facts only; the other modes keep the working state too, which is
    // per-session context rather than anything durable.
    const working = s.memory_mode === 'important' ? null : parsed.working ?? null;
    const candidates = toCandidates(parsed, { child });
    const stats = await rememberFacts(userId, candidates, sessionId);
    await applyExtractedProfile(userId, parsed.profile, candidates, child);

    await q(
      `UPDATE sessions
          SET extracted_upto = $1,
              working_state = COALESCE($2::jsonb, working_state),
              last_activity_at = now()
        WHERE id = $3`,
      [
        turns[turns.length - 1].id,
        working ? JSON.stringify({ ...working, updated_at: new Date().toISOString() }) : null,
        sessionId,
      ],
    );

    log.info('memory extracted', { user: userId, session: sessionId, ...stats });
    return { ran: true, ...stats };
  } catch (e) {
    await settle({
      userId, res: held, use: { in: 0, out: 0 }, estimated: false,
      ok: false, error: redactSecrets((e as Error).message).slice(0, 500), latencyMs: Date.now() - started,
    });
    log.warn('extraction failed', { user: userId, session: sessionId, err: redactSecrets((e as Error).message) });
    return { ran: false, deferred: true };
  }
}

/**
 * Close out sessions nobody has touched for a while: one last extraction, promises turned
 * into short-lived facts, a session summary, working state cleared.
 *
 * Open loops become `event` facts with a week to live. If a promise has not come up again
 * in a week, it was not a promise worth keeping in the prompt forever.
 *
 * Each step fails on its own and the session is closed regardless. A step that threw used
 * to skip the closing UPDATE, so the same session came back every five minutes — and with
 * the model switched off in the admin panel, the oldest twenty such sessions filled every
 * batch and nothing newer was ever closed. Losing the last extraction of a session is the
 * same trade extractSession already makes when it is out of credits.
 */
export async function closeIdleSessions(afterMinutes = 30, limit = 20): Promise<number> {
  const stale = await q<{ id: number; user_id: number }>(
    `SELECT id, user_id FROM sessions
      WHERE ended_at IS NULL AND last_activity_at < now() - ($1 || ' minutes')::interval
      ORDER BY last_activity_at LIMIT $2`,
    [afterMinutes, limit],
  );

  for (const s of stale) {
    try {
      const r = await extractSession(s.user_id, s.id, { force: true });
      if (r.deferred) lastRetry.set(s.id, Date.now());
    } catch (e) {
      lastRetry.set(s.id, Date.now());
      log.warn('final extraction failed', { session: s.id, err: (e as Error).message });
    }

    try {
      // read after the final extraction: it may have added a promise or closed one
      const ws = (await one<{ working_state: any }>('SELECT working_state FROM sessions WHERE id = $1', [s.id]))?.working_state;
      const loops: string[] = Array.isArray(ws?.open_loops) ? ws.open_loops : [];
      if (loops.length) {
        await rememberFacts(
          s.user_id,
          loops.slice(0, 3).map((l) => ({
            kind: 'event' as FactKind,
            subject: 'open promise',
            content: String(l).slice(0, 200),
            confidence: 0.7,
            validTo: new Date(Date.now() + 7 * 86400_000).toISOString(),
          })),
          s.id,
        );
      }
    } catch (e) {
      log.warn('storing open promises failed', { session: s.id, err: (e as Error).message });
    }

    // before ended_at is set: once it is, the retention purge may take the transcript
    await summarizeOnClose(s.user_id, s.id);

    try {
      await q('UPDATE sessions SET ended_at = now(), working_state = NULL WHERE id = $1', [s.id]);
    } catch (e) {
      log.warn('closing session failed', { session: s.id, err: (e as Error).message });
    }
  }

  try {
    await retryDeferredExtractions();
  } catch (e) {
    log.warn('retrying deferred extractions failed', { err: (e as Error).message });
  }
  return stale.length;
}

/**
 * How long a closed session's unread messages wait for an extraction that was skipped (rate
 * limit, no credits, provider down). The transcript purge keeps them that long, then takes
 * them either way (maintenance.ts).
 */
export const EXTRACTION_RETRY_DAYS = 7;
const RETRY_EVERY_MS = 30 * 60_000;
/** per process: a restart only means one early retry */
const lastRetry = new Map<number, number>();

/**
 * Closed sessions with messages past `extracted_upto`: the final extraction did not happen,
 * or read only the first window of a long session. Closing never waits for this — ended_at is
 * set either way — so the retry lives here, a few sessions per sweep.
 */
export async function retryDeferredExtractions(opts: { limit?: number; now?: number } = {}): Promise<number> {
  const limit = opts.limit ?? 5;
  const now = opts.now ?? Date.now();
  const rows = await q<{ id: number; user_id: number }>(
    `SELECT s.id, s.user_id
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.ended_at IS NOT NULL AND s.ended_at > now() - ($1 || ' days')::interval
        AND u.memory_mode <> 'off'
        AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.id > s.extracted_upto)
      ORDER BY s.ended_at
      LIMIT $2`,
    [EXTRACTION_RETRY_DAYS, limit * 4],
  );
  for (const [id, at] of lastRetry) if (now - at > RETRY_EVERY_MS) lastRetry.delete(id);

  let tried = 0;
  for (const s of rows) {
    if (tried >= limit) break;
    if (lastRetry.has(s.id)) continue;
    tried++;
    try {
      const r = await extractSession(s.user_id, s.id, { force: true });
      if (r.deferred) lastRetry.set(s.id, now);
    } catch (e) {
      lastRetry.set(s.id, now);
      log.warn('deferred extraction failed', { session: s.id, err: (e as Error).message });
    }
  }
  return tried;
}
