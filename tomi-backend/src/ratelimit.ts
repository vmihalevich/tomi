import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';

/**
 * A blanket per-address request ceiling, in memory.
 *
 * The service had three limits and no floor: signups and logins were counted in the
 * database, credit spending was serialised by the billing lock, and everything else — every
 * memory read, every session list, every 401 probe — was unlimited. That is enough to keep
 * the process busy and the pool empty without spending a single credit.
 *
 * In memory, not in Postgres: this runs on every request, and a limiter that costs a
 * database round trip is a denial-of-service amplifier rather than a defence. One process
 * serves this app, so a shared store would buy nothing today; if a second instance ever
 * appears, this is the file that has to learn about Redis.
 */
interface Bucket {
  count: number;
  resetAt: number;
}

export function ipRateLimit(opts: { windowMs?: number; max?: number } = {}) {
  const windowMs = opts.windowMs ?? config.rateLimit.windowMs;
  const max = opts.max ?? config.rateLimit.maxPerWindow;
  const buckets = new Map<string, Bucket>();

  // Buckets outlive their window only until the next sweep. Without this the map is an
  // unbounded cache keyed by attacker-controlled input — a slow memory leak with a name.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, b] of buckets) if (b.resetAt <= now) buckets.delete(ip);
  }, windowMs);
  sweep.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip ?? 'unknown';
    const now = Date.now();
    const b = buckets.get(ip);

    if (!b || b.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    b.count++;
    if (b.count > max) {
      const retryAfter = Math.max(1, Math.ceil((b.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'too many requests', retry_after: retryAfter });
      return;
    }
    next();
  };
}
