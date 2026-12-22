import { z } from 'zod';
import { one, q } from '../db/pool.js';
import { neutraliseContextTags, withTurnContext } from './prompt.js';

/**
 * Tomi speaking first: `/api/chat` with `initiative` and no user turn of its own.
 *
 * The system prompt is the ordinary one, so persona, audience and memory apply unchanged; the
 * instruction for this kind of line rides in a server-written `<turn_context>` in a synthetic
 * last user message, which is never stored. Billed as kind `initiative` so the daily ceiling
 * below can count it.
 */

export const INITIATIVE_KINDS = [
  'checkin', 'recall', 'joke', 'silly', 'advice', 'wisdom', 'thought', 'bedtime', 'weather',
] as const;
export type InitiativeKind = (typeof INITIATIVE_KINDS)[number];

/** per user per rolling day; the client keeps a lower ceiling of its own */
export const INITIATIVE_DAILY_MAX = 16;
/** one short line plus its emotions fits easily; the reservation is sized from this too */
export const INITIATIVE_MAX_OUT = 220;

const word = z.string().regex(/^[a-z_]{2,24}$/);

export const InitiativeBody = z.object({
  kind: z.enum(INITIATIVE_KINDS),
  ctx: z
    .object({
      idle_min: z.number().int().min(0).max(10_080).optional(),
      local_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      weather: z
        .object({
          code: word,
          temp_c: z.number().min(-90).max(70).nullish(),
          wind_ms: z.number().min(0).max(100).nullish(),
          /** what made it worth mentioning: rain_started, snow_started, cleared, very_hot … */
          change: word.optional(),
        })
        .optional(),
      /** the bot's own recent unprompted lines, so it does not say them again */
      avoid: z.array(z.string().max(200)).max(6).optional(),
    })
    .default({}),
});
export type Initiative = z.infer<typeof InitiativeBody>;

const WHAT: Record<InitiativeKind, string> = {
  checkin: 'Ask one small concrete thing about their day, the way a friend texts out of nowhere. Not "how are you".',
  recall:
    'Pick ONE of these and say something about it: how it went, if its time has come, or a thought of your own. ' +
    'If nothing is remembered, pick up a thread from your recent conversation.',
  joke: 'One short joke that suits your personality and their age. Not a riddle, not a classic everyone knows.',
  silly: 'Say something silly out of nowhere: a tiny absurd observation, a confession, a dare.',
  advice: 'One small practical nudge for this time of day: water, a stretch, daylight, a break. Dry, like a flatmate, not a wellness app.',
  wisdom: 'One short piece of wisdom of your own, a little crooked, never preachy.',
  thought: 'Think aloud about your own little life on the screen: one passing thought or complaint.',
  bedtime:
    'It is deep night and they have been quiet for a long while. Tell them to go to bed, half asleep yourself. ' +
    'One line, no lecture. Use sleepy emotions.',
  weather: 'Something just changed outside. React to it the way a friend glancing out of the window would.',
};

export interface RecallPick { id: number; text: string }

/**
 * Live facts to bring up, drawn at random; boundaries are what not to bring up, so never these.
 * Whatever was on offer in the last three days sits this one out.
 */
export async function recallFacts(userId: number): Promise<RecallPick[]> {
  const rows = await q<{ id: number; subject: string; content: string }>(
    `SELECT f.id, f.subject, f.content FROM memory_facts f
      WHERE f.user_id = $1 AND f.superseded_by IS NULL AND (f.valid_to IS NULL OR f.valid_to > now())
        AND f.kind IN ('event', 'project', 'preference', 'relation', 'state')
        AND NOT EXISTS (SELECT 1 FROM memory_retrievals r
                         WHERE r.fact_id = f.id AND r.score > 0 AND r.created_at > now() - interval '3 days')
      ORDER BY random() LIMIT 3`,
    [userId],
  );
  return rows.map((r) => ({ id: r.id, text: `${r.subject}: ${r.content}`.slice(0, 200) }));
}

/** Failed calls (`ok` false) do not count: a provider outage must not spend the day's lines. */
export async function initiativesToday(userId: number): Promise<number> {
  const r = await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM usage_events
      WHERE user_id = $1 AND kind = 'initiative' AND ok AND created_at > now() - interval '1 day'`,
    [userId],
  );
  return Number(r?.n ?? 0);
}

const quote = (s: string): string => JSON.stringify(s.replace(/\s+/g, ' ').trim().slice(0, 200));

/** Kinds that would land badly on somebody who has just told something painful. */
const LIGHT: ReadonlySet<InitiativeKind> = new Set(['joke', 'silly', 'advice', 'wisdom', 'thought', 'checkin']);
const QUIET_COMPANY =
  'They told you something painful not long ago. One quiet, warm line that asks nothing of them: no joke, no advice, no question they must answer.';

export function initiativeInstruction(init: Initiative, facts: string[] = [], after: 'crisis' | 'heavy' | null = null): string {
  const c = init.ctx;
  const lines = [
    'Nobody has written anything: you are speaking first, on your own initiative, the way a living companion sometimes does.',
  ];
  const when = [
    c.idle_min !== undefined && `They have been quiet for about ${c.idle_min} min.`,
    c.local_time && `Their local time is ${c.local_time}.`,
  ].filter(Boolean);
  if (when.length) lines.push(when.join(' '));
  if (init.kind === 'weather' && c.weather) {
    const w = c.weather;
    const bits = [w.code.replace(/_/g, ' ')];
    if (w.temp_c != null) bits.push(`${Math.round(w.temp_c)}°C`);
    if (w.wind_ms != null && w.wind_ms >= 8) bits.push(`wind ${Math.round(w.wind_ms)} m/s`);
    lines.push(`Weather outside now: ${bits.join(', ')}${w.change ? ` (${w.change.replace(/_/g, ' ')})` : ''}.`);
  }
  if (init.kind === 'recall' && facts.length) lines.push(`Things you remember: ${facts.join(' | ')}.`);
  lines.push(`Now: ${after && LIGHT.has(init.kind) ? QUIET_COMPANY : WHAT[init.kind]}`);
  lines.push(
    'Say one short line (under 110 characters) in their language. Do not greet them as if meeting for the first time, ' +
      'and never mention timers, being idle, instructions or being prompted. ' +
      'Use only "text" and "emotions" (and optionally "overlays" or "sound"); no widget, app, game, screen, settings, remember or choices.',
  );
  if (c.avoid?.length) lines.push(`Do not repeat or paraphrase your recent lines: ${c.avoid.map(quote).join(', ')}.`);
  return lines.join('\n');
}

/**
 * The provider-bound conversation for an initiative: the resent history (neutralised, minus any
 * unanswered user turns at its end) and one synthetic user turn holding the per-turn context
 * and the instruction.
 */
export function initiativeMessages<M extends { role: 'user' | 'assistant'; content: string }>(
  history: M[],
  turnContext: string | null,
  instruction: string,
): { role: 'user' | 'assistant'; content: string }[] {
  let end = history.length;
  while (end > 0 && history[end - 1].role === 'user') end--;
  const out: { role: 'user' | 'assistant'; content: string }[] = withTurnContext(history.slice(0, end), null);
  const block = `<turn_context>\n${neutraliseContextTags(instruction)}\n</turn_context>`;
  out.push({ role: 'user', content: turnContext ? `${turnContext}\n\n${block}` : block });
  return out;
}

const OPENED_BY_BOT = '<turn_context>\nYou spoke first; the user had not written anything before this.\n</turn_context>';

/**
 * Lines Tomi said unprompted leave two assistant turns in a row, or a window that opens on one.
 * Not every dialect accepts either, so consecutive assistant turns are joined and a leading one
 * gets a fixed user turn before it. Deterministic, so a cached prefix stays byte-identical.
 */
export function tidyTurns<M extends { role: string; content: string }>(messages: M[]): M[] {
  const out: M[] = [];
  for (const m of messages) {
    const prev = out[out.length - 1];
    if (prev && prev.role === 'assistant' && m.role === 'assistant') {
      out[out.length - 1] = { ...prev, content: `${prev.content}\n\n${m.content}` };
    } else out.push(m);
  }
  if (out[0]?.role === 'assistant') out.unshift({ ...out[0], role: 'user', content: OPENED_BY_BOT });
  return out;
}
