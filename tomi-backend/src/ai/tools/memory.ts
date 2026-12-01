import { z } from 'zod';
import { q } from '../../db/pool.js';
import { recallFacts } from '../../memory/recall.js';
import {
  rememberFacts, forgetFact, supersedeFact, ownsLiveFact, looksSecret, type FactKind,
} from '../../memory/facts.js';
import { searchSummaries } from '../../memory/summaries.js';
import { ProfilePatchSchema, updateProfile, type ProfilePatch } from '../../memory/profile.js';
import { ToolFailure, type ToolDef } from './types.js';

/**
 * Memory the model can read and write in the middle of a turn — the same functions the
 * extractor and the memory panel use, so the secret filter, dedup and supersede-not-delete
 * rules apply to a tool call exactly as they apply everywhere else.
 */

const KINDS = ['identity', 'preference', 'relation', 'project', 'event', 'boundary', 'state', 'style'] as const;
const FactId = z.number().int().positive().max(2_147_483_647);

const day = (v: unknown): string | null => {
  const d = v instanceof Date ? v : typeof v === 'string' ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
};

/** What a child must not have kept, whatever the model thought. */
// a lookbehind, not \b: without the u flag \b only knows ASCII letters and never fires before Cyrillic
const CHILD_PRIVATE = /(?<!\p{L})(address|street|school|phone|surname|адрес|улиц|школ|телефон|фамили)/iu;

export const memorySearch: ToolDef<{ query: string; kind?: FactKind }> = {
  name: 'memory_search',
  description:
    'Search what you remember about the user. Use it before saying you do not know something about them.',
  args: z.object({
    query: z.string().min(1).max(300),
    kind: z.enum(KINDS).optional(),
  }),
  forChildren: true,
  memory: true,
  handler: async (ctx, { query, kind }) => {
    const found = await recallFacts(ctx.userId, query, kind ? 30 : 8);
    const items = found
      .filter((f) => !kind || f.kind === kind)
      .slice(0, 8)
      .map((f) => ({ id: f.id, kind: f.kind, subject: f.subject, content: f.content, updated: day(f.last_confirmed_at) }));
    return { items };
  },
};

export const memoryRemember: ToolDef<{ kind: FactKind; subject: string; content: string; replaces?: boolean }> = {
  name: 'memory_remember',
  description:
    'Store one durable fact about the user — something that will still be true later (name, a preference, ' +
    'a person or pet in their life, a goal, a boundary). One statement per call. Never secrets.',
  args: z.object({
    kind: z.enum(KINDS),
    subject: z.string().min(1).max(120).describe('short label, e.g. "coffee" or "sister"'),
    content: z.string().min(1).max(400).describe('the fact, in the language the user speaks'),
    replaces: z.boolean().optional().describe('true when this corrects something stored before'),
  }),
  forChildren: true,
  memory: true,
  handler: async (ctx, a) => {
    if (ctx.audience === 'child' && (CHILD_PRIVATE.test(a.subject) || CHILD_PRIVATE.test(a.content))) {
      throw new ToolFailure('not_allowed', 'personal details of a child are not stored');
    }
    // a mood is not a memory: the same short life the extractor gives it
    const validTo = a.kind === 'state' ? new Date(Date.now() + 6 * 3600_000).toISOString() : null;
    const s = await rememberFacts(ctx.userId, [{
      kind: a.kind, subject: a.subject.trim(), content: a.content.trim(), confidence: 0.9, validTo, replaces: a.replaces === true,
    }], ctx.sessionId);
    const outcome = s.added ? 'added' : s.superseded ? 'updated' : s.confirmed ? 'already_known' : 'rejected';
    if (outcome === 'rejected') throw new ToolFailure('rejected', 'not stored: empty, too long, secret-looking, or memory is full');
    return { stored: outcome };
  },
};

export const memoryEdit: ToolDef<{ id: number; content: string }> = {
  name: 'memory_edit',
  description: 'Correct a remembered fact by its id (from memory_search). The old version is kept as history.',
  args: z.object({ id: FactId, content: z.string().min(1).max(400) }),
  forChildren: true,
  memory: true,
  handler: async (ctx, { id, content }) => {
    if (looksSecret(content)) throw new ToolFailure('rejected', 'secret-looking text is never stored');
    if (ctx.audience === 'child' && CHILD_PRIVATE.test(content)) {
      throw new ToolFailure('not_allowed', 'personal details of a child are not stored');
    }
    const next = await supersedeFact(ctx.userId, id, content, ctx.sessionId);
    if (next === null) throw new ToolFailure('not_found', 'no such remembered fact');
    return { updated: true, id: next };
  },
};

export const memoryForget: ToolDef<{ id: number }> = {
  name: 'memory_forget',
  description: 'Forget a remembered fact by its id (from memory_search), when the user asks you to.',
  args: z.object({ id: FactId }),
  forChildren: true,
  memory: true,
  handler: async (ctx, { id }) => {
    if (!(await ownsLiveFact(ctx.userId, id))) throw new ToolFailure('not_found', 'no such remembered fact');
    await forgetFact(ctx.userId, id);
    return { forgotten: true };
  },
};

/**
 * `audience` and `about` are deliberately absent. An explicit audience overrides the age —
 * a child talking the model into "adult" would switch the child rules off — and `about` is a
 * paragraph the person typed, which one tool call would overwrite whole. `custom` is absent
 * because a free-form map is not something every provider's schema dialect can declare.
 */
const ProfileArgs = z.object({
  preferred_name: z.string().max(80).optional(),
  gender: z.enum(['m', 'f', 'n']).optional(),
  birth_date: z.string().max(10).optional().describe('YYYY-MM-DD'),
  age_years: z.number().int().min(1).max(120).optional(),
  occupation: z.string().max(120).optional(),
  location: z.string().max(120).optional().describe('city or region, never a street address'),
  timezone: z.string().max(64).optional().describe('IANA name, e.g. Europe/Berlin'),
  preferred_language: z.string().max(16).optional().describe('code like en or pt-BR'),
  companion_gender: z.enum(['m', 'f', 'n']).optional().describe('YOUR gender for this user, only when they ask you to change it'),
}).strict();

export const updateUserProfile: ToolDef<z.infer<typeof ProfileArgs>> = {
  name: 'update_user_profile',
  description:
    "Save the user's profile fields when they tell you or ask you to change them (name to call them, age, " +
    'city, timezone, language, occupation), or your own gender when they ask you to be male, female or neither. ' +
    'An empty string clears a field.',
  args: ProfileArgs,
  forChildren: true,
  memory: true,
  handler: async (ctx, fields) => {
    if (!Object.keys(fields).length) throw new ToolFailure('invalid_arguments', 'no fields given');
    if (ctx.audience === 'child' && fields.location) {
      throw new ToolFailure('not_allowed', "a child's location is never stored");
    }
    // Age decides the audience. A child telling the model "I'm 30" must not switch the child
    // rules off; a real correction goes through the settings screen, not a chat turn.
    if (ctx.audience === 'child' && (fields.age_years !== undefined || fields.birth_date !== undefined)) {
      throw new ToolFailure('not_allowed', "a child's age is changed in the settings, not in chat");
    }
    const p = ProfilePatchSchema.safeParse(fields);
    if (!p.success) {
      const issue = p.error.issues[0];
      throw new ToolFailure('invalid_arguments', `${issue?.path.join('.') || 'fields'}: ${issue?.message ?? 'invalid'}`);
    }
    const saved = await updateProfile(ctx.userId, p.data as ProfilePatch, 'tool');
    return {
      saved: Object.keys(p.data), name: saved.preferred_name, timezone: saved.timezone,
      your_gender: saved.companion_gender,
    };
  },
};

export const chatSearch: ToolDef<{ query: string }> = {
  name: 'chat_search',
  description: 'Search earlier conversations with the user — "what did we talk about before".',
  args: z.object({ query: z.string().min(1).max(300) }),
  forChildren: true,
  memory: true,
  handler: async (ctx, { query }) => {
    const summaries = await searchSummaries(ctx.userId, query, 4);
    // Transcripts are only as old as the memory mode keeps them; any of the words matches,
    // the same way fact recall reads a sentence typed at a companion.
    const lines = await q<{ session_id: number; role: string; content: string; created_at: unknown }>(
      `SELECT m.session_id, m.role, m.content, m.created_at
         FROM messages m JOIN sessions s ON s.id = m.session_id
        WHERE s.user_id = $1 AND s.id IS DISTINCT FROM $2
          AND to_tsvector('simple', m.content) @@ replace(plainto_tsquery('simple', $3)::text, '&', '|')::tsquery
        ORDER BY m.id DESC LIMIT 6`,
      [ctx.userId, ctx.sessionId, query],
    );
    return {
      items: [
        ...summaries.map((s) => ({ type: 'summary', when: day(s.at), text: s.content })),
        ...lines.map((l) => ({ type: 'message', when: day(l.created_at), who: l.role, text: l.content.slice(0, 300) })),
      ],
    };
  },
};
