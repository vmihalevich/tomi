import { log } from '../../log.js';
import { redactSecrets, type ToolCall } from '../providers.js';
import { calculate, getTimeInfo } from './basic.js';
import { chatSearch, memoryEdit, memoryForget, memoryRemember, memorySearch, updateUserProfile } from './memory.js';
import { readingProgress } from './reading.js';
import { remindersCancel, remindersCreate, remindersList } from './reminders.js';
import { searchWeb } from './search.js';
import { capResult, toolError, ToolFailure, type ToolContext, type ToolDef } from './types.js';
import { getWeather } from './weather.js';
import type { Audience } from '../prompt-user.js';

/** Every tool the model can be offered. Order is the order the model reads them in. */
export const ALL_TOOLS: ToolDef[] = [
  memorySearch, memoryRemember, memoryEdit, memoryForget, updateUserProfile,
  getTimeInfo, calculate, readingProgress,
  chatSearch, getWeather, remindersCreate, remindersList, remindersCancel, searchWeb,
];

export const DEFAULT_TOOL_TIMEOUT_MS = 5_000;

/**
 * The tools this user may be offered on this turn: every tool, minus memory tools when memory
 * is off (or unknown — recall failed and the mode was never read), minus everything not
 * cleared for children when the user is a child, minus tools whose backing service is not
 * configured.
 */
export function toolsForTurn(args: {
  audience: Audience | null;
  memoryMode: string | null;
}): ToolDef[] {
  return ALL_TOOLS.filter((t) =>
    !(t.memory && (!args.memoryMode || args.memoryMode === 'off'))
    && !(args.audience === 'child' && !t.forChildren)
    && !(t.available && !t.available()));
}

export interface ToolRun {
  name: string;
  ok: boolean;
  /** JSON string, capped — exactly what the model reads back */
  content: string;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ToolFailure('timeout', 'the tool took too long')), Math.max(1, ms));
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/**
 * Run one call. Never throws: every failure — unknown tool, bad arguments, a timeout, a bug —
 * comes back as the tool_error envelope for the model to read. The model sees our own code
 * and message only; whatever an exception said goes to the log, redacted.
 */
export async function runTool(
  offered: ToolDef[],
  call: ToolCall,
  ctx: ToolContext,
  budgetMs: number = DEFAULT_TOOL_TIMEOUT_MS,
): Promise<ToolRun> {
  const def = offered.find((t) => t.name === call.name);
  const name = def?.name ?? String(call.name).slice(0, 64);
  if (!def) return { name, ok: false, content: toolError('unknown_tool', 'no such tool') };
  if (call.args === null || typeof call.args !== 'object') {
    return { name, ok: false, content: toolError('invalid_arguments', 'arguments must be a JSON object') };
  }
  const parsed = def.args.safeParse(call.args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    return { name, ok: false, content: toolError('invalid_arguments', `${where}${issue?.message ?? 'invalid'}`) };
  }
  try {
    const value = await withTimeout(def.handler(ctx, parsed.data), Math.min(budgetMs, def.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS));
    return { name, ok: true, content: capResult(value) };
  } catch (e) {
    if (e instanceof ToolFailure) return { name, ok: false, content: toolError(e.code, e.message) };
    log.warn('tool failed', { tool: name, user: ctx.userId, req: ctx.requestId, err: redactSecrets((e as Error).message) });
    return { name, ok: false, content: toolError('internal', 'the tool failed') };
  }
}
