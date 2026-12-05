import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { log, requestLog } from './log.js';
import { ipRateLimit } from './ratelimit.js';
import { authenticate, edgeToken, requireAdmin, requireConfirmed } from './auth.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { memoryRouter } from './routes/memory.js';
import { adminRouter } from './routes/admin.js';
import { telemetryRouter } from './routes/telemetry.js';
import { notifyRouter } from './routes/notify.js';
import { voiceRouter } from './routes/voice.js';
import { weatherRouter } from './routes/weather.js';
import { profileRouter } from './routes/profile.js';
import { remindersRouter } from './routes/reminders.js';
import { readingRouter } from './routes/reading.js';
import { needsRouter } from './routes/needs.js';

/**
 * Builds the app without binding a port.
 *
 * Split out of server.ts so tests can drive the real routing, validation and auth stack
 * instead of calling handler functions directly. `app.listen` at module scope meant
 * importing the server started one — which is why the HTTP layer had no tests at all, and
 * why the memory_mode dead end survived so long.
 */
export function createApp(opts: { isReady?: () => boolean } = {}): express.Express {
  const isReady = opts.isReady ?? ((): boolean => true);
  const app = express();

  app.disable('x-powered-by');
  // how many proxies to look past for the real client IP — see config.trustProxyHops
  app.set('trust proxy', config.trustProxyHops);

  /**
   * This process only ever answers with JSON. Locking the browser down to that is a
   * one-liner here and closes off a category of mistakes — an error page that accidentally
   * renders HTML, a response someone later frames — without pulling in a dependency.
   */
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    // every response here carries an email, a balance or a token — none of it belongs in
    // any cache between this process and the browser
    res.setHeader('Cache-Control', 'no-store');
    if (config.isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(
    cors({
      origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
      credentials: false,
    }),
  );
  // a 70-message window of Cyrillic (2 bytes a char, quotes escaped) plus one camera frame
  app.use(express.json({ limit: '512kb' }));
  app.use(requestLog);

  /**
   * Health has to be cheap enough to be spammable.
   *
   * It pings the database, the pool holds ten connections, and the endpoint is anonymous —
   * so a hundred concurrent probes drained the pool, failed the real requests, and failed
   * the container's own healthcheck, which restarted it. Two seconds of cached answer costs
   * nothing in fidelity: a database that died within the last two seconds is not something
   * an orchestrator can act on any faster.
   */
  let dbProbe: { at: number; ok: boolean; error?: string } = { at: 0, ok: false };
  const probeDb = async (): Promise<typeof dbProbe> => {
    if (Date.now() - dbProbe.at < 2_000) return dbProbe;
    try {
      await pool.query('SELECT 1');
      dbProbe = { at: Date.now(), ok: true };
    } catch (e) {
      dbProbe = { at: Date.now(), ok: false, error: (e as Error).message };
    }
    return dbProbe;
  };

  app.get('/api/health', async (_req, res) => {
    // reports unready before the socket stops accepting, so an orchestrator takes this
    // instance out of rotation while in-flight requests finish
    if (!isReady()) {
      res.status(503).json({ ok: false, error: 'shutting down' });
      return;
    }
    const p = await probeDb();
    if (p.ok) res.json({ ok: true, ts: Date.now() });
    else res.status(503).json({ ok: false, error: p.error });
  });

  // Everything past this point is rate limited per address. Auth and billing have their own,
  // tighter limits; this is the blanket one that was missing entirely, which meant every
  // endpoint except /auth/* could be hammered as fast as the network allowed.
  app.use(ipRateLimit());

  // auth is public (login/register) plus its own protected routes; the rest is gated once.
  // Mounting everything on a shared '/api' with its own `authenticate` ran the middleware —
  // and its database lookup — three times per request.
  //
  // The admin mount goes first: on a shared prefix express runs both, so with '/api' ahead
  // of it every admin request authenticated twice, and the comment above was quietly false.
  app.use('/api/admin', authenticate, requireAdmin, adminRouter);
  app.post('/api/edge-token', (req, res, next) => void edgeToken(req, res).catch(next));
  app.use('/api', authRouter);
  // telemetry is deliberately outside `authenticate`: counting the people who have not
  // signed in is half of what it is for
  app.use('/api', telemetryRouter);
  // weather is public for the same reason as the clock: the widget exists before the account
  // does. It spends nothing, and it carries its own tighter per-address limit.
  app.use('/api', weatherRouter);
  // the release waiting list is public by definition — it is for people who do not have an
  // account and are waiting for a build that would let them make one
  app.use('/api', notifyRouter);
  // everything on this mount can spend money, which is exactly what an unconfirmed
  // account is not allowed to do while confirmation is armed
  app.use('/api', authenticate, requireConfirmed, chatRouter, memoryRouter, profileRouter, voiceRouter, remindersRouter, readingRouter, needsRouter);

  /**
   * A JSON 404 for everything else.
   *
   * requireAdmin answers a non-admin with a JSON `not found` so the admin API is
   * indistinguishable from a path that does not exist. It was distinguishable anyway:
   * express's default 404 is an HTML page, so the content type alone told an attacker which
   * of the two they had hit.
   */
  app.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    log.error('unhandled error', { req: req.id, err: err.message, stack: err.stack });
    // never hand an internal error message to a client — it leaks table names and paths
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
