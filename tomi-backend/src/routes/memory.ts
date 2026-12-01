import { Router } from 'express';
import { z } from 'zod';
import { q, one, tx } from '../db/pool.js';
import { liveFacts, pinFact, forgetFact, editFact } from '../memory/facts.js';
import { recallFacts } from '../memory/recall.js';
import { getProfile, publicProfile } from '../memory/profile.js';
import { summarizeSession } from '../memory/summaries.js';
import { log } from '../log.js';

export const memoryRouter = Router();

const MAX_NOTES = 200;
const Id = z.coerce.number().int().positive();

memoryRouter.get('/memory', async (req, res) => {
  res.json(await q('SELECT id, content, created_at FROM memory_notes WHERE user_id = $1 ORDER BY id', [req.user!.id]));
});

memoryRouter.post('/memory', async (req, res) => {
  const p = z.object({ content: z.string().min(1).max(300) }).safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'content required, 300 chars max' });
    return;
  }

  const n = await one<{ c: number }>('SELECT count(*)::int AS c FROM memory_notes WHERE user_id = $1', [req.user!.id]);
  if ((n?.c ?? 0) >= MAX_NOTES) {
    res.status(409).json({ error: `memory is full (${MAX_NOTES} notes)` });
    return;
  }

  const row = await one<{ id: number; content: string }>(
    'INSERT INTO memory_notes(user_id, content) VALUES($1,$2) RETURNING id, content',
    [req.user!.id, p.data.content.trim()],
  );
  res.json(row);
});

/**
 * Erase, for real. Profile, facts, sessions, transcripts, summaries, notes, reminders —
 * everything but billing.
 *
 * Declared before `/memory/:id` on purpose: express matches in order, and below it 'all'
 * was taken for a note id and answered 400 "bad id" — the erase button never erased.
 */
memoryRouter.delete('/memory/all', async (req, res) => {
  const userId = req.user!.id;
  await tx(async (c) => {
    await c.query('DELETE FROM memory_facts WHERE user_id = $1', [userId]);
    await c.query('DELETE FROM summaries WHERE user_id = $1', [userId]);
    await c.query('DELETE FROM memory_notes WHERE user_id = $1', [userId]);
    await c.query('DELETE FROM user_profiles WHERE user_id = $1', [userId]);
    await c.query('DELETE FROM reminders WHERE user_id = $1', [userId]);
    await c.query('DELETE FROM companion_needs WHERE user_id = $1', [userId]);
    // messages cascade from sessions
    await c.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  });
  // usage_events and credit_events stay: they are the financial record, they carry no
  // conversation content, and credit_events.usage_id references them
  log.info('memory erased at user request', { user: userId });
  res.json({ ok: true });
});

memoryRouter.delete('/memory/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }
  await q('DELETE FROM memory_notes WHERE id = $1 AND user_id = $2', [id.data, req.user!.id]);
  res.json({ ok: true });
});

memoryRouter.delete('/memory', async (req, res) => {
  await q('DELETE FROM memory_notes WHERE user_id = $1', [req.user!.id]);
  res.json({ ok: true });
});

// ---- facts: the memory a user can actually see and correct ----
//
// A memory you cannot inspect is indistinguishable from surveillance. Everything the server
// remembers is listed here, and everything listed can be pinned, corrected or forgotten by
// the person it is about.

memoryRouter.get('/memory/facts', async (req, res) => {
  res.json(await liveFacts(req.user!.id));
});

memoryRouter.get('/memory/search', async (req, res) => {
  const p = z.object({ q: z.string().min(1).max(300) }).safeParse(req.query);
  if (!p.success) {
    res.status(400).json({ error: 'q required' });
    return;
  }
  res.json(await recallFacts(req.user!.id, p.data.q, 20));
});

memoryRouter.patch('/memory/facts/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  const p = z.object({
    pinned: z.boolean().optional(),
    content: z.string().min(1).max(400).optional(),
  }).safeParse(req.body);
  if (!id.success || !p.success) {
    res.status(400).json({ error: 'bad request' });
    return;
  }
  if (p.data.content !== undefined) await editFact(req.user!.id, id.data, p.data.content);
  if (p.data.pinned !== undefined) await pinFact(req.user!.id, id.data, p.data.pinned);
  res.json({ ok: true });
});

/** "Forget that" — closed, not erased. Erasure is the separate, explicit endpoint below. */
memoryRouter.delete('/memory/facts/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }
  await forgetFact(req.user!.id, id.data);
  res.json({ ok: true });
});

/**
 * Everything the server holds about this person, in one response.
 *
 * Superseded facts are included on purpose: a export that quietly omits what the service
 * used to believe about you is not an export.
 */
memoryRouter.get('/memory/export', async (req, res) => {
  const userId = req.user!.id;
  const [profile, facts, sessions, messages, summaries, notes, userProfile, reminders] = await Promise.all([
    one('SELECT email, memory_mode, created_at FROM users WHERE id = $1', [userId]),
    q(`SELECT id, kind, subject, content, confidence, pinned, valid_from, valid_to,
              superseded_by, last_confirmed_at, created_at
         FROM memory_facts WHERE user_id = $1 ORDER BY id`, [userId]),
    q('SELECT id, title, started_at, ended_at, message_count FROM sessions WHERE user_id = $1 ORDER BY id', [userId]),
    q(`SELECT m.session_id, m.role, m.content, m.created_at
         FROM messages m JOIN sessions s ON s.id = m.session_id
        WHERE s.user_id = $1 ORDER BY m.id`, [userId]),
    q('SELECT session_id, content, created_at FROM summaries WHERE user_id = $1 ORDER BY id', [userId]),
    q('SELECT content, created_at FROM memory_notes WHERE user_id = $1 ORDER BY id', [userId]),
    getProfile(userId),
    q(`SELECT id, text, due_at, created_at, done_at, cancelled_at, source
         FROM reminders WHERE user_id = $1 ORDER BY id`, [userId]),
  ]);

  res.setHeader('content-disposition', 'attachment; filename="tomi-memory.json"');
  res.json({
    exported_at: new Date().toISOString(), profile,
    // `profile` has always been the account row; the person's own profile sits beside it
    user_profile: userProfile ? { ...publicProfile(userProfile).profile, sources: userProfile.sources } : null,
    facts, sessions, messages, summaries, notes, reminders,
  });
});

// ---- summaries ----
memoryRouter.get('/summaries', async (req, res) => {
  res.json(
    await q('SELECT id, session_id, content, created_at FROM summaries WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [
      req.user!.id,
    ]),
  );
});

/**
 * Summarising is a model call like any other — same reservation, same rate limit, same
 * ledger. It used to skip both, which made it the cheapest way to spend someone else's
 * money: the same session could be re-summarised without limit.
 *
 * The work is in memory/summaries.ts, shared with the automatic summary written when a
 * session closes.
 */
memoryRouter.post('/sessions/:id/summarize', async (req, res) => {
  const userId = req.user!.id;
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }

  const out = await summarizeSession(userId, id.data, { requestId: req.id ?? null });
  if (out.ok) {
    await q('UPDATE sessions SET ended_at = now() WHERE id = $1 AND user_id = $2 AND ended_at IS NULL', [id.data, userId]);
    res.json({ summary: out.summary });
    return;
  }
  switch (out.reason) {
    case 'memory_mode':
      res.json({ skipped: true, reason: `memory_mode=${out.mode}` });
      return;
    case 'already':
      res.json({ skipped: true, reason: 'already summarized' });
      return;
    case 'empty':
    case 'too_short':
      res.status(404).json({ error: 'empty or foreign session' });
      return;
    case 'rate_limited':
      res.setHeader('Retry-After', String(out.retryAfter));
      res.status(429).json({ error: 'rate limit reached', retry_after: out.retryAfter });
      return;
    case 'out_of_credits':
      res.status(402).json({ error: 'out of credits', credits_micros: out.balance });
      return;
    case 'provider':
      log.error('summary call failed', { req: req.id, user: userId });
      res.status(502).json({ error: out.publicMessage });
      return;
  }
});
