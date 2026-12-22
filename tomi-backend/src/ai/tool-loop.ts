import { config } from '../config.js';
import type { ModelRow, TokenUse } from '../billing.js';
import { callProvider, ProviderError, type CallArgs, type ChatMessage, type ToolSpec } from './providers.js';
import { estimateTokens, promptChars } from './tokens.js';
import { runTool, type ToolRun } from './tools/registry.js';
import { RESULT_CAP, toolError, toolSpec, type ToolContext, type ToolDef } from './tools/types.js';

/**
 * One chat turn with tools: the model may ask for tools, sees their results, and answers.
 *
 *   - at most MAX_STEPS model calls: two tool rounds and a final answer;
 *   - at most MAX_CALLS_PER_ROUND tools run per round; further calls get an error result,
 *     and a round with more than MAX_CALLS_ANSWERED calls is abandoned outright;
 *   - the last allowed call goes out with tool_choice 'none'. Without that, a model that
 *     keeps asking for tools reaches the step cap holding a tool call instead of the JSON
 *     reply, and the user gets silence for a turn that cost three calls. The definitions
 *     stay in that request because the history now holds tool turns, which some providers
 *     refuse to read without them;
 *   - the whole turn shares one deadline, TURN_BUDGET_MS — see RESERVATION_STALE_MS in
 *     billing.ts, which must stay above it.
 *
 * Billing is the caller's: one reservation for the worst case of every step
 * (worstToolTurnTokens), one settle with the summed use. That keeps one usage_events row per
 * turn, so rate limits count turns rather than steps.
 */

export const MAX_STEPS = 3;
export const MAX_CALLS_PER_ROUND = 3;
export const MAX_CALLS_ANSWERED = 10;
/** The budget a single call always had. Three steps share it rather than each getting it. */
export const TURN_BUDGET_MS = config.providerTimeoutMs;

/**
 * Providers prepend their own tool-use instructions to every request that carries tools
 * (Anthropic documents a few hundred tokens); reserved per call rather than guessed at zero.
 */
const TOOL_OVERHEAD_TOKENS = 700;
/** a tool result's wrapping on the wire: call id, name, block type */
const RESULT_WRAP_CHARS = 200;
const ERROR_RESULT_CHARS = 280;

export interface ToolTurnWorst {
  inTokens: number;
  outTokens: number;
}

/**
 * The most a tool turn can cost, in tokens.
 *
 * Step k re-sends everything before it: the base prompt and tool definitions, plus for each
 * earlier round the model's own tool-call turn (at most one output ceiling) and the capped
 * results. So input grows linearly per step and the sum is arithmetic; output is one ceiling
 * per step.
 */
export function worstToolTurnTokens(
  model: Pick<ModelRow, 'max_output_tokens' | 'chars_per_token'>,
  system: string,
  messages: ChatMessage[],
  specs: ToolSpec[],
  steps: number = MAX_STEPS,
): ToolTurnWorst {
  const base = estimateTokens(promptChars(system, messages) + JSON.stringify(specs).length, model.chars_per_token)
    + TOOL_OVERHEAD_TOKENS;
  const resultChars = MAX_CALLS_PER_ROUND * (RESULT_CAP + RESULT_WRAP_CHARS)
    + (MAX_CALLS_ANSWERED - MAX_CALLS_PER_ROUND) * (ERROR_RESULT_CHARS + RESULT_WRAP_CHARS);
  const growth = model.max_output_tokens + estimateTokens(resultChars, model.chars_per_token);
  return {
    inTokens: steps * base + growth * (steps * (steps - 1)) / 2,
    outTokens: steps * model.max_output_tokens,
  };
}

/**
 * A turn's summed use. `providerCostMicros` stays absent unless some step reported one: absent
 * means "the provider said nothing" (stored as NULL), which a 0 would misstate as "free".
 */
export type TurnUse = Required<Omit<TokenUse, 'providerCostMicros'>> & Pick<TokenUse, 'providerCostMicros'>;

export interface ToolLoopResult {
  raw: string;
  use: TurnUse;
  estimated: boolean;
  steps: number;
  tools: { name: string; ok: boolean }[];
  remindersChanged: boolean;
}

/** A provider failure after some steps already ran — `use` is what those steps consumed. */
export class ToolLoopError extends Error {
  constructor(readonly inner: unknown, readonly use: TurnUse, readonly estimated: boolean) {
    super((inner as Error)?.message ?? 'tool loop failed');
    this.name = 'ToolLoopError';
  }
}

export async function runToolLoop(args: {
  call: Omit<CallArgs, 'tools' | 'toolChoice' | 'timeoutMs'>;
  tools: ToolDef[];
  ctx: ToolContext;
  budgetMs?: number;
  maxSteps?: number;
  /** a tool is about to run; the client shows what Tomi is doing meanwhile */
  onTool?: (name: string) => void;
}): Promise<ToolLoopResult> {
  const budget = args.budgetMs ?? TURN_BUDGET_MS;
  const maxSteps = Math.max(1, args.maxSteps ?? MAX_STEPS);
  const deadline = Date.now() + budget;
  // what is kept back for the final answer when deciding whether another round fits
  const finalReserve = Math.floor(budget / 3);
  const specs = args.tools.map(toolSpec);

  const use: TurnUse = { in: 0, out: 0, cacheRead: 0, cacheWrite: 0 };
  let estimated = false;
  const ran: ToolRun[] = [];
  let remindersChanged = false;
  const messages: ChatMessage[] = [...args.call.messages];

  for (let step = 0; step < maxSteps; step++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new ToolLoopError(new ProviderError('turn budget exhausted'), use, estimated);
    }
    const final = step === maxSteps - 1 || (step > 0 && remaining < finalReserve);

    let r;
    try {
      r = await callProvider({
        ...args.call,
        messages,
        tools: specs,
        toolChoice: final ? 'none' : 'auto',
        timeoutMs: remaining,
      });
    } catch (e) {
      throw new ToolLoopError(e, use, estimated);
    }
    use.in += r.inTokens;
    use.out += r.outTokens;
    use.cacheRead += r.cacheReadTokens;
    use.cacheWrite += r.cacheWriteTokens;
    if (r.providerCostMicros !== undefined) use.providerCostMicros = (use.providerCostMicros ?? 0) + r.providerCostMicros;
    estimated ||= r.estimated;

    // A final step that still asks for tools (some routers ignore tool_choice) answers with
    // whatever text it has; a round nobody could answer in full goes straight to the final call.
    if (final || !r.toolCalls.length) {
      return { raw: r.raw, use, estimated, steps: step + 1, tools: ran.map(({ name, ok }) => ({ name, ok })), remindersChanged };
    }
    if (r.toolCalls.length > MAX_CALLS_ANSWERED) {
      // the tool turn is dropped from the history, so the next (final) call re-asks the same thing
      step = maxSteps - 2;
      continue;
    }

    messages.push({ role: 'assistant', content: r.raw, toolCalls: r.toolCalls, raw: r.assistantRaw });
    for (let i = 0; i < r.toolCalls.length; i++) {
      const call = r.toolCalls[i];
      let out: ToolRun;
      const toolBudget = deadline - Date.now() - finalReserve;
      if (i >= MAX_CALLS_PER_ROUND) {
        out = { name: call.name, ok: false, content: toolError('too_many_calls', `at most ${MAX_CALLS_PER_ROUND} tool calls per round`) };
      } else if (toolBudget < 250) {
        out = { name: call.name, ok: false, content: toolError('timeout', 'no time left for tools this turn') };
      } else {
        args.onTool?.(call.name);
        out = await runTool(args.tools, call, args.ctx, toolBudget);
        ran.push(out);
        if (out.ok && args.tools.find((t) => t.name === out.name)?.changesReminders) remindersChanged = true;
      }
      messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: out.content });
    }
  }
  // unreachable: the last step is always final
  throw new ToolLoopError(new Error('tool loop ended without an answer'), use, estimated);
}
