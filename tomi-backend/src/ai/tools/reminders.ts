import { z } from 'zod';
import {
  resolveDue, createReminder, listReminders, cancelReminder, ReminderError, MAX_REMINDER_TEXT,
} from '../../reminders.js';
import { localIso } from './time.js';
import { ToolFailure, type ToolDef } from './types.js';

/**
 * The model sets and cancels reminders; the device fires them with a local phrase and never
 * asks the model anything at that moment (reminders.ts).
 */

const asFailure = (e: unknown): never => {
  if (e instanceof ReminderError) throw new ToolFailure(e.code, e.message);
  throw e;
};

const shown = (tz: string | null, dueAt: string): string | null => (tz ? localIso(new Date(dueAt), tz) : null);

export const remindersCreate: ToolDef<{ text: string; due?: string; in_minutes?: number }> = {
  name: 'reminders_create',
  description:
    "Set a reminder the device will announce. Give `due` as local time in the user's timezone " +
    '(2026-09-23T09:00) or `in_minutes` for relative times ("in 20 minutes"). Only when the user asks.',
  args: z.object({
    text: z.string().min(1).max(MAX_REMINDER_TEXT).describe('what to remind about, short'),
    due: z.string().max(40).optional(),
    in_minutes: z.number().int().min(1).max(527_040).optional(),
  }),
  forChildren: true,
  changesReminders: true,
  handler: async (ctx, a) => {
    try {
      const at = resolveDue({ due: a.due, in_minutes: a.in_minutes }, ctx.timezone);
      const r = await createReminder(ctx.userId, a.text, at, 'tool');
      return { id: r.id, text: r.text, due_utc: r.due_at, due_local: shown(ctx.timezone, r.due_at) };
    } catch (e) {
      return asFailure(e);
    }
  },
};

export const remindersList: ToolDef<Record<string, never>> = {
  name: 'reminders_list',
  description: "The user's upcoming reminders.",
  args: z.object({}),
  forChildren: true,
  handler: async (ctx) => {
    const rows = await listReminders(ctx.userId, { limit: 20 });
    return { items: rows.map((r) => ({ id: r.id, text: r.text, due_local: shown(ctx.timezone, r.due_at), due_utc: r.due_at })) };
  },
};

export const remindersCancel: ToolDef<{ id: number }> = {
  name: 'reminders_cancel',
  description: 'Cancel a reminder by its id (from reminders_list).',
  args: z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
  forChildren: true,
  changesReminders: true,
  handler: async (ctx, { id }) => {
    if (!(await cancelReminder(ctx.userId, id))) throw new ToolFailure('not_found', 'no such open reminder');
    return { cancelled: true };
  },
};
