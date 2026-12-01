/**
 * Prompt caching on the wire: where each dialect puts its breakpoints, which routing hints go to
 * which provider, and how cache reads, writes and provider cost come back out of usage blocks.
 * Pure functions, plus the tool loop against a stand-in model for the summed provider cost.
 */
import {
  anthropicBody, openAiBody, parseAnthropic, usageFromOpenAi, openRouterVendor, setProviderOverride,
  type CallArgs, type CallResult, type ChatMessage, type ToolCall,
} from '../ai/providers.js';
import { runToolLoop } from '../ai/tool-loop.js';
import { one } from '../db/pool.js';
import { ALL_TOOLS } from '../ai/tools/registry.js';
import { toolSpec } from '../ai/tools/types.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

/** every object carrying cache_control, wherever it sits in the body */
function breakpoints(v: unknown, path = '$', out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x, i) => breakpoints(x, `${path}[${i}]`, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (k === 'cache_control') out.push(path);
      else breakpoints(x, `${path}.${k}`, out);
    }
  }
  return out;
}

const marked = (content: unknown): boolean =>
  Array.isArray(content) && !!(content[content.length - 1] as { cache_control?: unknown })?.cache_control;

export async function cacheSuite(check: Check, _call: Call): Promise<void> {
  const specs = ALL_TOOLS.filter((t) => t.name === 'calculate' || t.name === 'get_time_info').map(toolSpec);
  const base: CallArgs = { provider: 'anthropic', modelId: 'claude-haiku-4-5', system: 'SYS', maxTokens: 400, messages: [] };
  const single: ChatMessage[] = [{ role: 'user', content: 'ctx + hi' }];
  const multi: ChatMessage[] = [
    { role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' },
    { role: 'user', content: 'again' }, { role: 'assistant', content: 'sure' },
    { role: 'user', content: 'ctx + now' },
  ];
  const calls: ToolCall[] = [
    { id: 'c1', name: 'calculate', args: { expression: '2+2' }, rawArgs: '{"expression":"2+2"}' },
    { id: 'c2', name: 'get_time_info', args: {}, rawArgs: '{}' },
  ];
  const step2: ChatMessage[] = [
    ...multi,
    { role: 'assistant', content: '', toolCalls: calls },
    { role: 'tool', toolCallId: 'c1', toolName: 'calculate', content: '{"result":"4"}' },
    { role: 'tool', toolCallId: 'c2', toolName: 'get_time_info', content: '{"time":"10:00"}' },
  ];

  // ---------------------------------------------------------------------------
  // Anthropic
  // ---------------------------------------------------------------------------
  const a1 = anthropicBody({ ...base, messages: single }) as any;
  check('Anthropic single turn: system is a block carrying the only breakpoint',
    Array.isArray(a1.system) && a1.system[0].text === 'SYS' && a1.system[0].cache_control?.type === 'ephemeral' &&
      a1.messages[0].content === 'ctx + hi' && breakpoints(a1).length === 1,
    JSON.stringify(breakpoints(a1)));

  const a2 = anthropicBody({ ...base, messages: multi }) as any;
  check('Anthropic multi-turn: the history breakpoint is the message before the current user turn',
    marked(a2.messages[3].content) && a2.messages[3].content[0].text === 'sure' &&
      a2.messages[4].content === 'ctx + now' && typeof a2.messages[2].content === 'string' &&
      breakpoints(a2).length === 2,
    JSON.stringify(breakpoints(a2)));

  const a3 = anthropicBody({ ...base, messages: multi, tools: specs, toolChoice: 'auto' }) as any;
  check('Anthropic first tool step: system, history end and the current user turn (read by step 2)',
    marked(a3.messages[3].content) && marked(a3.messages[4].content) && breakpoints(a3).length === 3,
    JSON.stringify(breakpoints(a3)));

  const a4 = anthropicBody({ ...base, messages: step2, tools: specs, toolChoice: 'auto' }) as any;
  const results = a4.messages[a4.messages.length - 1];
  check('Anthropic later tool step: the tail breakpoint is on the last tool_result of the merged message',
    results.role === 'user' && results.content.length === 2 && !results.content[0].cache_control &&
      results.content[1].type === 'tool_result' && results.content[1].cache_control?.type === 'ephemeral' &&
      marked(a4.messages[3].content) && breakpoints(a4).length === 3,
    JSON.stringify(breakpoints(a4)));

  const a5 = anthropicBody({ ...base, messages: step2, tools: specs, toolChoice: 'none' }) as any;
  check('Anthropic final step (tool_choice none): system only — a tool_choice change voids message entries',
    breakpoints(a5).length === 1 && breakpoints(a5)[0].startsWith('$.system'), JSON.stringify(breakpoints(a5)));

  const pa = parseAnthropic({ content: [{ type: 'text', text: 'checking' }, { type: 'tool_use', id: 't1', name: 'calculate', input: {} }] });
  const rawBefore = JSON.stringify(pa.assistantRaw);
  const echo: ChatMessage[] = [...multi, { role: 'assistant', content: '', toolCalls: pa.toolCalls, raw: pa.assistantRaw }];
  const a6 = anthropicBody({ ...base, messages: echo, tools: specs, toolChoice: 'auto' }) as any;
  check('Anthropic: a tail on an echoed raw turn is a copy; the response blocks are not mutated',
    marked(a6.messages[a6.messages.length - 1].content) && JSON.stringify(pa.assistantRaw) === rawBefore);

  const a7 = anthropicBody({
    ...base, messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: '' }, { role: 'user', content: 'x' }],
  }) as any;
  check('Anthropic: an empty history message is left unmarked rather than sent as an empty text block',
    a7.messages[1].content === '' && breakpoints(a7).length === 1);

  let worst = 0;
  const shapes = [single, multi, step2, echo, [], [{ role: 'assistant', content: 'a' }] as ChatMessage[]];
  for (const m of shapes) {
    for (const t of [undefined, 'auto', 'none'] as const) {
      const n = breakpoints(anthropicBody({ ...base, messages: m, tools: t ? specs : undefined, toolChoice: t })).length;
      worst = Math.max(worst, n);
    }
  }
  check('Anthropic: never more than 4 breakpoints in any shape (the API refuses a fifth)', worst <= 4, String(worst));

  // ---------------------------------------------------------------------------
  // OpenAI-compatible
  // ---------------------------------------------------------------------------
  const or: CallArgs = { ...base, provider: 'openrouter', modelId: 'anthropic/claude-haiku-4.5', messages: multi, cacheKey: 'u42' };
  const o1 = openAiBody(or) as any;
  check('OpenRouter anthropic/*: system and history end carry cache_control, plus session_id',
    marked(o1.messages[0].content) && o1.messages[0].content[0].text === 'SYS' &&
      marked(o1.messages[4].content) && o1.messages[4].content[0].text === 'sure' &&
      o1.messages[5].content === 'ctx + now' && breakpoints(o1).length === 2 &&
      o1.session_id === 'u42' && !('prompt_cache_key' in o1),
    JSON.stringify(o1.messages));
  const o2 = openAiBody({ ...or, messages: step2, tools: specs, toolChoice: 'auto' }) as any;
  check('OpenRouter anthropic/*: a tool message is never given content parts; still at most 4 breakpoints',
    o2.messages.filter((m: any) => m.role === 'tool').every((m: any) => typeof m.content === 'string') &&
      breakpoints(o2).length <= 4,
    JSON.stringify(breakpoints(o2)));
  check('OpenRouter: the `~` latest alias is still recognised as Anthropic',
    breakpoints(openAiBody({ ...or, modelId: '~anthropic/claude-sonnet-latest' })).length === 2 &&
      openRouterVendor('~anthropic/claude-sonnet-latest') === 'anthropic');
  for (const slug of ['google/gemini-2.5-flash', 'openai/gpt-5.6-luna', 'deepseek/deepseek-chat', 'z-ai/glm-5']) {
    const b = openAiBody({ ...or, modelId: slug }) as any;
    check(`OpenRouter ${slug.split('/')[0]}/*: implicit caching, no cache_control, session_id only`,
      breakpoints(b).length === 0 && b.session_id === 'u42' && typeof b.messages[0].content === 'string');
  }
  check('OpenRouter: session_id is capped at the documented 256 characters',
    (openAiBody({ ...or, cacheKey: 'k'.repeat(300) }) as any).session_id.length === 256);

  const oa: CallArgs = { ...base, provider: 'openai', modelId: 'gpt-5.6-luna', paramStyle: 'reasoning', messages: multi };
  const withKey = openAiBody({ ...oa, cacheKey: 'u42' }) as any;
  const { prompt_cache_key: pck, ...rest } = withKey;
  check('OpenAI: prompt_cache_key from cacheKey, and otherwise the body is unchanged',
    pck === 'u42' && JSON.stringify(rest) === JSON.stringify(openAiBody(oa)) && !('session_id' in withKey) &&
      breakpoints(withKey).length === 0 && !('prompt_cache_options' in withKey) && !('prompt_cache_retention' in withKey));
  check('OpenAI: no cacheKey, no prompt_cache_key', !('prompt_cache_key' in (openAiBody(oa) as any)));
  for (const provider of ['xai', 'deepseek']) {
    const p: CallArgs = { ...oa, provider, modelId: 'm', paramStyle: undefined };
    check(`${provider}: a cacheKey adds nothing to the body (no undocumented parameters)`,
      JSON.stringify(openAiBody({ ...p, cacheKey: 'u42' })) === JSON.stringify(openAiBody(p)));
  }

  // ---------------------------------------------------------------------------
  // usage blocks
  // ---------------------------------------------------------------------------
  const uo = usageFromOpenAi({
    prompt_tokens: 2000, completion_tokens: 50,
    prompt_tokens_details: { cached_tokens: 1200, cache_write_tokens: 500 },
    completion_tokens_details: { reasoning_tokens: 10 },
  }, 'openai');
  check('OpenAI usage: cache reads and writes both come out of prompt_tokens',
    uo?.inTokens === 300 && uo.cacheReadTokens === 1200 && uo.cacheWriteTokens === 500 && uo.outTokens === 50 &&
      uo.providerCostMicros === undefined,
    JSON.stringify(uo));
  check('OpenAI usage: no details block means everything is ordinary input',
    JSON.stringify(usageFromOpenAi({ prompt_tokens: 10, completion_tokens: 2 }, 'openai')) ===
      JSON.stringify({ inTokens: 10, outTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 }));
  check('usage: cached counts above the total give zero ordinary input, never negative',
    usageFromOpenAi({ prompt_tokens: 100, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 90, cache_write_tokens: 30 } }, 'xai')?.inTokens === 0);
  const ud = usageFromOpenAi({ prompt_tokens: 1000, completion_tokens: 20, prompt_cache_hit_tokens: 600, prompt_cache_miss_tokens: 400 }, 'deepseek');
  check('DeepSeek usage: prompt_cache_hit_tokens is the read, no write',
    ud?.inTokens === 400 && ud.cacheReadTokens === 600 && ud.cacheWriteTokens === 0, JSON.stringify(ud));
  check('usage: no usage block is null (the caller falls back to an estimate)',
    usageFromOpenAi(undefined, 'openai') === null && usageFromOpenAi({ prompt_tokens: 5 }, 'openai') === null);

  const orUse = (u: Record<string, unknown>) =>
    usageFromOpenAi({ prompt_tokens: 3000, completion_tokens: 40, ...u }, 'openrouter');
  const ur = orUse({ prompt_tokens_details: { cached_tokens: 2000, cache_write_tokens: 700 }, cost: 0.000123 });
  check('OpenRouter usage: reads and writes subtracted, cost in USD becomes integer micro-dollars',
    ur?.inTokens === 300 && ur.cacheReadTokens === 2000 && ur.cacheWriteTokens === 700 && ur.providerCostMicros === 123,
    JSON.stringify(ur));
  check('OpenRouter usage: BYOK upstream cost is added to OpenRouter\'s own fee',
    orUse({ cost: 0.0001, cost_details: { upstream_inference_cost: 0.0019 } })?.providerCostMicros === 2000 &&
      orUse({ cost: 0.0005, cost_details: { upstream_inference_cost: null } })?.providerCostMicros === 500);
  check('OpenRouter usage: a cost that is not a finite non-negative number is ignored',
    [Number.NaN, -1, '0.1', null, Number.POSITIVE_INFINITY].every((c) => orUse({ cost: c })?.providerCostMicros === undefined));
  check('usage: `cost` from any provider but OpenRouter is not read',
    usageFromOpenAi({ prompt_tokens: 1, completion_tokens: 1, cost: 0.5 }, 'xai')?.providerCostMicros === undefined);

  const luna = await one<{ w: string; r: string; i: string }>(
    `SELECT price_cache_write_micros_per_mtok AS w, price_cache_read_micros_per_mtok AS r, price_in_micros_per_mtok AS i
       FROM models WHERE provider = 'openai' AND model_id = 'gpt-5.6-luna'`);
  check('GPT-5.6 Luna prices a cache write at 1.25x input ($0.25/MTok), a read at $0.02',
    Number(luna?.w) === 250000 && Number(luna?.r) === 20000 && Number(luna?.i) === 200000, JSON.stringify(luna));

  // ---------------------------------------------------------------------------
  // the tool loop: cacheKey reaches every step, provider cost is summed or stays absent
  // ---------------------------------------------------------------------------
  const seen: CallArgs[] = [];
  let costs: (number | undefined)[] = [];
  const answer = JSON.stringify({ text: 'ok', emotions: [{ name: 'HAPPY', sec: 3 }] });
  setProviderOverride(async (a) => {
    seen.push(a);
    const step = seen.length - 1;
    const r: CallResult = {
      raw: step === 0 ? '' : answer, inTokens: 10, outTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 20,
      estimated: false, toolCalls: step === 0 ? [{ id: `k${seen.length}`, name: 'calculate', args: { expression: '1+1' } }] : [],
    };
    if (costs[step] !== undefined) r.providerCostMicros = costs[step];
    return r;
  });
  try {
    const calc = ALL_TOOLS.filter((t) => t.name === 'calculate');
    const ctx = { userId: 0, lang: 'en', timezone: 'UTC', audience: 'adult' as const, memoryMode: 'summary' as const, sessionId: null, location: null };
    const call = { provider: 'openrouter', modelId: 'anthropic/claude-haiku-4.5', system: 'SYS', maxTokens: 400, messages: single, cacheKey: 'u7' };

    costs = [120, 80];
    const l1 = await runToolLoop({ call, tools: calc, ctx });
    check('tool loop: cacheKey reaches every step', seen.length === 2 && seen.every((a) => a.cacheKey === 'u7'));
    check('tool loop: provider cost and cache counters are summed across steps',
      l1.use.providerCostMicros === 200 && l1.use.cacheRead === 200 && l1.use.cacheWrite === 40, JSON.stringify(l1.use));

    seen.length = 0;
    costs = [];
    const l2 = await runToolLoop({ call, tools: calc, ctx });
    check('tool loop: no step reported a cost → providerCostMicros stays absent (NULL), not 0',
      seen.length === 2 && !('providerCostMicros' in l2.use), JSON.stringify(l2.use));
  } finally {
    setProviderOverride(null);
  }
}
