import { z } from 'zod';
import { readingSummary } from '../../reading/store.js';
import { localIso } from './time.js';
import type { ToolDef } from './types.js';

const day = (at: string, tz: string | null): string => (tz ? localIso(new Date(at), tz) : at).slice(0, 10);

/** Read-only: the trainer's progression is the client's job, the model only reports it. */
export const readingProgress: ToolDef<{ days?: number }> = {
  name: 'reading_progress',
  description:
    "The user's reading-trainer progress: current speed, mode, last speed check, sessions, " +
    'comprehension and how the speed changed over the last `days` (default 30).',
  args: z.object({ days: z.number().int().min(1).max(90).optional() }),
  forChildren: true,
  handler: async (ctx, a) => {
    const days = a.days ?? 30;
    const s = await readingSummary(ctx.userId, days);
    const base = s.progress.base_wpm;
    if (base === null && s.train + s.checks === 0 && !s.lastCheck) {
      return { started: false, note: 'no reading sessions yet' };
    }
    const change = base !== null && s.baseAtStart ? Math.round(((base - s.baseAtStart) / s.baseAtStart) * 1000) / 10 : null;
    return {
      started: true,
      base_wpm: base,
      mode: s.progress.mode,
      auto_progress: s.progress.auto,
      last_check: s.lastCheck ? { wpm: s.lastCheck.wpm, date: day(s.lastCheck.at, ctx.timezone) } : null,
      period_days: days,
      training_sessions: s.train,
      speed_checks: s.checks,
      comprehension_pct: s.comprehension === null ? null : Math.round(s.comprehension * 100),
      base_change_pct: change,
    };
  },
};
