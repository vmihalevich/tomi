import { MAIL_WARNING, config } from './config.js';
import { pool } from './db/pool.js';
import { log } from './log.js';
import { createApp } from './app.js';
import { sweepStaleReservations } from './billing.js';
import {
  purgeOldAuthAttempts, purgeExpiredTranscripts, purgeEmbeddingCache, purgeOldAppEvents,
} from './maintenance.js';
import { closeIdleSessions } from './memory/extract.js';
import { rollupRecent } from './rollup.js';
import { flushMailOutbox } from './mailer.js';
import { purgeWeatherCache } from './routes/weather.js';

/**
 * Flipped before the socket stops accepting, so /api/health reports unready while
 * in-flight requests are still draining.
 */
let ready = true;

const app = createApp({ isReady: () => ready });

const server = app.listen(config.port, () => {
  log.info('listening', { port: config.port, env: config.isProd ? 'production' : 'development' });
  // Loud, and on its own line, because this one is not an error and will otherwise be read as
  // normal startup noise. It is repeated in the admin console for the same reason: a warning
  // that lives only in a log nobody tails has not warned anybody.
  if (MAIL_WARNING) log.warn('mail is not configured', { detail: MAIL_WARNING });
  const missing = Object.entries(config.keys).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) log.warn('no provider key configured', { providers: missing });
});

// A process killed mid-call leaves credits reserved. Refund them: once at boot, then every
// five minutes. Hourly meant a crash could hold a user's balance hostage for an hour, and
// on a $0.50 allowance that is the whole balance.
const sweep = (): void => {
  void sweepStaleReservations().catch((e: Error) => log.error('sweep failed', { err: e.message }));
};
sweep();
const sweepTimer = setInterval(sweep, 5 * 60_000);
sweepTimer.unref();

// Sessions nobody has touched get closed: summarised, facts extracted, working state
// cleared. This is what turns a conversation into memory, and it has to happen on a timer
// because it happens when the user has stopped typing — the one moment there is no request
// to hang it off.
const idle = (): void => {
  void closeIdleSessions(config.memory.idleMinutes)
    .catch((e: Error) => log.error('idle session sweep failed', { err: e.message }));
};
const idleTimer = setInterval(idle, 5 * 60_000);
idleTimer.unref();

// A confirmation email that arrives in a minute is fine; one that arrives in an hour has
// already lost the person. Cheap no-op while SMTP is unconfigured.
const mailFlush = (): void => {
  void flushMailOutbox().catch((e: Error) => log.error('mail flush failed', { err: e.message }));
};
const mailTimer = setInterval(mailFlush, 60_000);
mailTimer.unref();

// Retention and cleanup are cheap and rare — one hourly pass covers all of it.
const housekeeping = (): void => {
  void purgeOldAuthAttempts().catch((e: Error) => log.error('auth purge failed', { err: e.message }));
  void purgeExpiredTranscripts().catch((e: Error) => log.error('transcript purge failed', { err: e.message }));
  void purgeEmbeddingCache().catch((e: Error) => log.error('embedding cache purge failed', { err: e.message }));
  // app_events is the fastest-growing table here and the only one whose content is already
  // saved elsewhere — rollupRecent() below folds each day into metrics_daily
  void purgeOldAppEvents().catch((e: Error) => log.error('app event purge failed', { err: e.message }));
  // the dashboard reads days, not rows; recomputing the recent ones keeps it honest without
  // ever scanning the whole audit trail
  void rollupRecent().catch((e: Error) => log.error('metrics rollup failed', { err: e.message }));
  // in-memory and keyed by a coordinate the caller chose: it is capped, but a cap alone
  // leaves an hour-old forecast for a city nobody is in taking up a slot
  purgeWeatherCache();
};
housekeeping();
const houseTimer = setInterval(housekeeping, 3_600_000);
houseTimer.unref();

/**
 * Without this, SIGTERM killed the process mid-call and every in-flight reservation sat
 * held until the hourly sweeper noticed. Deploys did that on every restart.
 *
 * Order matters: stop passing health checks, let open requests drain, then close the pool.
 * The timeout is the backstop — a wedged upstream must not block a deploy forever.
 */
let stopping = false;
function shutdown(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  ready = false;
  log.info('shutting down', { signal });

  const forced = setTimeout(() => {
    log.error('forced exit: connections did not drain in time');
    process.exit(1);
  }, 15_000);

  server.close(() => {
    clearInterval(sweepTimer);
    clearInterval(idleTimer);
    clearInterval(houseTimer);
    pool
      .end()
      .then(() => {
        clearTimeout(forced);
        log.info('shutdown complete');
        process.exit(0);
      })
      .catch((e: Error) => {
        log.error('pool did not close cleanly', { err: e.message });
        process.exit(1);
      });
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
