import { S } from '@/settings/store';

/**
 * Counting sessions, not people.
 *
 * The server derives the country and a daily-rotating visitor hash from the request itself;
 * nothing identifying is sent from here, and nothing the user typed ever leaves in an
 * event. What goes up is an event name and a version string.
 *
 * The heartbeat is the point of the whole module. Without it the only trace a person leaves
 * is an AI call, so someone who opens the app, watches the face for ten minutes and closes
 * it is invisible — and "how long do people actually keep it open" was unanswerable.
 */

const ENDPOINT = '/api/telemetry';
const HEARTBEAT_MS = 5 * 60_000;
const APP_VERSION = __APP_VERSION__;

type Kind = 'open' | 'heartbeat' | 'message' | 'error' | 'install' | 'voice';

interface Event {
  kind: Kind;
  app_version?: string;
  referrer?: string;
  meta?: Record<string, string | number | boolean>;
}

let queue: Event[] = [];
let flushTimer: number | null = null;

function endpoint(): string {
  const base = S.backendUrl?.replace(/\/$/, '') ?? '';
  return `${base}${ENDPOINT}`;
}

async function flush(): Promise<void> {
  if (!queue.length || !S.useBackend) {
    queue = [];
    return;
  }
  const events = queue.slice(0, 20);
  queue = queue.slice(20);
  try {
    await fetch(endpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events }),
      // the page may be closing; this must not hold it open or raise an unhandled rejection
      keepalive: true,
    });
  } catch {
    /* telemetry is never worth surfacing to a user, and never worth a retry storm */
  }
}

function track(kind: Kind, meta?: Record<string, string | number | boolean>): void {
  queue.push({
    kind,
    app_version: APP_VERSION,
    referrer: kind === 'open' ? document.referrer || undefined : undefined,
    meta,
  });
  // batched: a chatty client would otherwise spend more requests on counting itself than
  // on talking
  if (flushTimer === null) {
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      void flush();
    }, 2000);
  }
}

export function initTelemetry(): void {
  track('open');

  // Only while the tab is actually visible: a heartbeat from a background tab measures how
  // long a browser was open, which is not a thing anybody wants to know.
  let beat: number | null = null;
  const start = (): void => {
    if (beat === null) beat = window.setInterval(() => track('heartbeat'), HEARTBEAT_MS);
  };
  const stop = (): void => {
    if (beat !== null) {
      clearInterval(beat);
      beat = null;
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stop();
      void flush();
    } else {
      start();
    }
  });
  if (!document.hidden) start();

  window.addEventListener('pagehide', () => void flush());
  window.addEventListener('appinstalled', () => track('install'));
}
