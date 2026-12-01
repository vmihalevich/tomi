import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

/**
 * Structured logging, no dependency.
 *
 * `console.log` with interpolated strings is unsearchable the moment there is more than one
 * request in flight: you get fragments with no way to tell which call they belong to. One
 * JSON object per line, with a request id threaded through, is the difference between
 * "something 500s sometimes" and an answer.
 *
 * Development keeps the human-readable form — nobody wants to read JSON while typing.
 */
type Level = 'debug' | 'info' | 'warn' | 'error';

type Fields = Record<string, unknown>;

function emit(level: Level, msg: string, fields?: Fields): void {
  if (config.isProd) {
    // one line, one object: whatever collects stdout can index it
    process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields })}\n`);
    return;
  }
  const tail = fields && Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : '';
  const line = `${level.padEnd(5)} ${msg}${tail}`;
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}

export const log = {
  debug: (msg: string, f?: Fields) => emit('debug', msg, f),
  info: (msg: string, f?: Fields) => emit('info', msg, f),
  warn: (msg: string, f?: Fields) => emit('warn', msg, f),
  error: (msg: string, f?: Fields) => emit('error', msg, f),
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id?: string;
    }
  }
}

/**
 * Tags every request with an id and logs how it ended.
 *
 * The id goes back to the client in `x-request-id` too, so a user reporting "it broke"
 * can hand over the one string that finds the request in the log.
 */
export function requestLog(req: Request, res: Response, next: NextFunction): void {
  const id = randomUUID();
  req.id = id;
  res.setHeader('x-request-id', id);

  const started = Date.now();
  res.on('finish', () => {
    const fields: Fields = {
      req: id,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Date.now() - started,
      // the whole point of trust proxy: if this ever shows one address for every user
      // again, every per-IP limit in the service is a single shared bucket
      ip: req.ip,
    };
    // populated by `authenticate`; absent on public routes, which is itself worth seeing
    if (req.user?.id) fields.user = req.user.id;

    // health checks fire every few seconds and would drown everything else
    if (req.path === '/api/health' && res.statusCode < 400) return;

    if (res.statusCode >= 500) log.error('request failed', fields);
    else if (res.statusCode >= 400) log.warn('request rejected', fields);
    else log.info('request', fields);
  });

  next();
}
