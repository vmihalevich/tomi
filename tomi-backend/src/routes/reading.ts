import { Router, type Response } from 'express';
import type { ZodError } from 'zod';
import {
  getReadingState, updateProgress, recordSession, ProgressPatchSchema, SessionSchema, ReadingError,
} from '../reading/store.js';

/**
 * The reading trainer's server copy. Every query is scoped by the signed-in
 * user; a `user_id` in a body is dropped by the schema, never read.
 */
export const readingRouter = Router();

const badRequest = (res: Response, err: ZodError): void => {
  const issue = err.issues[0];
  res.status(400).json({ error: `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'bad request'}`, code: 'bad_reading' });
};

readingRouter.get('/reading', async (req, res) => {
  res.json(await getReadingState(req.user!.id));
});

readingRouter.put('/reading/progress', async (req, res) => {
  const p = ProgressPatchSchema.safeParse(req.body ?? {});
  if (!p.success) {
    badRequest(res, p.error);
    return;
  }
  res.json(await updateProgress(req.user!.id, p.data));
});

readingRouter.post('/reading/sessions', async (req, res) => {
  const p = SessionSchema.safeParse(req.body ?? {});
  if (!p.success) {
    badRequest(res, p.error);
    return;
  }
  try {
    res.json(await recordSession(req.user!.id, p.data));
  } catch (e) {
    if (e instanceof ReadingError) {
      res.status(e.status).json({ error: e.message, code: e.code });
      return;
    }
    throw e;
  }
});
