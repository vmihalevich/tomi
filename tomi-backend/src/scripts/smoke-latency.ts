/**
 * Time to first word: reasoning switched off in every dialect, the partial-reply reader, the
 * streaming parsers against recorded event streams, small-talk recall, and SSE over HTTP with
 * billing settled on the final usage.
 */
import {
  anthropicBody, googleBody, openAiBody, callProvider, readSse, setProviderOverride, ProviderError,
  type CallArgs,
} from '../ai/providers.js';
import { partialReplyText, partialReplyMood } from '../ai/stream-text.js';
import { isSmallTalk } from '../memory/recall.js';
import { config } from '../config.js';
import { q, one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const json = (v: unknown) => JSON.stringify(v);

/** A fetch Response whose body arrives in exactly these chunks. */
function sse(chunks: string[]): Response {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const ev = (data: unknown, event?: string) => `${event ? `event: ${event}\n` : ''}data: ${json(data)}\n\n`;

export async function latencySuite(check: Check, _call: Call, baseUrl: string): Promise<void> {
  // ---- reasoning off, per dialect ----
  const base: CallArgs = {
    provider: 'anthropic', modelId: 'claude-haiku-4-5-20251001', system: 'S', maxTokens: 400,
    temperature: 0.8, topP: 0.9, topK: 40, messages: [{ role: 'user', content: 'hi' }],
  };
  const an = anthropicBody(base) as any;
  check('Anthropic: thinking is switched off explicitly, and top_p never rides beside temperature',
    json(an.thinking) === json({ type: 'disabled' }) && an.temperature === 0.8 && !('top_p' in an), json(an));
  const anR = anthropicBody({ ...base, modelId: 'claude-sonnet-5', paramStyle: 'reasoning' }) as any;
  check('Anthropic reasoning rows (Sonnet 5, Opus 4.8) carry no sampling parameters at all',
    !('temperature' in anR) && !('top_p' in anR) && !('top_k' in anR) && anR.thinking?.type === 'disabled', json(anR));
  const anLow = anthropicBody({ ...base, paramStyle: 'reasoning', reasoning: 'low' }) as any;
  const anBt = anthropicBody({ ...base, paramStyle: 'reasoning', reasoning: 'between_tools' }) as any;
  const anOmit = anthropicBody({ ...base, reasoning: 'omit' }) as any;
  check('Anthropic floors: effort for a model that cannot stop thinking, between_tools, omit',
    json(anLow.output_config) === json({ effort: 'low' }) && !('thinking' in anLow) &&
      anBt.thinking?.type === 'between_tools' && !('thinking' in anOmit) && !('output_config' in anOmit));

  const g = (modelId: string, reasoning?: string) =>
    json((googleBody({ ...base, provider: 'google', modelId, reasoning }) as any).generationConfig.thinkingConfig);
  check('Gemini: 2.5 Flash budget 0, 2.5 Pro its 128 floor, 3.x level low, pre-2.5 nothing',
    g('gemini-2.5-flash') === json({ thinkingBudget: 0 }) && g('gemini-2.5-flash-lite') === json({ thinkingBudget: 0 }) &&
      g('gemini-2.5-pro') === json({ thinkingBudget: 128 }) && g('gemini-3-flash-preview') === json({ thinkingLevel: 'low' }) &&
      g('gemini-2.0-flash') === undefined,
    [g('gemini-2.5-flash'), g('gemini-2.5-pro'), g('gemini-3-flash-preview'), g('gemini-2.0-flash')].join(' '));
  check('Gemini floors: a word is a level, a number is a budget',
    g('gemini-3-flash-preview', 'minimal') === json({ thinkingLevel: 'minimal' }) && g('gemini-2.5-flash', '512') === json({ thinkingBudget: 512 }));

  const o = (a: Partial<CallArgs>) => openAiBody({ ...base, ...a }) as any;
  const or = o({ provider: 'openrouter', modelId: 'anthropic/claude-haiku-4.5' });
  const orR = o({ provider: 'openrouter', modelId: 'openai/gpt-5.6-luna', paramStyle: 'reasoning' });
  check('OpenRouter: reasoning off through its unified object, never the bare OpenAI field',
    json(or.reasoning) === json({ effort: 'none' }) && !('reasoning_effort' in or) &&
      json(orR.reasoning) === json({ effort: 'none' }) && !('reasoning_effort' in orR), json(orR));
  check('OpenRouter floor for a model that must think',
    json(o({ provider: 'openrouter', modelId: 'x/y', reasoning: 'low' }).reasoning) === json({ effort: 'low' }));
  check('OpenAI: reasoning rows send effort none, or the row floor; omit sends nothing',
    o({ provider: 'openai', paramStyle: 'reasoning' }).reasoning_effort === 'none' &&
      o({ provider: 'openai', paramStyle: 'reasoning', reasoning: 'minimal' }).reasoning_effort === 'minimal' &&
      !('reasoning_effort' in o({ provider: 'openai', paramStyle: 'reasoning', reasoning: 'omit' })));
  check('xAI classic rows get no effort they did not ask for; DeepSeek, which thinks by default, gets none',
    !('reasoning_effort' in o({ provider: 'xai', modelId: 'grok-4' })) &&
      o({ provider: 'deepseek', modelId: 'deepseek-flash' }).reasoning_effort === 'none' &&
      o({ provider: 'xai', modelId: 'grok-4.7', reasoning: 'low' }).reasoning_effort === 'low');

  const claudeRows = await q<{ model_id: string; param_style: string }>(
    `SELECT model_id, param_style FROM models WHERE provider = 'anthropic' AND model_id IN ('claude-sonnet-5','claude-opus-4-8')`);
  check('migration 025 marks Sonnet 5 and Opus 4.8 as sampling-free',
    claudeRows.length === 2 && claudeRows.every((r) => r.param_style === 'reasoning'), json(claudeRows));
  const floors = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM models WHERE kind = 'chat' AND enabled AND reasoning_floor IS NOT NULL`);
  check('every enabled chat row runs with reasoning at the dialect default "off"', floors[0]?.n === 0, json(floors));

  // ---- the partial reply ----
  const p = partialReplyText;
  check('partial text: read while the string is still open',
    p('{"text":"Прив') === 'Прив' && p('```json\n{ "text" : "Hi') === 'Hi' && p('{"text":"Hi!","emotions":[') === 'Hi!');
  check('partial text: escapes decoded, a half-arrived one held back',
    p('{"text":"a\\"b\\n') === 'a"b\n' && p('{"text":"ab\\') === 'ab' && p('{"text":"x\\u00') === 'x' &&
      p('{"text":"x\\u00e9') === 'xé');
  check('partial text: nothing to show when text is null, late or absent',
    p('{"text":null') === null && p('{"emotions":[],"text":"hi"') === null && p('Hello there') === null && p('{"te') === null);
  check('partial text: capped like the final reply', p(`{"text":"${'a'.repeat(400)}`)?.length === 300);

  check('partial text: read after a leading face',
    p('{"face":"HAPPY","text":"Hi th') === 'Hi th' && p('{ "face" : "SAD" , "text" : "') === '' && p('{"face":"HAP') === null);
  const pm = partialReplyMood;
  check('partial mood: a leading face is read before any text',
    pm('{"face":"surprised","te') === 'SURPRISED' && pm('{"face":"SURPR') === null);
  check('partial mood: the first emotion once its name is whole, in any key order',
    pm('{"text":"Hi","emotions":[{"name":"happy"') === 'HAPPY' &&
      pm('{"text":"Hi","emotions":[ {"sec":3, "name":"SAD","x":1}') === 'SAD' &&
      pm('{"text":"Hi","emotions":[{"name":"HAP') === null && pm('{"text":"Hi","emo') === null);

  // ---- small talk skips the embedding ----
  check('small talk: greetings and acknowledgements in several languages',
    ['привет', 'Привет, Томи!', 'hi', 'ok thanks', 'спасибо)', 'hola', 'добрый вечер'].every(isSmallTalk));
  check('small talk: anything with content is searched',
    !['привет, как там мой кот Барсик?', 'what is 2+2', 'я устал', 'remember my birthday', ''].some(isSmallTalk));

  // ---- the SSE reader ----
  const got: string[] = [];
  await readSse(sse([': ok\r\n\r\nevent: a\r\nda', 'ta: {"x":1}\r\n\r\ndata: line1\ndata: line2\n\n', 'data: tail']),
    (d, e) => got.push(`${e}|${d}`));
  check('SSE reader: split chunks, CRLF, comments, multi-line data, an unterminated last event',
    json(got) === json(['a|{"x":1}', 'message|line1\nline2', 'message|tail']), json(got));

  // ---- streaming parsers against recorded streams (fetch stubbed, no network) ----
  const realFetch = globalThis.fetch;
  const keys = config.keys as Record<string, string | undefined>;
  const savedKeys = { ...keys };
  let sentBody: any = null;
  let sentUrl = '';
  const stub = (chunks: string[]) => {
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sentUrl = String(url);
      sentBody = JSON.parse(String(init.body));
      return sse(chunks);
    }) as typeof fetch;
  };
  try {
    keys.anthropic = keys.openai = keys.google = 'test-key';
    const snaps: string[] = [];
    const onText = (t: string) => snaps.push(t);

    stub([
      ev({ type: 'message_start', message: { usage: { input_tokens: 50, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0, output_tokens: 1 } } }),
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '{"text":"Hi' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '!"}' } }),
      ev({ type: 'content_block_stop', index: 0 }),
      ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu1', name: 'calculate', input: {} } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"expr' } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'ession":"2+2"}' } }),
      ev({ type: 'content_block_stop', index: 1 }),
      ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 30 } }),
      ev({ type: 'message_stop' }),
    ]);
    const ra = await callProvider({ ...base, onText });
    check('Anthropic stream: text, tool input and usage come back as a plain call would',
      sentBody.stream === true && ra.raw === '{"text":"Hi!"}' && ra.inTokens === 50 && ra.cacheReadTokens === 4000 &&
        ra.outTokens === 30 && !ra.estimated && ra.toolCalls[0]?.name === 'calculate' &&
        json(ra.toolCalls[0]?.args) === json({ expression: '2+2' }) && json(snaps) === json(['{"text":"Hi', '{"text":"Hi!"}']),
      json({ ra, snaps }));

    snaps.length = 0;
    stub([
      ev({ choices: [{ delta: { role: 'assistant', content: '' } }] }),
      ev({ choices: [{ delta: { content: '{"text":"Yo' } }] }),
      ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'get_time_info', arguments: '' } }] } }] }),
      ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{}' } }] } }] }),
      ev({ choices: [], usage: { prompt_tokens: 1200, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 1024 } } }),
      'data: [DONE]\n\n',
    ]);
    const ro = await callProvider({ ...base, provider: 'openai', modelId: 'gpt-5.6-luna', paramStyle: 'reasoning', onText });
    check('OpenAI stream: usage requested and read, tool-call fragments merged',
      sentBody.stream === true && sentBody.stream_options?.include_usage === true && sentBody.reasoning_effort === 'none' &&
        ro.raw === '{"text":"Yo' && ro.inTokens === 176 && ro.cacheReadTokens === 1024 && ro.outTokens === 9 &&
        ro.toolCalls[0]?.id === 'c1' && ro.toolCalls[0]?.rawArgs === '{}' && snaps.length === 1,
      json(ro));

    stub([ev({ error: { message: 'overloaded', code: 529 } })]);
    const failed = await callProvider({ ...base, provider: 'openai', modelId: 'm', onText }).then(() => null, (e) => e);
    check('a mid-stream error fails the call like an HTTP error would', failed instanceof ProviderError);

    snaps.length = 0;
    stub([
      ev({ candidates: [{ content: { role: 'model', parts: [{ text: '{"text":"Ho' }] } }] }),
      ev({ candidates: [{ content: { role: 'model', parts: [{ text: 'la"}' }] } }],
        usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 7, cachedContentTokenCount: 0 } }),
    ]);
    const rg = await callProvider({ ...base, provider: 'google', modelId: 'gemini-2.5-flash', onText });
    check('Gemini stream: the SSE endpoint, parts joined, last usage kept',
      sentUrl.endsWith(':streamGenerateContent?alt=sse') && rg.raw === '{"text":"Hola"}' && rg.inTokens === 300 &&
        rg.outTokens === 7 && sentBody.generationConfig?.thinkingConfig?.thinkingBudget === 0 && snaps.length === 2,
      json({ sentUrl, rg }));
  } finally {
    globalThis.fetch = realFetch;
    for (const k of Object.keys(keys)) if (!(k in savedKeys)) delete keys[k];
    Object.assign(keys, savedKeys);
  }

  // ---- SSE over HTTP ----
  const email = 'latency@test.io';
  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ($1,'x','summary') RETURNING id`, [email]))!;
  const tok = signToken({ id: u.id, email, role: 'user', token_version: 0 });
  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });

  const post = async (body: unknown) => {
    const r = await realFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify(body),
    });
    const events: { event: string; data: any }[] = [];
    if ((r.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
      await readSse(r, (d, e) => events.push({ event: e, data: JSON.parse(d) }));
      return { status: r.status, events, json: null as any, headers: r.headers };
    }
    return { status: r.status, events, json: await r.json().catch(() => null), headers: r.headers };
  };
  const RAW = '{"text":"Привет!","emotions":[{"name":"HAPPY","sec":3}]}';
  const lastRow = () => one<{ pending: boolean; ok: boolean; cost_micros: string }>(
    `SELECT pending, ok, cost_micros FROM usage_events WHERE user_id = $1 AND kind = 'chat' ORDER BY id DESC LIMIT 1`, [u.id]);

  setProviderOverride(async () => ({
    raw: RAW, toolCalls: [], inTokens: 800, outTokens: 25, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false,
  }));
  try {
    const s = await post({ stream: true, messages: [{ role: 'user', content: 'привет' }] });
    const text = s.events.find((e) => e.event === 'text');
    const done = s.events.find((e) => e.event === 'done');
    check('SSE: the reply text arrives as its own event before done',
      s.status === 200 && text?.data.text === 'Привет!' &&
        s.events.findIndex((e) => e.event === 'text') < s.events.findIndex((e) => e.event === 'done'), json(s.events));
    check('SSE: done carries the same payload as the JSON answer',
      done?.data.raw === RAW && typeof done?.data.session_id === 'number' && done?.data.usage?.out_tokens === 25 &&
        typeof done?.data.model === 'string' && Array.isArray(done?.data.tools));
    check('SSE: no proxy may buffer or transform the stream',
      (s.headers.get('cache-control') ?? '').includes('no-transform') && s.headers.get('x-accel-buffering') === 'no');
    const row = await lastRow();
    check('SSE: the turn is settled on the final usage', row?.pending === false && row.ok === true && Number(row.cost_micros) > 0, json(row));

    const plain = await post({ messages: [{ role: 'user', content: 'привет' }] });
    check('without stream the answer is the old JSON body', plain.status === 200 && plain.json?.raw === RAW && !plain.events.length);

    const bad = await post({ stream: true, messages: [] });
    check('a refusal before the reservation stays a plain JSON status', bad.status === 400 && !bad.events.length && !!bad.json?.error);

    setProviderOverride(async () => { throw new ProviderError('upstream said no: sk-secret-1234567890', 500); });
    const err = await post({ stream: true, messages: [{ role: 'user', content: 'привет' }] });
    const e = err.events.find((x) => x.event === 'error');
    const failedRow = await lastRow();
    check('SSE: a provider failure is an error event with the public message only',
      e?.data.status === 502 && typeof e?.data.error === 'string' && !json(err.events).includes('sk-secret'), json(err.events));
    check('SSE: the failed turn is settled and refunded', failedRow?.pending === false && failedRow.ok === false && Number(failedRow.cost_micros) === 0,
      json(failedRow));
  } finally {
    setProviderOverride(null);
  }
}
