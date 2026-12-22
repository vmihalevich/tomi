import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { q, one, tx } from '../db/pool.js';
import { callProvider, ProviderError, redactSecrets, type ChatMessage } from '../ai/providers.js';
import { runToolLoop, worstToolTurnTokens, ToolLoopError, MAX_STEPS, type TurnUse } from '../ai/tool-loop.js';
import { toolsForTurn } from '../ai/tools/registry.js';
import { toolSpec, type ToolDef } from '../ai/tools/types.js';
import { canonicalTimezone } from '../memory/profile.js';
import { replyText } from '../ai/reply.js';
import { buildSystemPrompt, buildTurnContext, withTurnContext, type PromptParts } from '../ai/prompt.js';
import {
  InitiativeBody, INITIATIVE_DAILY_MAX, INITIATIVE_MAX_OUT,
  initiativeInstruction, initiativeMessages, initiativesToday, recallFacts, tidyTurns, type RecallPick,
} from '../ai/initiative.js';
import { promptChars, estimateTokens } from '../ai/tokens.js';
import { attachImage, MAX_IMAGE_B64, VISION_IMAGE_TOKENS } from '../ai/vision.js';
import { noteRecall, markUseful } from '../memory/recall.js';
import { memoryContext, clientOnlyMemory, type TurnMemory } from '../memory/context.js';
import { extractSession } from '../memory/extract.js';
import { log } from '../log.js';
import { partialReplyText, partialReplyMood } from '../ai/stream-text.js';
import { cleanReplyRaw, fillerPending, trimLeading } from '../ai/filler.js';
import { fitHistory } from '../ai/history.js';
import { stopwatch } from '../ai/turn-timing.js';
import { recordEvent } from '../telemetry.js';
import { NeedsSchema, saveNeeds } from '../companion/needs.js';
import { MoodSchema } from '../companion/mood.js';
import { aftermath } from '../ai/moment.js';
import {
  modelForUser, modelsForUser, selectModel, reserve, settle, refillIfDue,
  OutOfCredits, RateLimited, DailyCapReached, NoModelAvailable, type Reservation,
} from '../billing.js';

export const chatRouter = Router();

/**
 * Note what is NOT here: `provider`, `model`, and — since the prompt moved to the server —
 * `system`.
 *
 * The old endpoint took the first two from the client and obeyed, so any signed-in user
 * could name the most expensive model on the market and bill it to the server's key. It
 * then took the entire system prompt from the client too, which was the same hole one level
 * up: the persona, the rules and the output contract were all editable by whoever was
 * paying nothing for them.
 *
 * Model choice is stored on the user (`POST /models/select`). The prompt is assembled in ai/prompt.ts. What is
 * left here are parameters, each validated against a list or a length.
 *
 * `system` is still accepted and ignored, exactly like `provider` and `model`, so an older
 * client keeps working instead of failing at the schema.
 */
const Body = z.object({
  lang: z.string().max(8).optional(),
  persona: z.string().max(40).optional(),
  profile: z
    .object({
      name: z.string().max(80).nullish(),
      gender: z.enum(['m', 'f', 'n']).nullish(),
      age: z.coerce.number().int().min(1).max(120).nullish(),
      about: z.string().max(4000).nullish(),
    })
    .optional(),
  notes: z.array(z.string().max(400)).max(100).optional(),
  /** the last turn was dictated: the prompt then allows for mishearings (see prompt.ts) */
  voice: z.boolean().optional(),
  /** free-form client addition; bounded and placed after the rules, never before them */
  extra: z.string().max(config.limits.maxClientPromptChars).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(config.limits.maxMessageChars),
      }),
    )
    .max(config.limits.maxBodyMessages)
    .default([]),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  top_k: z.number().int().min(1).max(500).optional(),
  session_id: z.coerce.number().int().positive().nullish(),
  /**
   * The device's IANA zone, for time and reminder tools when the profile has none. An unknown
   * zone is dropped rather than refused: a quirky device must not lose the whole chat over it.
   */
  tz: z.string().max(64).optional().transform((v) => (v ? canonicalTimezone(v) ?? undefined : undefined)),
  /**
   * Answer as server-sent events instead of one JSON body.
   * Only once the turn is reserved: every refusal before that stays a plain JSON status.
   */
  stream: z.boolean().optional(),
  /**
   * One camera frame for this turn: base64 JPEG, small (the client sends ~512 px). Used only when
   * the answering model reads images; never stored, never echoed.
   */
  image: z.string().max(MAX_IMAGE_B64).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/, 'image: base64 JPEG').optional(),
  /** Tomi's needs as the device has them: a turn-context line when low, and stored */
  needs: NeedsSchema.optional(),
  /** what is left of Tomi's mood from earlier; one line on the first turn of a conversation, not stored */
  mood: MoodSchema.optional().catch(undefined),
  /** Tomi speaks first (ai/initiative.ts): no user turn, never streamed, capped per day */
  initiative: InitiativeBody.optional(),
}).refine((b) => b.initiative || b.messages.length > 0, {
  message: 'at least one message is required', path: ['messages'],
});

chatRouter.post('/chat', async (req, res) => {
  const parsed = Body.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'bad request' });
    return;
  }
  const body = parsed.data;
  const init = body.initiative;
  // the oldest turns beyond the window are dropped, not refused: an older client or a lowered
  // env must not turn a long conversation into an error
  const fitted = fitHistory(body.messages, { maxMessages: config.limits.maxMessages, maxChars: config.limits.maxHistoryChars });
  body.messages = fitted.messages;
  const userId = req.user!.id;
  const sw = stopwatch();

  const initiativeLimit = () =>
    res.status(429).json({ error: 'daily limit on unprompted lines reached', code: 'initiative_limit' });

  // before anything that costs: the ceiling on lines nobody asked for. A cheap early refusal
  // only; the binding count is the one reserve() makes under the user's lock.
  if (init && (await initiativesToday(userId)) >= INITIATIVE_DAILY_MAX) {
    initiativeLimit();
    return;
  }

  // Size gate first, on the client's own text.
  //
  // Recall costs a database round trip and an embedding — real money — so it must not run
  // for a request that is going to be refused anyway. The full assembled prompt is checked
  // again below; this one only rejects what is already too big before the server adds
  // anything of its own.
  if (promptChars('', body.messages) > config.limits.maxTotalInputChars) {
    res.status(413).json({ error: 'conversation too long', limit: config.limits.maxTotalInputChars });
    return;
  }

  // Which model answers, decided before recall runs — for the same reason the size gate is
  // above it: recall costs an embedding, and a request that cannot be answered at all must
  // not pay for one.
  //
  // This also used to sit outside every try block. With all chat models disabled — one
  // toggle in the admin panel — modelForUser threw a plain Error into express's handler,
  // and everybody was told "internal error" for what is an owner pausing the service.
  let model;
  try {
    [, model] = await Promise.all([refillIfDue(userId), modelForUser(userId)]);
  } catch (e) {
    if (e instanceof NoModelAvailable) {
      log.error('no enabled chat model — the service is answering nobody', { req: req.id });
      res.status(503).json({ error: 'the service is paused right now', code: 'service_paused' });
      return;
    }
    throw e;
  }
  sw.lap('model');

  // What the server knows about this user, recalled before the prompt is assembled: the
  // server-side profile (the client's copy only fills its gaps), durable facts and the last
  // conversations' summaries.
  //
  // Best-effort — a database or embedding hiccup costs the reply its context, not the reply
  // itself.
  // an initiative answers no user turn, so there is nothing to search memory with
  const lastUser = init ? '' : [...body.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const clientProfile = body.profile ?? undefined;
  let mem: TurnMemory = clientOnlyMemory(clientProfile);
  try {
    mem = await memoryContext(userId, body.session_id ?? null, lastUser, clientProfile);
  } catch (e) {
    log.warn('memory recall failed; answering without it', { req: req.id, user: userId, err: (e as Error).message });
  }
  sw.lap('memory');

  // Tools on offer this turn: every tool, minus memory tools when memory is off, minus what
  // is not cleared for a child. Best-effort like recall — a failed gate costs the
  // turn its tools, not the reply.
  let offered: ToolDef[] = [];
  try {
    if (!init) {
      offered = toolsForTurn({ audience: mem.profile.audience ?? null, memoryMode: mem.memoryMode });
    }
  } catch (e) {
    log.warn('tool gating failed; answering without tools', { req: req.id, user: userId, err: (e as Error).message });
  }
  sw.lap('tools');

  // The prompt the provider will see, built here — so the reservation below is computed
  // from the real thing rather than from whatever the client thought it was sending.
  // The per-turn part rides in the last user message (see ai/prompt.ts); `body.messages`
  // stays the client's raw text, which is what gets stored.
  // a frame is attached only where it can be read; otherwise the turn is plain text
  const seeing = Boolean(body.image && model.vision && !init);
  const parts: PromptParts = {
    lang: body.lang ?? 'en',
    persona: body.persona ?? 'default',
    profile: mem.profile,
    notes: body.notes,
    memory: mem.memory,
    summaries: mem.summaries,
    working: mem.working,
    // an initiative has its own pick (below); offering these too would spend them unasked
    recent: init ? undefined : mem.recent,
    clock: { timezone: mem.profile.timezone ?? body.tz ?? null, lastTalkAt: mem.lastTalkAt, fresh: mem.fresh },
    history: body.messages,
    voice: body.voice,
    needs: body.needs,
    mood: body.mood,
    seeing,
    extra: body.extra,
    userText: lastUser,
  };
  const promptFor = (tools: ToolDef[]): string => buildSystemPrompt({ ...parts, tools: tools.map((t) => t.name) });
  let facts: RecallPick[] = [];
  if (init?.kind === 'recall' && mem.memoryMode !== 'off') {
    facts = await recallFacts(userId).catch(() => []);
  }
  const offeredIds = init ? facts.map((f) => f.id) : mem.offeredIds;
  const messages: ChatMessage[] = tidyTurns(init
    ? initiativeMessages(body.messages, buildTurnContext(parts), initiativeInstruction(init, facts.map((f) => f.text), aftermath(body.messages)))
    : withTurnContext(body.messages, buildTurnContext(parts)));
  if (seeing) attachImage(messages, { mime: 'image/jpeg', data: body.image! });
  const imageTokens = seeing ? VISION_IMAGE_TOKENS : 0;
  let system = promptFor(offered);
  if (offered.length && promptChars(system, messages) > config.limits.maxTotalInputChars) {
    // the tool guidance must not be what turns a conversation away
    offered = [];
    system = promptFor(offered);
  }

  const totalChars = promptChars(system, messages);
  if (totalChars > config.limits.maxTotalInputChars) {
    res.status(413).json({ error: 'conversation too long', limit: config.limits.maxTotalInputChars });
    return;
  }

  // one atomic step: rate limit + worst-case credit reservation + a pending audit row.
  // Parallel requests from the same user serialise here, so none of them can slip past a
  // check that another one has not yet recorded.
  //
  // A tool turn reserves once for all of its steps (ai/tool-loop.ts), so it is still one row
  // and one tick of the rate limit. When that bigger reservation does not fit the balance but
  // a plain reply would, the turn goes out without tools rather than being refused: running
  // low should cost the extras, not the conversation.
  const maxOut = init ? Math.min(model.max_output_tokens, INITIATIVE_MAX_OUT) : model.max_output_tokens;
  // A foreign or closed session id must not end up as a fact's source. Read alongside the
  // reservation rather than after it: it is only needed once the tool loop starts.
  const ownSessionP: Promise<number | null> = offered.length && body.session_id
    ? one<{ id: number }>(
        'SELECT id FROM sessions WHERE id = $1 AND user_id = $2 AND ended_at IS NULL', [body.session_id, userId],
      ).then((r) => r?.id ?? null, () => null)
    : Promise.resolve(null);
  let held: Reservation | undefined;
  try {
    if (offered.length) {
      const worst = worstToolTurnTokens(model, system, messages, offered.map(toolSpec));
      try {
        held = await reserve({
          userId, model, system, messages,
          // every step resends the frame
          worstInTokens: worst.inTokens + MAX_STEPS * imageTokens, worstOutTokens: worst.outTokens,
          requestId: req.id ?? null, sessionId: body.session_id ?? null,
        });
      } catch (e) {
        if (!(e instanceof OutOfCredits)) throw e;
        offered = [];
        system = promptFor(offered);
      }
    }
    held ??= await reserve({
      userId, model, system, messages,
      kind: init ? 'initiative' : 'chat',
      worstInTokens: imageTokens ? estimateTokens(promptChars(system, messages), model.chars_per_token) + imageTokens : undefined,
      worstOutTokens: init ? maxOut : undefined,
      cap: init ? { max: INITIATIVE_DAILY_MAX } : undefined,
      requestId: req.id ?? null, sessionId: body.session_id ?? null,
    });
  } catch (e) {
    if (e instanceof DailyCapReached) {
      initiativeLimit();
      return;
    }
    if (e instanceof RateLimited) {
      res.setHeader('Retry-After', String(e.retryAfter));
      res.status(429).json({ error: 'rate limit reached', code: 'rate_limited', retry_after: e.retryAfter });
      return;
    }
    if (e instanceof OutOfCredits) {
      // `code` and `resets_at` are the contract; the English sentence is a fallback for
      // anything that has not learned the code yet. The client localises on the code —
      // user-facing text belongs in the 15 dictionaries, not in this file.
      res.status(402).json({
        error: 'monthly limit reached',
        code: 'monthly_limit_reached',
        credits_micros: e.balance,
        resets_at: e.resetsAt,
      });
      return;
    }
    throw e;
  }
  sw.lap('reserve');

  // From here the turn is paid for and will be answered; a streaming client gets its headers now.
  // A client that disconnects mid-stream does not abort the provider call: the tokens are
  // being generated either way, and settle needs the final usage to charge them.
  const live = () => !res.writableEnded && !res.destroyed;
  const send = (event: string, data: unknown) => {
    if (live()) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  let shown = '';
  let onText: ((raw: string) => void) | undefined;
  const stream = body.stream && !init;
  if (stream) {
    res.status(200);
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    // no-transform: a compressing proxy must not sit on the stream waiting for a full block
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();
    res.write(': ok\n\n');
    let mood = '';
    onText = (raw) => {
      // the face's first emotion as soon as it is written; `done` still carries the whole list
      if (!mood) {
        mood = partialReplyMood(raw) ?? '';
        if (mood) {
          sw.mark('first_mood');
          send('mood', { name: mood });
        }
      }
      const partial = partialReplyText(raw);
      // an opener the final trim would remove is held back rather than shown and taken away
      if (partial === null || fillerPending(partial)) return;
      const text = trimLeading(partial);
      if (text === shown) return;
      sw.mark('first_text');
      shown = text;
      send('text', { text });
    };
  }

  const started = Date.now();
  const callArgs = {
    provider: model.provider,
    modelId: model.model_id,
    system,
    messages,
    temperature: body.temperature,
    topP: body.top_p,
    topK: body.top_k,
    maxTokens: maxOut,
    charsPerToken: model.chars_per_token,
    paramStyle: model.param_style,
    reasoning: model.reasoning_floor,
    // a bare row id: groups one user's requests on a provider's cache without naming them
    cacheKey: `u${userId}`,
    json: true,
    onText,
  };

  try {
    let turn: TurnOutcome;
    if (offered.length) {
      const ownSession = await ownSessionP;
      const audience = mem.profile.audience ?? null;
      turn = await runToolLoop({
        call: callArgs,
        tools: offered,
        ctx: {
          userId,
          lang: body.lang ?? 'en',
          timezone: mem.profile.timezone ?? body.tz ?? null,
          audience,
          memoryMode: mem.memoryMode,
          sessionId: ownSession,
          location: audience === 'child' ? null : mem.profile.location ?? null,
          requestId: req.id ?? null,
        },
        // names only, from the offered list: never arguments, never what came back
        onTool: stream ? (name) => {
          if (offered.some((t) => t.name === name)) send('tool', { name });
        } : undefined,
      });
    } else {
      const r = await callProvider(callArgs);
      turn = {
        raw: r.raw,
        use: {
          in: r.inTokens, out: r.outTokens, cacheRead: r.cacheReadTokens, cacheWrite: r.cacheWriteTokens,
          providerCostMicros: r.providerCostMicros,
        },
        estimated: r.estimated,
        tools: [],
        remindersChanged: false,
      };
    }

    sw.lap('provider');
    turn.raw = cleanReplyRaw(turn.raw);
    const { cost, remaining } = await settle({
      userId,
      res: held,
      use: turn.use,
      estimated: turn.estimated, ok: true, latencyMs: Date.now() - started,
    });
    sw.lap('settle');

    // Persisting is outside the try that guards the provider call, and has its own catch.
    //
    // It used to share that try. A database hiccup while writing the transcript therefore
    // threw into the error path, which settled the call as a failure and answered 502 — for
    // a call that had already happened and already been charged. The user lost the reply
    // and spent again on retry. A lost transcript is worth less than that.
    let sessionId: number | null = null;
    try {
      // an initiative stores only what Tomi said; nothing is recorded as the user's
      sessionId = await persist(userId, body.session_id, init ? [] : body.messages, turn.raw, mem.memoryMode);
    } catch (e) {
      log.error('storing the exchange failed; the reply was still delivered', {
        req: req.id, user: userId, err: (e as Error).message,
      });
    }

    // Extraction runs after the response is on its way out — the user is not waiting on it,
    // and a failure here must never turn a delivered reply into an error.
    sw.lap('persist');
    if (sessionId) void afterTurn(userId, sessionId, init ? [...mem.factIds, ...offeredIds] : mem.factIds, offeredIds, !init && body.messages.length > 2, !init);

    if (!init) void recordEvent({ req, kind: 'message', userId, sessionId });
    if (body.needs) {
      saveNeeds(userId, body.needs).catch((e) =>
        log.warn('storing needs failed', { req: req.id, user: userId, err: (e as Error).message }));
    }

    const reply = {
      raw: turn.raw,
      session_id: sessionId,
      usage: {
        in_tokens: turn.use.in,
        out_tokens: turn.use.out,
        cache_read_tokens: turn.use.cacheRead,
        cache_write_tokens: turn.use.cacheWrite,
        cost_micros: cost,
        estimated: turn.estimated,
      },
      credits_micros: held.unlimited ? null : remaining,
      model: model.label,
      // for a small "used a tool" indicator; names only, never arguments or results
      tools: turn.tools,
      // the client re-reads GET /api/reminders when this is set
      reminders_changed: turn.remindersChanged,
      // the client sizes its cached history window from these (ai/history.ts)
      history: { max_messages: config.limits.maxMessages, max_chars: config.limits.maxHistoryChars },
      // whether the frame was read: false tells the client this model is blind today
      ...(body.image ? { vision: seeing } : {}),
      ...(init ? { initiative_left: held.capLeft ?? 0 } : {}),
    };
    if (stream) {
      send('done', reply);
      res.end();
    } else res.json(reply);
    log.info('chat turn', {
      req: req.id, provider: model.provider, model: model.model_id, ...sw.fields(),
      stream: !!stream, initiative: init?.kind, tools_offered: offered.length, tools_run: turn.tools.length,
      history: body.messages.length, history_dropped: fitted.dropped,
      in: turn.use.in, out: turn.use.out, cache_read: turn.use.cacheRead ?? 0, cache_write: turn.use.cacheWrite ?? 0,
    });
  } catch (e) {
    // A tool turn that fails on a later step has already consumed the earlier ones, and the
    // provider bills those; everything else failed before any token was spent.
    const partial = e instanceof ToolLoopError ? e : null;
    const err = (partial ? partial.inner : e) as Error;
    // the full message goes to the ledger and the log; the client gets a generic one,
    // because provider errors quote our API key back at us
    await settle({
      userId, res: held, use: partial?.use ?? { in: 0, out: 0 }, estimated: partial?.estimated ?? false,
      ok: false, error: redactSecrets(err?.message ?? 'failed').slice(0, 500), latencyMs: Date.now() - started,
    });
    log.error('provider call failed', {
      req: req.id, user: userId, provider: model.provider, model: model.model_id,
      err: redactSecrets(err?.message ?? 'failed'), ...sw.fields(),
    });
    const error = err instanceof ProviderError ? err.publicMessage : 'the model is unavailable right now';
    if (stream) {
      send('error', { error, status: 502 });
      res.end();
    } else res.status(502).json({ error });
  }
});

interface TurnOutcome {
  raw: string;
  use: TurnUse;
  estimated: boolean;
  tools: { name: string; ok: boolean }[];
  remindersChanged: boolean;
}

/**
 * Recall bookkeeping and extraction after the turn: cheap, capped, and never in the user's way.
 *
 * Fire-and-forget on purpose. The reply has already been sent; whether the model found a
 * fact worth keeping is not something the person is waiting to hear about.
 */
async function afterTurn(
  userId: number,
  sessionId: number,
  factIds: number[],
  offeredIds: number[],
  useful: boolean,
  extract: boolean,
): Promise<void> {
  try {
    await noteRecall(factIds, sessionId, offeredIds);
    // the user kept talking after a reply built on these facts: weak, free evidence that
    // recalling them was the right call
    if (useful) await markUseful(sessionId);
  } catch (e) {
    log.warn('recording recall failed', { user: userId, session: sessionId, err: (e as Error).message });
  }
  if (!extract) return;
  try {
    await extractSession(userId, sessionId);
  } catch (e) {
    log.warn('post-turn extraction failed', { user: userId, session: sessionId, err: (e as Error).message });
  }
}

/**
 * Store the exchange according to the user's memory mode.
 *
 * All four values mean something now. They used to mean one thing: 'full' stored the
 * conversation and the other three — including the default — stored nothing at all, which
 * is why a switch labelled "memory" did nothing for almost everyone who ever saw it.
 *
 *   off       nothing leaves the device
 *   important facts only; no transcript is kept
 *   summary   transcript kept for the session, then reduced to facts and a summary, and
 *             dropped
 *   full      transcript kept, subject to the retention window
 *
 * 'important' still needs a session row and the last messages: that is what extraction
 * reads. The difference is that the retention job clears its transcript as soon as the
 * session closes.
 */
async function persist(
  userId: number,
  sessionId: number | null | undefined,
  messages: { role: 'user' | 'assistant'; content: string }[],
  raw: string,
  /** already read this turn; null = unknown, read it here */
  memoryMode: string | null,
): Promise<number | null> {
  const mode = memoryMode
    ?? (await one<{ memory_mode: string }>('SELECT memory_mode FROM users WHERE id = $1', [userId]))?.memory_mode;
  if (mode === 'off') return null;

  return tx(async (c) => {
    let sid = Number(sessionId) || 0;
    if (sid) {
      // Never write into someone else's session — nor into a closed one. A closed session has
      // been extracted and summarised, and its transcript is due for the retention purge;
      // turns appended to it afterwards would be purged unread. The client adopts the new
      // session_id from the response.
      const own = await c.query(
        'SELECT 1 FROM sessions WHERE id = $1 AND user_id = $2 AND ended_at IS NULL', [sid, userId]);
      if (!own.rowCount) sid = 0;
    }
    if (!sid) {
      const s = await c.query<{ id: number }>('INSERT INTO sessions(user_id) VALUES($1) RETURNING id', [userId]);
      sid = s.rows[0].id;
    }

    const last = messages[messages.length - 1];
    const userTurn = last?.role === 'user';
    if (userTurn) {
      await c.query('INSERT INTO messages(session_id, role, content) VALUES($1,$2,$3)', [sid, 'user', last.content]);
    }
    // the spoken reply, not the protocol envelope — see ai/reply.ts
    const said = replyText(raw);
    if (said) {
      await c.query('INSERT INTO messages(session_id, role, content) VALUES($1,$2,$3)', [sid, 'assistant', said]);
    }

    // keeps the idle-session sweeper honest and gives the admin panel a session length
    // without counting rows in messages every time it is asked
    await c.query(
      `UPDATE sessions SET last_activity_at = now(), message_count = message_count + $2 WHERE id = $1`,
      [sid, (userTurn ? 1 : 0) + (said ? 1 : 0)],
    );
    return sid;
  });
}

/**
 * The models the owner enabled, and which of them is answering. The choice is stored on the
 * user, so `/api/chat` never reads a model name from a request body; modelForUser re-checks
 * it every turn, so a model switched off later demotes the choice instead of failing.
 */
chatRouter.get('/models', async (req, res) => {
  res.json({ models: await modelsForUser(req.user!.id) });
});

const Select = z.object({
  /** null hands the user back to the default */
  id: z.coerce.number().int().positive().nullable(),
});

chatRouter.post('/models/select', async (req, res) => {
  const p = Select.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'bad model id' });
    return;
  }
  if (!(await selectModel(req.user!.id, p.data.id))) {
    res.status(404).json({ error: 'no such model', code: 'model_unavailable' });
    return;
  }
  res.json({ models: await modelsForUser(req.user!.id) });
});

const Id = z.coerce.number().int().positive();

chatRouter.get('/sessions', async (req, res) => {
  res.json(
    await q('SELECT id, started_at, ended_at FROM sessions WHERE user_id = $1 ORDER BY id DESC LIMIT 100', [
      req.user!.id,
    ]),
  );
});

chatRouter.delete('/sessions/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }
  await q('DELETE FROM sessions WHERE id = $1 AND user_id = $2', [id.data, req.user!.id]);
  res.json({ ok: true });
});
