import { z } from 'zod';
import type { Audience } from '../prompt-user.js';
import type { ToolSpec } from '../providers.js';

/**
 * What a tool handler may know about the turn. Everything a handler touches in the database
 * is scoped by `userId` — ids arriving in model arguments are never trusted on their own.
 */
export interface ToolContext {
  userId: number;
  lang: string;
  /** profile timezone, else the one the client sent, else null */
  timezone: string | null;
  audience: Audience | null;
  memoryMode: string | null;
  sessionId: number | null;
  /** the stored city; already null for a child, whose location is never used */
  location: string | null;
  requestId?: string | null;
}

export interface ToolDef<A = any> {
  name: string;
  description: string;
  args: z.ZodType<A>;
  forChildren: boolean;
  /** hidden when memory_mode is 'off': the person asked not to be remembered */
  memory?: boolean;
  /** offered only while this holds (a key is configured, ...) */
  available?: () => boolean;
  timeoutMs?: number;
  /** the client refreshes its reminder schedule when one of these ran */
  changesReminders?: boolean;
  handler: (ctx: ToolContext, args: A) => Promise<unknown>;
}

/** A refusal the model is allowed to read: the code and message are ours, never upstream text. */
export class ToolFailure extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'ToolFailure';
  }
}

/** ~375 tokens at two characters per token, three results a round: the prompt stays bounded. */
export const RESULT_CAP = 1500;

export function toolError(code: string, message: string): string {
  return JSON.stringify({ type: 'tool_error', error: code, message: message.slice(0, 200) });
}

const shorten = (v: unknown, max: number): unknown => {
  if (typeof v === 'string') return v.length > max ? `${v.slice(0, max)}…` : v;
  if (Array.isArray(v)) return v.map((x) => shorten(x, max));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shorten(x, max)]));
  }
  return v;
};

/**
 * A handler's value as a JSON string no longer than RESULT_CAP, and still valid JSON.
 *
 * Lists are cut from the tail (they arrive ranked) after long strings are shortened; only
 * then does it fall back to a truncated text preview. Cutting the string itself would hand
 * the model half an object.
 */
export function capResult(value: unknown): string {
  let s = JSON.stringify(value ?? null);
  if (s.length <= RESULT_CAP) return s;

  let v = shorten(value, 300) as unknown;
  s = JSON.stringify(v);
  if (s.length <= RESULT_CAP) return s;

  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const obj = { ...(v as Record<string, unknown>) };
    const listKey = Object.keys(obj).find((k) => Array.isArray(obj[k]));
    if (listKey) {
      const list = [...(obj[listKey] as unknown[])];
      while (list.length && JSON.stringify({ ...obj, [listKey]: list, truncated: true }).length > RESULT_CAP) list.pop();
      const out = JSON.stringify({ ...obj, [listKey]: list, truncated: true });
      if (out.length <= RESULT_CAP) return out;
    }
  }
  return JSON.stringify({ type: 'truncated', preview: s.slice(0, RESULT_CAP - 60) });
}

/** Keys every dialect accepts. Gemini rejects `$schema`, `additionalProperties` and friends. */
const SCHEMA_KEYS = new Set([
  'type', 'description', 'properties', 'required', 'enum', 'items',
  'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems',
]);

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (!SCHEMA_KEYS.has(k)) continue;
    // zod's int() bounds are ±2^53: noise every call pays for, and nothing a model needs
    if ((k === 'minimum' || k === 'maximum') && typeof v === 'number' && Math.abs(v) > 1e12) continue;
    if (k === 'properties' && v && typeof v === 'object') {
      out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([p, s]) => [p, clean(s)]));
    } else out[k] = clean(v);
  }
  return out;
}

const specs = new WeakMap<ToolDef, ToolSpec>();

export function toolSpec(def: ToolDef): ToolSpec {
  const hit = specs.get(def);
  if (hit) return hit;
  // no free-form maps in tool arguments: Gemini refuses an object with no declared properties
  const schema = clean(z.toJSONSchema(def.args, { io: 'input', unrepresentable: 'any' })) as Record<string, unknown>;
  if (!schema.properties) schema.properties = {};
  const spec = { name: def.name, description: def.description, parameters: schema };
  specs.set(def, spec);
  return spec;
}
