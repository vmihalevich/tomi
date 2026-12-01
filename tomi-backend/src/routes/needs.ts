import { Router } from 'express';
import { NeedsSchema, saveNeeds, loadNeeds } from '../companion/needs.js';

/** Tomi's needs across devices: the client reads them on start and writes them on leaving. */
export const needsRouter = Router();

needsRouter.get('/needs', async (req, res) => {
  res.json((await loadNeeds(req.user!.id)) ?? { needs: null, age_ms: null });
});

needsRouter.put('/needs', async (req, res) => {
  const p = NeedsSchema.safeParse(req.body ?? {});
  if (!p.success) {
    res.status(400).json({ error: 'bad needs', code: 'bad_needs' });
    return;
  }
  await saveNeeds(req.user!.id, p.data);
  res.json({ ok: true });
});
