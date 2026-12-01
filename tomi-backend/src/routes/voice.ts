import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db/pool.js';
import {
  reserve, settle, refillIfDue, costMicros,
  OutOfCredits, RateLimited, type ModelRow,
} from '../billing.js';
import { ProviderError, redactSecrets } from '../ai/providers.js';
import { log } from '../log.js';
import { recordEvent } from '../telemetry.js';

export const voiceRouter = Router();

/**
 * Speech, synthesised on the server.
 *
 * It used to happen in the browser, against the provider, with the key in the page — so it
 * was gated to localhost and therefore did not exist in production at all. The gate was
 * right; the design was the problem.
 *
 * Billing is per character rather than per token, which is why `models.unit` exists. The
 * reservation is exact here, unusually: the length of the text is known before the call, so
 * there is nothing to estimate and nothing to refund.
 *
 * Which provider answers is a row in `models`, not a constant in this file — see
 * `endpoint()` below and migration 014. Renting speech from an API is far cheaper than
 * renting a VPS big enough to run the models: a box that transcribes comfortably costs more
 * per month than a year of Groq at this scale.
 */
const Body = z.object({
  text: z.string().min(1).max(2000),
  voice: z.string().max(40).optional(),
});

const VOICE_SAFE = /^[a-zA-Z0-9_-]{1,40}$/;

/**
 * The voice that will actually speak.
 *
 * Every provider names its voices differently — "nova" at OpenAI, "Eve" at xAI, a
 * 20-character id at ElevenLabs — and the client cannot know which row the admin has
 * enabled today. So the client's preference is honoured only when the row lists it;
 * anything else degrades to the row's own default instead of a 502 from the provider.
 * VOICE_SAFE stays load-bearing here: for ElevenLabs the voice ends up in the URL path.
 */
export function pickVoice(model: Pick<ModelRow, 'voices'>, requested?: string): string {
  const allowed = (model.voices ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (requested && VOICE_SAFE.test(requested) && (allowed.length === 0 || allowed.includes(requested))) {
    return requested;
  }
  return allowed[0] ?? 'nova';
}

/**
 * Where this model actually lives.
 *
 * Every speech API worth using speaks OpenAI's shape — `/audio/transcriptions` and
 * `/audio/speech` — so which company (or which container) answers is a URL and a key, both
 * of which belong in the models table rather than in this file. That is what makes it
 * possible to pay Groq nine times less than OpenAI for the same Whisper, or to point the
 * row at our own box later, without touching a line of this route.
 *
 * `local` needs no key: nothing outside the network is being paid.
 */
function endpoint(model: ModelRow, path: string): { url: string; key: string } {
  const base = (model.base_url ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  if (model.provider === 'local') return { url: `${base}${path}`, key: '' };

  const key = config.keys[model.provider] ?? '';
  if (!key) throw new ProviderError(`no server-side key configured for provider "${model.provider}"`);
  return { url: `${base}${path}`, key };
}

const authHeader = (key: string): Record<string, string> =>
  key ? { authorization: `Bearer ${key}` } : {};

/**
 * The two ways a reservation says no, answered identically on both voice routes.
 *
 * Every refusal carries a `code`: the client localises on that, in fifteen languages, and
 * an English sentence from this file would only ever be the fallback. `resets_at` is the
 * difference between "you are out of money" and the truth, which is that the month's
 * ceiling refills on the first.
 *
 * Returns true when it answered, so the caller rethrows anything it did not recognise.
 */
function refuse(res: express.Response, e: unknown): boolean {
  if (e instanceof RateLimited) {
    res.setHeader('Retry-After', String(e.retryAfter));
    res.status(429).json({ error: 'rate limit reached', code: 'rate_limited', retry_after: e.retryAfter });
    return true;
  }
  if (e instanceof OutOfCredits) {
    res.status(402).json({
      error: 'monthly limit reached',
      code: 'monthly_limit_reached',
      credits_micros: e.balance,
      resets_at: e.resetsAt,
    });
    return true;
  }
  return false;
}

async function ttsModel(): Promise<ModelRow> {
  const m = await one<ModelRow>(`SELECT * FROM models WHERE is_default AND enabled AND kind = 'tts'`);
  if (!m) throw new ProviderError('voice is not enabled on this server');
  return m;
}

voiceRouter.post('/tts', async (req, res) => {
  const p = Body.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'text required, 2000 chars max' });
    return;
  }
  const userId = req.user!.id;

  let model: ModelRow;
  try {
    model = await ttsModel();
  } catch {
    // disabled on purpose until someone verifies the price — say so plainly rather than
    // failing in a way that reads like a bug
    res.status(503).json({ error: 'voice is not enabled on this server', code: 'feature_unavailable' });
    return;
  }

  await refillIfDue(userId);

  // Characters, not tokens: one "token" here is one character, so the reservation is the
  // real cost and settle has nothing to give back.
  const chars = p.data.text.length;
  const exact = costMicros(model, { in: chars, out: 0 });

  let held;
  try {
    held = await reserve({
      userId, model, system: '', messages: [{ content: p.data.text }], kind: 'tts',
      requestId: req.id ?? null,
    });
  } catch (e) {
    if (refuse(res, e)) return;
    throw e;
  }

  const started = Date.now();
  try {
    const voice = pickVoice(model, p.data.voice);

    // ElevenLabs is the one voice good enough to justify a second API dialect: the voice
    // id lives in the URL path, the key in its own header, the model in the body. Everyone
    // else speaks OpenAI's /audio/speech shape and shares one request.
    let r: Response;
    if (model.provider === 'elevenlabs') {
      const { url, key } = endpoint(model, `/text-to-speech/${voice}`);
      r = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(config.providerTimeoutMs),
        headers: { 'content-type': 'application/json', 'xi-api-key': key },
        body: JSON.stringify({ text: p.data.text, model_id: model.model_id }),
      });
    } else {
      const { url, key } = endpoint(model, '/audio/speech');
      r = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(config.providerTimeoutMs),
        headers: { 'content-type': 'application/json', ...authHeader(key) },
        body: JSON.stringify({ model: model.model_id, voice, input: p.data.text }),
      });
    }
    if (!r.ok) {
      const j: any = await r.json().catch(() => ({}));
      // ElevenLabs wraps its errors in `detail`, everyone OpenAI-shaped in `error`
      throw new ProviderError(j?.error?.message ?? j?.detail?.message ?? `HTTP ${r.status}`, r.status);
    }

    const audio = Buffer.from(await r.arrayBuffer());
    await settle({
      userId, res: held, use: { in: chars, out: 0 },
      estimated: false, ok: true, latencyMs: Date.now() - started,
    });

    void recordEvent({ req, kind: 'voice', userId, meta: { chars } });

    // audio, not JSON — and never cached: it is per user and it was paid for
    res.setHeader('content-type', 'audio/mpeg');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-cost-micros', String(exact));
    res.send(audio);
  } catch (e) {
    const err = e as Error;
    await settle({
      userId, res: held, use: { in: 0, out: 0 }, estimated: false,
      ok: false, error: redactSecrets(err.message).slice(0, 500), latencyMs: Date.now() - started,
    });
    log.error('tts call failed', { req: req.id, user: userId, err: redactSecrets(err.message) });
    res.status(502).json({
      error: e instanceof ProviderError ? e.publicMessage : 'the voice service is unavailable right now',
    });
  }
});

/**
 * Speech, transcribed on the server.
 *
 * The browser path (Web Speech API) still exists and is free, but it only works in Chrome
 * and Safari and ships the audio to whoever made the browser. This endpoint works
 * everywhere the microphone does and bills through the same ledger as everything else.
 *
 * The client sends a WAV it encoded itself from raw capture — one fixed, parseable format
 * instead of whatever container each browser's MediaRecorder felt like producing. Duration
 * comes from the file header, not from a client-declared number: the byte rate and length
 * are what the provider will actually hear, so they are what the reservation is priced on.
 */
async function sttModel(): Promise<ModelRow> {
  const m = await one<ModelRow>(`SELECT * FROM models WHERE is_default AND enabled AND kind = 'stt'`);
  if (!m) throw new ProviderError('speech recognition is not enabled on this server');
  return m;
}

/** ≈1000 audio tokens per minute is the provider's own arithmetic; 25/s adds the margin. */
const AUDIO_TOKENS_PER_SEC_WORST = 25;
const AUDIO_TOKENS_PER_SEC_TYPICAL = 17;
const MAX_STT_MS = 60_000;
const MIN_STT_MS = 300;

/** The canonical 44-byte header the client writes. Returns null on anything else. */
function wavDuration(buf: Buffer): { ms: number } | null {
  if (buf.length < 44 + 100) return null; // header plus at least a token amount of audio
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  if (buf.toString('ascii', 12, 16) !== 'fmt ') return null;
  const byteRate = buf.readUInt32LE(28);
  // 8 kHz mono 16-bit up to 48 kHz stereo 32-bit; anything outside is a lie or a bug
  if (byteRate < 16_000 || byteRate > 384_000) return null;
  return { ms: Math.round(((buf.length - 44) / byteRate) * 1000) };
}

voiceRouter.post('/stt', express.raw({ type: 'audio/wav', limit: '4mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) {
    res.status(415).json({ error: 'send audio/wav' });
    return;
  }
  const dur = wavDuration(req.body);
  if (!dur || dur.ms < MIN_STT_MS) {
    res.status(400).json({ error: 'not a usable WAV clip' });
    return;
  }
  if (dur.ms > MAX_STT_MS) {
    res.status(400).json({ error: 'clip too long', max_ms: MAX_STT_MS });
    return;
  }
  const userId = req.user!.id;

  let model: ModelRow;
  try {
    model = await sttModel();
  } catch {
    res.status(503).json({
      error: 'speech recognition is not enabled on this server', code: 'feature_unavailable',
    });
    return;
  }

  await refillIfDue(userId);

  const secs = dur.ms / 1000;

  // Two ways a transcription is sold, and they need different arithmetic. Per-second rows
  // (Groq, and anything self-hosted) are exact: the duration is known before the call and
  // the provider's own per-request floor sits in the table, so the reservation is the final
  // price and settle has nothing to refund. Token-priced rows (OpenAI) still have to
  // reserve high and close on what the response reports.
  const perSecond = model.unit === 'second';
  const billedSeconds = Math.max(model.min_billed_units ?? 0, Math.ceil(secs));

  let held;
  try {
    held = await reserve({
      userId, model, system: '', messages: [], kind: 'stt',
      worstInTokens: perSecond ? billedSeconds : Math.ceil(secs * AUDIO_TOKENS_PER_SEC_WORST) + 8,
      requestId: req.id ?? null,
    });
  } catch (e) {
    if (refuse(res, e)) return;
    throw e;
  }

  const started = Date.now();
  try {
    const { url, key } = endpoint(model, '/audio/transcriptions');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(req.body)], { type: 'audio/wav' }), 'audio.wav');
    form.append('model', model.model_id);
    form.append('response_format', 'json');
    // the user's chosen language, when the client names one — it steers the decoder and
    // stops a Russian sentence coming back romanised
    const lang = String(req.headers['x-stt-lang'] ?? '');
    if (/^[a-z]{2}$/.test(lang)) form.append('language', lang);

    const r = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(config.providerTimeoutMs),
      headers: authHeader(key),
      body: form,
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new ProviderError(j?.error?.message ?? `HTTP ${r.status}`, r.status);

    const text = String(j?.text ?? '').trim();
    // gpt-4o-*-transcribe reports real token usage; whisper-1 does not, so fall back to the
    // same arithmetic the reservation used and mark the row estimated
    const usage = j?.usage && typeof j.usage.input_tokens === 'number' ? j.usage : null;
    const use = perSecond
      ? { in: billedSeconds, out: 0 }
      : usage
        ? { in: Number(usage.input_tokens) || 0, out: Number(usage.output_tokens) || 0 }
        : { in: Math.ceil(secs * AUDIO_TOKENS_PER_SEC_TYPICAL), out: Math.ceil(text.length / 4) };
    const settled = await settle({
      userId, res: held, use, estimated: !perSecond && !usage, ok: true,
      latencyMs: Date.now() - started,
    });

    void recordEvent({ req, kind: 'voice', userId, meta: { ms: dur.ms, stt: true } });

    res.setHeader('x-cost-micros', String(settled.cost));
    res.json({ text });
  } catch (e) {
    const err = e as Error;
    await settle({
      userId, res: held, use: { in: 0, out: 0 }, estimated: false,
      ok: false, error: redactSecrets(err.message).slice(0, 500), latencyMs: Date.now() - started,
    });
    log.error('stt call failed', { req: req.id, user: userId, err: redactSecrets(err.message) });
    res.status(502).json({
      error: e instanceof ProviderError ? e.publicMessage : 'speech recognition is unavailable right now',
    });
  }
});
