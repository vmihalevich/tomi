import { Router } from 'express';
import { z } from 'zod';
import { recordEvent, type EventKind } from '../telemetry.js';
import { ipRateLimit } from '../ratelimit.js';

export const telemetryRouter = Router();

/**
 * The one public write endpoint.
 *
 * It has to be public: half the question is how many people open the app *without* signing
 * in, and an endpoint only signed-in users can reach cannot answer that. So it accepts the
 * smallest possible payload — an event name, an app version, a referrer host — and derives
 * everything else server-side, where the client cannot lie about it and cannot smuggle
 * anything personal in.
 *
 * Its own tighter rate limit sits in front: it is unauthenticated, it writes a row, and the
 * blanket limiter is calibrated for reads.
 */
const Batch = z.object({
  events: z
    .array(
      z.object({
        kind: z.enum(['open', 'heartbeat', 'message', 'error', 'install', 'voice']),
        app_version: z.string().max(40).optional(),
        referrer: z.string().max(500).optional(),
        // a small, bounded bag: an error code, a scene name. Never text the user typed.
        meta: z.record(z.string().max(40), z.union([z.string().max(120), z.number(), z.boolean()])).optional(),
      }),
    )
    .min(1)
    .max(20),
});

telemetryRouter.post('/telemetry', ipRateLimit({ windowMs: 60_000, max: 30 }), async (req, res) => {
  const p = Batch.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'bad telemetry' });
    return;
  }

  for (const e of p.data.events) {
    await recordEvent({
      req,
      kind: e.kind as EventKind,
      // set when the request happens to carry a token; anonymous visits are the point here
      userId: req.user?.id ?? null,
      appVersion: e.app_version ?? null,
      referrer: e.referrer ?? null,
      meta: e.meta ?? null,
    });
  }

  res.status(204).end();
});
