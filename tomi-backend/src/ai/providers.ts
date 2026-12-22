import { config } from '../config.js';
import { promptChars, estimateTokens } from './tokens.js';

/**
 * One conversation entry. Plain turns are `{role, content}` exactly as the client sent them;
 * the extra fields exist only inside a tool loop (see ai/tool-loop.ts).
 *
 *   assistant + toolCalls   the model asked for tools; `raw` is that dialect's own copy of the
 *                           turn, echoed back verbatim (Gemini refuses a follow-up whose
 *                           function calls lost their thought signatures)
 *   tool                    one tool result, `content` a JSON string
 */
export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  raw?: unknown;
  /** a user turn's camera frame; only ever set on the current turn, never stored */
  image?: ImagePart;
}

export interface ImagePart {
  mime: 'image/jpeg';
  /** base64, no data: prefix */
  data: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments object, already reduced to what all three dialects accept */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  /** parsed arguments; null when the model sent something that is not a JSON object */
  args: unknown;
  /** the arguments exactly as the model wrote them (OpenAI echoes this string back) */
  rawArgs?: string;
}

export interface CallArgs {
  provider: string;
  modelId: string;
  system: string;
  messages: ChatMessage[];
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens: number;
  /** the model row's ratio, so a fallback estimate matches what was reserved */
  charsPerToken?: number | string;
  /**
   * Which parameter dialect this model's chat endpoint speaks — `models.param_style`.
   *
   * Absent means 'classic', which is what every provider took until the reasoning families
   * arrived. 'reasoning' also keeps sampling parameters out of an Anthropic request: Opus 4.7+
   * and Sonnet 5 answer any of them with a 400.
   */
  paramStyle?: string;
  /**
   * `models.reasoning_floor`: the lowest reasoning setting the model accepts, in its dialect.
   * Absent = the dialect's "off" (see reasoningFor* below); 'omit' = send no parameter at all.
   */
  reasoning?: string | null;
  /**
   * Set = stream the call. Receives the reply text so far (cumulative, not a delta) each time it
   * grows. The result is the same CallResult a plain call returns, usage included.
   */
  onText?: (raw: string) => void;
  /** absent or empty: the request body is byte-for-byte what it was before tools existed */
  tools?: ToolSpec[];
  /** The prompt asks for one JSON object; hold the provider to it where it can be. */
  json?: boolean;
  /** 'none' keeps the definitions (history may hold tool turns) but forbids a new call */
  toolChoice?: 'auto' | 'none';
  /** a tool loop hands each step what is left of the turn's budget */
  timeoutMs?: number;
  /**
   * Stable per-user routing hint for providers that cache by prefix (OpenAI `prompt_cache_key`).
   * Never an email or anything a provider could tie to a person.
   */
  cacheKey?: string;
}

export interface CallResult {
  raw: string;
  /** uncached input only — cache tokens are reported separately because they are priced separately */
  inTokens: number;
  outTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** true when the provider gave us no usage block and the counts are a guess */
  estimated: boolean;
  /** what the provider says it charged, when it says (OpenRouter `usage.cost`); audit only, never billed */
  providerCostMicros?: number;
  /** empty unless tools were offered and the model asked for some */
  toolCalls: ToolCall[];
  /** the assistant turn in the provider's own shape, for echoing back in a follow-up */
  assistantRaw?: unknown;
}

/**
 * Providers disagree on whether the input count already contains the cached tokens.
 *
 * Anthropic reports `input_tokens` *excluding* cache reads and writes — they are separate
 * fields and simply adding them up is correct. OpenAI-compatible APIs and Google report a
 * single total that *includes* the cached portion (reads, and writes where they are counted),
 * so it has to be subtracted back out or those tokens get billed twice.
 *
 * `Math.max(0, …)` guards the subtraction. If a provider ever reports a cached count larger
 * than the total, the right answer is zero uncached tokens, not a negative charge.
 */
const uncached = (total: number, cached: number): number => Math.max(0, total - cached);

/**
 * Prompt-cache breakpoints, shared by Anthropic and Claude-through-OpenRouter.
 *
 * The last user message carries per-turn context and never recurs byte for byte, so the
 * history breakpoint sits on the message before it: the next turn's lookback finds that entry.
 * The tail breakpoint lets the next step of a tool loop read this step. A step with
 * tool_choice none is final, and a tool_choice change invalidates message-level entries, so
 * it gets the system breakpoint only. At most 3 of Anthropic's 4 slots.
 */
const EPHEMERAL = { type: 'ephemeral' } as const;

export interface CacheMarks {
  /** index into `a.messages`, or -1 */
  history: number;
  /** index into `a.messages`, or -1 */
  tail: number;
}

export function cacheMarks(a: CallArgs): CacheMarks {
  if (hasTools(a) && a.toolChoice === 'none') return { history: -1, tail: -1 };
  let current = -1;
  for (let i = a.messages.length - 1; i >= 0; i--) {
    if (a.messages[i].role === 'user') { current = i; break; }
  }
  const history = current > 0 ? current - 1 : -1;
  const last = a.messages.length - 1;
  const tail = hasTools(a) && last >= 0 && last !== history ? last : -1;
  return { history, tail };
}


const OPENAI_COMPAT: Record<string, string> = {
  openai: 'https://api.openai.com/v1/chat/completions',
  xai: 'https://api.x.ai/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
};

function key(provider: string): string {
  const k = config.keys[provider];
  if (!k) throw new Error(`no server-side key configured for provider "${provider}"`);
  return k;
}

/**
 * Provider errors are for our logs, not for the user.
 *
 * OpenAI answers a bad key with `Incorrect API key provided: sk-proj-abc...XYZ`. Others
 * include org ids and quota details. Forwarding that text to the client leaks fragments of
 * the server-side key — the exact thing this service exists to protect.
 */
export class ProviderError extends Error {
  /** safe to show a user */
  readonly publicMessage = 'the model is unavailable right now';
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'ProviderError';
  }
}

/**
 * Anything named like a credential, whatever shape its value has.
 *
 * The prefix patterns below only see keys they were told about, and a prefix nobody added
 * fails silently — the text still looks redacted while the secret goes to the database. This
 * is the net under them: ElevenLabs keys issued before the `sk_` prefix are bare hex with
 * nothing to match on, and `xi-api-key: <hex>` is how such a key reaches an error body.
 */
const KEY_FIELD = /\b(xi-api-key|x-api-key|x-goog-api-key|api[-_ ]?key|authorization)(["']?\s*[:=]\s*["']?)[\w.~+/=-]{8,}/gi;

/**
 * Strip anything key-shaped out of a message before it is stored or logged.
 *
 * The class above keeps provider text away from the *client*, but the same text is written
 * to `usage_events.error` and shown in the admin panel — and OpenAI's bad-key message
 * contains a fragment of the key itself. The audit trail outlives any key rotation, so this
 * has to happen before the write, not at display time.
 *
 * Every prefix a key on this server can carry has to be listed here, including the voice
 * providers: Groq (`gsk_…`) and ElevenLabs (`sk_…`) separate the prefix with an underscore
 * where OpenAI separates it with a hyphen, so neither was matched by the hyphenated
 * patterns. Everything routed through OpenRouter (`sk-or-v1-…`) and Anthropic (`sk-ant-…`)
 * is covered by the plain `sk-` rule.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/AIza[A-Za-z0-9_-]{8,}/g, 'AIza***')
    .replace(/xai-[A-Za-z0-9_-]{8,}/g, 'xai-***')
    // Tavily (web search tool), e.g. tvly-dev-…
    .replace(/\btvly-[A-Za-z0-9_-]{8,}/g, 'tvly-***')
    // underscore-separated prefixes. Groq needs its own rule rather than riding on the next
    // one: the word boundary there is what stops `sk_` matching inside unrelated words, and
    // it stops it inside `gsk_` too.
    .replace(/\bgsk_[A-Za-z0-9]{8,}/g, 'gsk_***')
    .replace(/\bsk_[A-Za-z0-9]{8,}/g, 'sk_***')
    // `_` belongs in this class: without it `Bearer gsk_…` matched three characters, fell
    // below the length floor, and the whole token survived the redaction
    .replace(/\bBearer\s+[\w.~+/=-]{8,}/gi, 'Bearer ***')
    .replace(KEY_FIELD, (_m, name: string, sep: string) => `${name}${sep}***`);
}


/**
 * Server-sent events off a fetch body: `on(data, event)` per event, comment lines skipped.
 * Returns when the stream ends; `on` may throw to abort it.
 */
export async function readSse(r: Response, on: (data: string, event: string) => void): Promise<void> {
  if (!r.body) throw new ProviderError('empty stream');
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const flush = (block: string) => {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      const c = line.indexOf(':');
      const field = c < 0 ? line : line.slice(0, c);
      const value = c < 0 ? '' : line.slice(c + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (data.length) on(data.join('\n'), event);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let cut: RegExpExecArray | null;
      while ((cut = /\r?\n\r?\n/.exec(buf))) {
        flush(buf.slice(0, cut.index));
        buf = buf.slice(cut.index + cut[0].length);
      }
    }
    buf += dec.decode();
    if (buf.trim()) flush(buf);
  } finally {
    reader.releaseLock();
  }
}

const parseJson = (s: string): any => {
  try { return JSON.parse(s); } catch { return null; }
};

/** a mid-stream error event; HTTP-level errors are caught before the body is read */
function streamError(j: any): never {
  const e = j?.error;
  throw new ProviderError(String(e?.message ?? e ?? 'stream error'), typeof e?.code === 'number' ? e.code : undefined);
}

async function jsonOrThrow(r: Response): Promise<any> {
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new ProviderError(j?.error?.message ?? j?.error ?? `HTTP ${r.status}`, r.status);
  return j;
}

/** every provider call is bounded; a hung upstream must not pin a reservation open */
const signal = (a: CallArgs) => AbortSignal.timeout(Math.max(1, a.timeoutMs ?? config.providerTimeoutMs));

/**
 * Test seam for the smoke suite, which has no provider keys: a stand-in for the network call.
 * Nothing in the server sets it; production always reaches the real dispatcher below.
 */
let override: ((a: CallArgs) => Promise<CallResult>) | null = null;
export function setProviderOverride(fn: ((a: CallArgs) => Promise<CallResult>) | null): void {
  override = fn;
}

export async function callProvider(a: CallArgs): Promise<CallResult> {
  if (override) {
    const r = await override(a);
    // the stand-in has no stream; one snapshot lets the smoke suite exercise the SSE path
    if (a.onText && r.raw) a.onText(r.raw);
    return r;
  }
  if (a.provider === 'anthropic') return callAnthropic(a);
  if (a.provider === 'google') return callGoogle(a);
  if (OPENAI_COMPAT[a.provider]) return callOpenAiCompatible(a);
  throw new Error(`unknown provider "${a.provider}"`);
}

const hasTools = (a: CallArgs): boolean => !!a.tools?.length;

/** Model-written arguments → an object, or null. Never throws: a bad call becomes a tool error. */
export function parseToolArgs(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  if (typeof v !== 'string') return v === undefined ? {} : null;
  if (!v.trim()) return {};
  try {
    const j = JSON.parse(v);
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch {
    return null;
  }
}

/** A tool result goes back as an object; ours are JSON strings holding one. */
function resultObject(content: string): Record<string, unknown> {
  try {
    const j = JSON.parse(content);
    if (j && typeof j === 'object' && !Array.isArray(j)) return j as Record<string, unknown>;
    return { result: j };
  } catch {
    return { result: content };
  }
}

// ---------------------------------------------------------------------------
// Anthropic
// ---------------------------------------------------------------------------

/**
 * Tool results for one assistant turn go back as ONE user message: Anthropic requires every
 * tool_result of a turn in the message right after it, so consecutive `tool` entries merge.
 */
function anthropicMessages(messages: ChatMessage[], marks?: CacheMarks): unknown[] {
  const out: { role: string; content: unknown }[] = [];
  // output index each input message landed in (tool results merge into one message)
  const at: number[] = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
      const prev = out[out.length - 1];
      if (prev?.role === 'user' && Array.isArray(prev.content)) (prev.content as unknown[]).push(block);
      else out.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      const content = Array.isArray(m.raw)
        ? m.raw
        : [
            ...(m.content ? [{ type: 'text', text: m.content }] : []),
            ...m.toolCalls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args ?? {} })),
          ];
      out.push({ role: 'assistant', content });
    } else if (m.image && m.role === 'user') {
      out.push({
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: m.image.mime, data: m.image.data } },
          { type: 'text', text: m.content },
        ],
      });
    } else {
      out.push({ role: m.role, content: m.content });
    }
    at.push(out.length - 1);
  }
  if (marks) {
    for (const i of [marks.history, marks.tail]) {
      if (i >= 0) out[at[i]].content = withBreakpoint(out[at[i]].content);
    }
  }
  return out;
}

/** block types Anthropic accepts cache_control on; thinking blocks are not among them */
const MARKABLE = new Set(['text', 'tool_result', 'tool_use', 'image', 'document']);

/**
 * Content with cache_control on its last block. A string becomes one text block; an empty
 * string is left alone (an empty text block is refused). Echoed `raw` blocks are copied,
 * never mutated — the same array goes out again on the next step.
 */
function withBreakpoint(content: unknown): unknown {
  if (typeof content === 'string') {
    return content ? [{ type: 'text', text: content, cache_control: EPHEMERAL }] : content;
  }
  if (!Array.isArray(content) || !content.length) return content;
  const last = content[content.length - 1] as { type?: string } | null;
  if (!last || !MARKABLE.has(String(last.type))) return content;
  return [...content.slice(0, -1), { ...last, cache_control: EPHEMERAL }];
}

/**
 * Thinking off, in the form this model accepts. Haiku 4.5 and Opus 4.8 do not think unless
 * asked, but Sonnet 5 and Haiku 5.5 think by default, so "off" is always said explicitly.
 * Opus 5.5 cannot switch it off (floor 'low' → effort) and Sonnet 5.5 thinks only between
 * tool calls (floor 'between_tools').
 */
export function reasoningForAnthropic(floor: string | null | undefined): Record<string, unknown> {
  if (floor === 'omit') return {};
  if (!floor) return { thinking: { type: 'disabled' } };
  if (floor === 'between_tools') return { thinking: { type: 'between_tools' } };
  return { output_config: { effort: floor } };
}

export function anthropicBody(a: CallArgs): Record<string, unknown> {
  // Claude 4.x refuses temperature and top_p together; 'reasoning' rows refuse all three
  const sampling = a.paramStyle === 'reasoning' ? {} : { temperature: a.temperature, top_k: a.topK };
  const body: Record<string, unknown> = {
    model: a.modelId,
    max_tokens: a.maxTokens,
    ...sampling,
    ...reasoningForAnthropic(a.reasoning),
    // a string system cannot carry cache_control; tools sit before it, so this covers them too
    system: a.system ? [{ type: 'text', text: a.system, cache_control: EPHEMERAL }] : a.system,
    messages: anthropicMessages(a.messages, cacheMarks(a)),
  };
  if (hasTools(a)) {
    body.tools = a.tools!.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    body.tool_choice = { type: a.toolChoice === 'none' ? 'none' : 'auto' };
  }
  return body;
}

/** Text may sit after a tool_use block or be split in several — all text blocks, in order. */
export function parseAnthropic(j: any): Pick<CallResult, 'raw' | 'toolCalls' | 'assistantRaw'> {
  const blocks: any[] = Array.isArray(j?.content) ? j.content : [];
  const raw = blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
  const toolCalls: ToolCall[] = blocks
    .filter((b) => b?.type === 'tool_use' && typeof b.name === 'string')
    .map((b, i) => ({ id: String(b.id || `toolu_${i}`), name: b.name, args: parseToolArgs(b.input) }));
  return { raw, toolCalls, assistantRaw: toolCalls.length ? blocks : undefined };
}

/** Rebuilds the non-streaming response shape from Anthropic's events, so one parser serves both. */
async function anthropicStream(r: Response, a: CallArgs): Promise<any> {
  const j: any = { content: [], usage: {} };
  const partial: string[] = [];
  const text = () => j.content.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('');
  await readSse(r, (data, event) => {
    const e = parseJson(data);
    if (!e) return;
    const type = e.type ?? event;
    if (type === 'error') streamError(e);
    if (type === 'message_start') j.usage = { ...e.message?.usage };
    else if (type === 'content_block_start') {
      j.content[e.index] = { ...e.content_block };
      partial[e.index] = '';
    } else if (type === 'content_block_delta') {
      const b = j.content[e.index];
      const d = e.delta ?? {};
      if (!b) return;
      if (d.type === 'text_delta') {
        b.text = (b.text ?? '') + d.text;
        a.onText!(text());
      } else if (d.type === 'input_json_delta') partial[e.index] += d.partial_json ?? '';
      else if (d.type === 'thinking_delta') b.thinking = (b.thinking ?? '') + d.thinking;
      else if (d.type === 'signature_delta') b.signature = d.signature;
    } else if (type === 'content_block_stop') {
      const b = j.content[e.index];
      if (b?.type === 'tool_use') b.input = partial[e.index] ? parseJson(partial[e.index]) ?? partial[e.index] : {};
    } else if (type === 'message_delta') {
      if (e.usage) j.usage = { ...j.usage, ...e.usage };
      j.stop_reason = e.delta?.stop_reason;
    }
  });
  j.content = j.content.filter(Boolean);
  return j;
}

async function callAnthropic(a: CallArgs): Promise<CallResult> {
  const stream = !!a.onText;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: signal(a),
    headers: {
      'content-type': 'application/json',
      'x-api-key': key('anthropic'),
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(stream ? { ...anthropicBody(a), stream: true } : anthropicBody(a)),
  });
  const j = stream && r.ok ? await anthropicStream(r, a) : await jsonOrThrow(r);

  const parsed = parseAnthropic(j);
  const u = j.usage;
  if (typeof u?.input_tokens === 'number' && typeof u?.output_tokens === 'number') {
    // input_tokens already excludes both cache counters here — no subtraction needed.
    // cache_creation_input_tokens is the total across TTLs; every breakpoint here is the 5m
    // TTL (1.25x). Sending a 1h one (2x) means this line has to price the two apart.
    return {
      ...parsed,
      inTokens: u.input_tokens,
      outTokens: u.output_tokens,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      estimated: false,
    };
  }
  return fallback(a, parsed);
}

/**
 * No usage block: guess, and flag the row so the admin panel can show it as a guess.
 *
 * The guess is deliberately measured the same way the reservation was — same
 * `promptChars`, same characters-per-token ratio — so a fallback can never charge more than
 * was reserved for the call. It used to count `JSON.stringify(messages)` at a different
 * ratio, which could exceed the reservation and blow up the settle.
 *
 * Output is clamped to `max_tokens`: the provider enforced that ceiling, so an estimate
 * above it is arithmetic, not usage.
 */
function fallback(a: CallArgs, p: Pick<CallResult, 'raw' | 'toolCalls' | 'assistantRaw'>): CallResult {
  const toolChars = hasTools(a) ? JSON.stringify(a.tools).length : 0;
  const outChars = p.raw.length + (p.toolCalls.length ? JSON.stringify(p.toolCalls).length : 0);
  return {
    ...p,
    inTokens: estimateTokens(promptChars(a.system, a.messages) + toolChars, a.charsPerToken),
    outTokens: Math.min(a.maxTokens, estimateTokens(outChars, a.charsPerToken)),
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimated: true,
  };
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

function googleContents(messages: ChatMessage[]): unknown[] {
  const out: { role: string; parts: unknown[] }[] = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      const part = { functionResponse: { name: m.toolName, response: resultObject(m.content) } };
      const prev = out[out.length - 1];
      if (prev?.role === 'user' && (prev.parts[0] as { functionResponse?: unknown })?.functionResponse) {
        prev.parts.push(part);
      } else out.push({ role: 'user', parts: [part] });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      // the model's own parts, verbatim: they carry the thought signatures Gemini checks
      const raw = m.raw as { parts?: unknown[] } | undefined;
      const parts = Array.isArray(raw?.parts)
        ? raw!.parts
        : [
            ...(m.content ? [{ text: m.content }] : []),
            ...m.toolCalls.map((c) => ({ functionCall: { name: c.name, args: c.args ?? {} } })),
          ];
      out.push({ role: 'model', parts });
    } else if (m.image && m.role === 'user') {
      out.push({ role: 'user', parts: [{ inline_data: { mime_type: m.image.mime, data: m.image.data } }, { text: m.content }] });
    } else {
      out.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] });
    }
  }
  return out;
}

/**
 * Thinking off, or as low as the model goes. Gemini 2.5 Flash/Flash-Lite take a zero budget,
 * 2.5 Pro bottoms out at 128; Gemini 3 speaks levels, and 'low' is the one every 3.x model
 * accepts ('minimal' exists only on some Flash rows — set it as the row's floor). Models before
 * 2.5 have no thinking and get no field: some of them refuse it.
 */
export function reasoningForGoogle(modelId: string, floor: string | null | undefined): Record<string, unknown> | undefined {
  if (floor === 'omit') return undefined;
  if (floor) return /^\d+$/.test(floor) ? { thinkingBudget: Number(floor) } : { thinkingLevel: floor };
  const gen = geminiGeneration(modelId);
  if (gen === '2.5-pro') return { thinkingBudget: 128 };
  if (gen === '2.5') return { thinkingBudget: 0 };
  if (gen === '3+') return { thinkingLevel: 'low' };
  return undefined;
}

/** Which thinking knob a Gemini model speaks: budgets on 2.5, levels from 3 on. */
function geminiGeneration(modelId: string): '2.5-pro' | '2.5' | '3+' | undefined {
  const id = modelId.replace(/^models\//, '');
  if (/^gemini-2\.5-pro/.test(id)) return '2.5-pro';
  if (/^gemini-2\.5-/.test(id)) return '2.5';
  if (/^gemini-([3-9]|\d{2,})/.test(id)) return '3+';
  return undefined;
}

export function googleBody(a: CallArgs): Record<string, unknown> {
  const thinkingConfig = reasoningForGoogle(a.modelId, a.reasoning);
  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: a.system }] },
    contents: googleContents(a.messages),
    generationConfig: {
      temperature: a.temperature,
      topP: a.topP,
      topK: a.topK,
      maxOutputTokens: a.maxTokens,
      ...(thinkingConfig ? { thinkingConfig } : {}),
    },
  };
  if (hasTools(a)) {
    body.tools = [{
      // a function without arguments is declared without `parameters`; an empty object is refused
      functionDeclarations: a.tools!.map((t) => {
        const props = t.parameters.properties as Record<string, unknown> | undefined;
        return props && Object.keys(props).length
          ? { name: t.name, description: t.description, parameters: t.parameters }
          : { name: t.name, description: t.description };
      }),
    }];
    body.toolConfig = { functionCallingConfig: { mode: a.toolChoice === 'none' ? 'NONE' : 'AUTO' } };
  }
  return body;
}

/** Thought parts are not the answer; every other text part is, in order. */
export function parseGoogle(j: any): Pick<CallResult, 'raw' | 'toolCalls' | 'assistantRaw'> {
  const content = j?.candidates?.[0]?.content;
  const parts: any[] = Array.isArray(content?.parts) ? content.parts : [];
  const raw = parts.filter((p) => typeof p?.text === 'string' && !p.thought).map((p) => p.text).join('');
  const toolCalls: ToolCall[] = parts
    .filter((p) => p?.functionCall && typeof p.functionCall.name === 'string')
    .map((p, i) => ({
      id: String(p.functionCall.id || `call_${i}`),
      name: p.functionCall.name,
      args: parseToolArgs(p.functionCall.args),
    }));
  return { raw, toolCalls, assistantRaw: toolCalls.length ? content : undefined };
}

/**
 * Each chunk is a partial response. Parts are kept as they arrive (a thought signature may come
 * on a part of its own, and Gemini wants them echoed back untouched); the last usage wins.
 */
async function googleStream(r: Response, a: CallArgs): Promise<any> {
  const parts: any[] = [];
  let role = 'model';
  let usageMetadata: unknown;
  const text = () => parts.filter((p) => typeof p?.text === 'string' && !p.thought).map((p) => p.text).join('');
  await readSse(r, (data) => {
    const c = parseJson(data);
    if (!c) return;
    if (c.error) streamError(c);
    const content = c.candidates?.[0]?.content;
    if (content?.role) role = content.role;
    if (Array.isArray(content?.parts) && content.parts.length) {
      parts.push(...content.parts);
      if (content.parts.some((p: any) => typeof p?.text === 'string' && p.text && !p.thought)) a.onText!(text());
    }
    if (c.usageMetadata) usageMetadata = c.usageMetadata;
  });
  return { candidates: [{ content: { role, parts } }], usageMetadata };
}

async function callGoogle(a: CallArgs): Promise<CallResult> {
  const stream = !!a.onText;
  const r = await fetch(
    // key in a header, not the query string: URLs end up in proxy logs, error reports and
    // anything that traces outbound requests. modelId is encoded because it lands in a path.
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(a.modelId)}:${
      stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
    {
      method: 'POST',
      signal: signal(a),
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key('google') },
      body: JSON.stringify(googleBody(a)),
    },
  );
  const j = stream && r.ok ? await googleStream(r, a) : await jsonOrThrow(r);

  const parsed = parseGoogle(j);
  const u = j.usageMetadata;
  if (typeof u?.promptTokenCount === 'number') {
    // promptTokenCount includes the cached portion, so it has to come back out
    const cached = u.cachedContentTokenCount ?? 0;
    return {
      ...parsed,
      inTokens: uncached(u.promptTokenCount, cached),
      // thinking tokens are billed as output but reported separately
      outTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      cacheReadTokens: cached,
      // Google bills explicit context caching by storage time, not by a write premium;
      // there is no per-write token count to report
      cacheWriteTokens: 0,
      estimated: false,
    };
  }
  return fallback(a, parsed);
}

// ---------------------------------------------------------------------------
// OpenAI-compatible
// ---------------------------------------------------------------------------

/**
 * The reply budget and the sampling knobs, in the dialect this model actually accepts.
 *
 * One endpoint, two incompatible vocabularies. A reasoning model (GPT-5 family and later)
 * rejects `max_tokens` outright — "Unsupported parameter: use 'max_completion_tokens'" —
 * and accepts neither `temperature` nor `top_p`, so sending them fails the whole call
 * rather than being ignored. Everything older takes exactly the opposite set.
 *
 * `reasoning_effort: 'none'` is what makes one reply cap serve both dialects. Thinking
 * tokens are counted inside `max_completion_tokens` and billed as output, so on a 400-token
 * budget a model left thinking spends the entire allowance and returns an empty string —
 * charged in full, with nothing to show the user. This app has no use for deliberation: the
 * reply is three hundred characters of JSON in a fixed protocol, and the prompt does the
 * work. Turning it off is not a saving, it is the difference between an answer and silence.
 *
 * Which dialect a row speaks comes from the database (`models.param_style`) rather than from
 * a pattern match on the model id here, for the same reason prices do: the next model has to
 * be an INSERT, not a deploy.
 */
function openAiParams(a: CallArgs): Record<string, unknown> {
  // OpenRouter takes its own unified object instead (reasoningForOpenRouter)
  const effort = a.provider === 'openrouter' || a.reasoning === 'omit' ? undefined : a.reasoning || offEffort(a);
  const budget = a.paramStyle === 'reasoning'
    ? { max_completion_tokens: a.maxTokens }
    : { max_tokens: a.maxTokens, temperature: a.temperature, top_p: a.topP };
  return { ...budget, ...(effort ? { reasoning_effort: effort } : {}) };
}

/**
 * The dialect's "off", only where the provider has a 'none' (xAI has none: its reasoning models
 * cannot stop). OpenAI's classic models refuse the field, so only its reasoning rows get it;
 * DeepSeek's current models think unless told not to and take it on every row.
 */
function offEffort(a: CallArgs): string | undefined {
  if (!REASONING_FLOORS[a.provider]?.words.includes('none')) return undefined;
  return a.paramStyle === 'reasoning' || a.provider === 'deepseek' ? 'none' : undefined;
}

/**
 * OpenRouter's unified switch: `effort: 'none'` turns reasoning off upstream, where `exclude`
 * would only hide it and still bill it. Models that cannot stop thinking refuse 'none'; their
 * row carries a floor ('minimal', 'low').
 */
export function reasoningForOpenRouter(floor: string | null | undefined): Record<string, unknown> {
  if (floor === 'omit') return {};
  return { reasoning: { effort: floor || 'none' } };
}

/**
 * What `models.reasoning_floor` may hold per provider: the vocabulary of the field the
 * builders above put it in. Empty (the dialect's "off") is always allowed; `budgetMax` means
 * a bare integer is a Gemini thinkingBudget. A provider absent here has no chat dialect and
 * takes no floor. smoke-reasoning.ts drives every entry through the body builders.
 */
export interface ReasoningVocab {
  words: readonly string[];
  budgetMin?: number;
  budgetMax?: number;
}
export const REASONING_FLOORS: Readonly<Record<string, ReasoningVocab>> = {
  // output_config.effort, or thinking.type for 'between_tools' (Sonnet 5.5 only, effort high or below)
  anthropic: { words: ['omit', 'between_tools', 'low', 'medium', 'high', 'xhigh', 'max'] },
  // thinkingLevel or thinkingBudget, never both; narrowed per model by googleVocab
  google: { words: ['omit', 'minimal', 'low', 'medium', 'high'], budgetMax: 32768 },
  openai: { words: ['omit', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
  // grok-4.5+; models without the dial refuse the field, so a classic row sends it only from its floor
  xai: { words: ['omit', 'low', 'medium', 'high', 'xhigh'] },
  // DeepSeek maps minimal/medium/xhigh onto these itself; only its own words are stored
  deepseek: { words: ['omit', 'none', 'low', 'high', 'max'] },
  // the unified reasoning.effort, which OpenRouter maps onto each upstream
  openrouter: { words: ['omit', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
};

/** OpenRouter slugs that differ from our provider id */
const OPENROUTER_VENDOR_ALIAS: Record<string, string> = { 'x-ai': 'xai' };

/**
 * Gemini 2.5 refuses thinkingLevel and 4 refuses thinkingBudget (deprecated on 3), so a known
 * generation gets one knob. 2.5 Pro cannot go below 128; Flash and Flash-Lite stop at 24576.
 */
function googleVocab(modelId: string): ReasoningVocab {
  const gen = geminiGeneration(modelId);
  if (gen === '2.5-pro') return { words: ['omit'], budgetMin: 128, budgetMax: 32768 };
  if (gen === '2.5') return { words: ['omit'], budgetMax: 24576 };
  if (gen === '3+') return { words: REASONING_FLOORS.google.words };
  return REASONING_FLOORS.google;
}

/**
 * The vocabulary of one row. Through OpenRouter the value travels in OpenRouter's own field,
 * so a known upstream narrows it to the words both sides know ('none' is OpenRouter's default
 * off and always passes); budgets do not travel at all.
 */
export function reasoningVocab(provider: string, modelId = ''): ReasoningVocab | undefined {
  if (provider === 'google') return googleVocab(modelId);
  const own = REASONING_FLOORS[provider];
  if (provider !== 'openrouter' || !own) return own;
  const vendor = openRouterVendor(modelId);
  const upstream = REASONING_FLOORS[OPENROUTER_VENDOR_ALIAS[vendor] ?? vendor];
  if (!upstream) return own;
  return { words: own.words.filter((w) => w === 'omit' || w === 'none' || upstream.words.includes(w)) };
}

/** null/'' always pass: they clear the column back to the dialect's "off". */
export function reasoningFloorAllowed(provider: string, floor: string | null | undefined, modelId = ''): boolean {
  if (!floor) return true;
  const v = reasoningVocab(provider, modelId);
  if (!v) return false;
  if (v.words.includes(floor)) return true;
  if (v.budgetMax === undefined || !/^(0|[1-9]\d{0,5})$/.test(floor)) return false;
  const n = Number(floor);
  return n >= (v.budgetMin ?? 0) && n <= v.budgetMax;
}

/**
 * The vendor behind an OpenRouter model. The slug prefix names it (`anthropic/…`, `google/…`);
 * a leading `~` marks OpenRouter's "latest" aliases.
 */
export function openRouterVendor(modelId: string): string {
  return modelId.replace(/^~/, '').split('/')[0].toLowerCase();
}

/**
 * Only Claude needs explicit breakpoints through OpenRouter; OpenAI, DeepSeek, Grok, GLM and
 * Gemini 2.5+ cache implicitly. Gemini is left implicit on purpose: an explicit breakpoint there
 * buys a cache write billed as input plus storage, which no row's write price accounts for.
 */
const explicitCache = (a: CallArgs): boolean =>
  a.provider === 'openrouter' && openRouterVendor(a.modelId) === 'anthropic';

/** A plain text turn as one text part with cache_control; anything else stays as it is. */
function markOpenAi(m: { role: string; content: unknown; tool_calls?: unknown }): void {
  if (m.role === 'tool' || m.tool_calls || typeof m.content !== 'string' || !m.content) return;
  m.content = [{ type: 'text', text: m.content, cache_control: EPHEMERAL }];
}

function openAiMessages(a: CallArgs): unknown[] {
  const explicit = explicitCache(a);
  const out: { role: string; content: unknown; tool_calls?: unknown }[] = [
    {
      role: 'system',
      content: explicit && a.system ? [{ type: 'text', text: a.system, cache_control: EPHEMERAL }] : a.system,
    },
    ...a.messages.map((m) => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
      if (m.role === 'assistant' && m.toolCalls?.length) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: c.rawArgs ?? JSON.stringify(c.args ?? {}) },
          })),
        };
      }
      if (m.image && m.role === 'user') {
        return {
          role: 'user',
          content: [
            { type: 'text', text: m.content },
            // low detail: a fixed small token count, which is what the reservation assumes
            { type: 'image_url', image_url: { url: `data:${m.image.mime};base64,${m.image.data}`, detail: 'low' } },
          ],
        };
      }
      return { role: m.role, content: m.content };
    }),
  ];
  if (explicit) {
    const marks = cacheMarks(a);
    // +1: the system message sits in front of the conversation
    for (const i of [marks.history, marks.tail]) if (i >= 0) markOpenAi(out[i + 1]);
  }
  return out;
}

export function openAiBody(a: CallArgs): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: a.modelId,
    ...openAiParams(a),
    messages: openAiMessages(a),
  };
  if (hasTools(a)) {
    body.tools = a.tools!.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
    body.tool_choice = a.toolChoice === 'none' ? 'none' : 'auto';
  }
  if (a.json && a.provider === 'openai') body.response_format = { type: 'json_object' };
  if (a.provider === 'openrouter') Object.assign(body, reasoningForOpenRouter(a.reasoning));
  // Routing hints, each only where documented: xAI and DeepSeek get nothing they did not ask for.
  // OpenRouter's session_id pins the upstream from the first request (sticky routing).
  if (a.cacheKey) {
    if (a.provider === 'openai') body.prompt_cache_key = a.cacheKey;
    if (a.provider === 'openrouter') body.session_id = a.cacheKey.slice(0, 256);
  }
  return body;
}

export function parseOpenAi(j: any): Pick<CallResult, 'raw' | 'toolCalls' | 'assistantRaw'> {
  const msg = j?.choices?.[0]?.message;
  const raw = typeof msg?.content === 'string' ? msg.content : '';
  const calls: any[] = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
  const toolCalls: ToolCall[] = calls
    .filter((c) => typeof c?.function?.name === 'string')
    .map((c, i) => ({
      id: String(c.id || `call_${i}`),
      name: c.function.name,
      args: parseToolArgs(c.function.arguments),
      rawArgs: typeof c.function.arguments === 'string' ? c.function.arguments : undefined,
    }));
  return { raw, toolCalls };
}

type OpenAiUsage = Pick<CallResult, 'inTokens' | 'outTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'providerCostMicros'>;

const usd = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;

/**
 * An OpenAI-shaped usage block → our counts; null when there is none.
 *
 * `prompt_tokens` contains both the cache reads and the cache writes (GPT-5.6+ and Claude via
 * OpenRouter bill writes at a premium), so both come out of the ordinary input. DeepSeek direct
 * reports reads as `prompt_cache_hit_tokens` and has no write charge.
 *
 * `completion_tokens` already contains reasoning tokens (`reasoning_tokens` is a breakdown, not
 * an addition), unlike Google, where they arrive separately.
 *
 * OpenRouter's `cost` is in USD; for BYOK it is only OpenRouter's fee and the upstream's charge
 * is `cost_details.upstream_inference_cost` (0 or null otherwise), so the two are added.
 */
export function usageFromOpenAi(u: any, provider: string): OpenAiUsage | null {
  if (typeof u?.prompt_tokens !== 'number' || typeof u?.completion_tokens !== 'number') return null;
  const read = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0;
  const write = u.prompt_tokens_details?.cache_write_tokens ?? 0;
  const out: OpenAiUsage = {
    inTokens: uncached(u.prompt_tokens, read + write),
    outTokens: u.completion_tokens,
    cacheReadTokens: read,
    cacheWriteTokens: write,
  };
  const cost = provider === 'openrouter' ? usd(u.cost) : undefined;
  if (cost !== undefined) {
    // integer micro-dollars from here on; each figure is rounded once, at this boundary
    out.providerCostMicros = Math.round(cost * 1e6) + Math.round((usd(u.cost_details?.upstream_inference_cost) ?? 0) * 1e6);
  }
  return out;
}

/** Chunks folded back into one `choices[0].message`; tool-call fragments merge by index. */
async function openAiStream(r: Response, a: CallArgs): Promise<any> {
  let content = '';
  const calls: any[] = [];
  let usage: unknown;
  await readSse(r, (data) => {
    if (data === '[DONE]') return;
    const c = parseJson(data);
    if (!c) return;
    if (c.error) streamError(c);
    if (c.usage) usage = c.usage;
    const d = c.choices?.[0]?.delta;
    if (!d) return;
    if (typeof d.content === 'string' && d.content) {
      content += d.content;
      a.onText!(content);
    }
    for (const t of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
      const i = typeof t.index === 'number' ? t.index : calls.length;
      const acc = (calls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (t.id) acc.id = t.id;
      if (t.function?.name) acc.function.name += t.function.name;
      if (typeof t.function?.arguments === 'string') acc.function.arguments += t.function.arguments;
    }
  });
  return { choices: [{ message: { content, tool_calls: calls.filter(Boolean) } }], usage };
}

async function callOpenAiCompatible(a: CallArgs): Promise<CallResult> {
  const stream = !!a.onText;
  const body = openAiBody(a);
  const r = await fetch(OPENAI_COMPAT[a.provider], {
    method: 'POST',
    signal: signal(a),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key(a.provider)}` },
    body: JSON.stringify(stream ? { ...body, stream: true, stream_options: { include_usage: true } } : body),
  });
  const j = stream && r.ok ? await openAiStream(r, a) : await jsonOrThrow(r);

  const parsed = parseOpenAi(j);
  const usage = usageFromOpenAi(j.usage, a.provider);
  return usage ? { ...parsed, ...usage, estimated: false } : fallback(a, parsed);
}
