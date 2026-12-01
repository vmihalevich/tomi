import { z } from 'zod';
import { CalcError, CALC_MAX_LENGTH, evaluate, formatNumber } from './calc.js';
import { formatOffset, localIso, localParts, zoneOffsetMs } from './time.js';
import { ToolFailure, type ToolDef } from './types.js';

/** Tools that cost nothing and touch no stored data. */

export const getTimeInfo: ToolDef<Record<string, never>> = {
  name: 'get_time_info',
  description: "The current local date, time and weekday in the user's timezone.",
  args: z.object({}),
  forChildren: true,
  handler: async (ctx) => {
    const tz = ctx.timezone ?? 'UTC';
    const now = new Date();
    const p = localParts(now, tz);
    return {
      timezone: tz,
      timezone_known: ctx.timezone !== null,
      local: localIso(now, tz),
      date: localIso(now, tz).slice(0, 10),
      time: localIso(now, tz).slice(11),
      weekday: p.weekday,
      utc_offset: formatOffset(zoneOffsetMs(now, tz)),
      utc: now.toISOString(),
    };
  },
};

export const calculate: ToolDef<{ expression: string }> = {
  name: 'calculate',
  description:
    'Exact arithmetic. Supports + - * / % ^, parentheses, sqrt abs round floor ceil ln log exp sin cos tan min max, pi, e. ' +
    'Use it instead of computing in your head.',
  args: z.object({
    expression: z.string().min(1).max(CALC_MAX_LENGTH).describe('e.g. (17.5 * 3 + 2) / 4'),
  }),
  forChildren: true,
  handler: async (_ctx, { expression }) => {
    try {
      return { expression, result: formatNumber(evaluate(expression)) };
    } catch (e) {
      if (e instanceof CalcError) throw new ToolFailure(e.code, e.message);
      throw e;
    }
  },
};
