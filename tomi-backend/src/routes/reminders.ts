import { Router } from 'express';
import { z } from 'zod';
import { listReminders, completeReminder, cancelReminder } from '../reminders.js';

/**
 * What the device needs to fire reminders on its own: the list, the ones due now, and a way
 * to mark one done or cancel it. Creating is the model's job (the reminders_create tool); the
 * device announces with a phrase from its own dictionaries — no model call at fire time.
 */
export const remindersRouter = Router();

const Id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const ListQuery = z.object({
  due: z.enum(['1', 'true']).optional(),
  /** with `due`: also include what falls due in the next N minutes (a scheduling window) */
  within: z.coerce.number().int().min(0).max(1440).optional(),
});

remindersRouter.get('/reminders', async (req, res) => {
  const p = ListQuery.safeParse(req.query);
  if (!p.success) {
    res.status(400).json({ error: 'bad query' });
    return;
  }
  const rows = await listReminders(req.user!.id, {
    dueWithinMinutes: p.data.due ? p.data.within ?? 0 : undefined,
  });
  res.json({ reminders: rows });
});

remindersRouter.post('/reminders/:id/done', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }
  if (!(await completeReminder(req.user!.id, id.data))) {
    res.status(404).json({ error: 'no such open reminder' });
    return;
  }
  res.json({ ok: true });
});

remindersRouter.delete('/reminders/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }
  if (!(await cancelReminder(req.user!.id, id.data))) {
    res.status(404).json({ error: 'no such open reminder' });
    return;
  }
  res.json({ ok: true });
});
