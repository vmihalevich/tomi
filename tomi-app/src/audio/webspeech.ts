import { allowed } from '@/platform/senses';
import { speechLang } from '@/i18n';

/**
 * The browser's own recogniser, wrapped so that both the plain and the hybrid path can use
 * it without duplicating the restart dance.
 *
 * Free and low-latency, but it exists only in Chrome and Safari, the audio goes to whoever
 * made the browser, and it hands back text — never the audio it heard. That last part is
 * why the hybrid path has to record in parallel: there is no way to ask this API for a
 * second opinion on what it just listened to.
 */

interface SRAlternative {
  transcript: string;
  /** Chrome fills this for final results; Safari often leaves it at 0 */
  confidence?: number;
}

interface SRResultList {
  length: number;
  [i: number]: { isFinal: boolean; [j: number]: SRAlternative };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: SRResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const SR: SpeechRecognitionCtor | undefined =
  (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

export const srSupported = (): boolean => Boolean(SR);

interface Heard {
  text: string;
  /** 0 means "no opinion", not "certainly wrong" — see the note in stt-hybrid.ts */
  confidence: number;
}

/** why the recogniser gave up for good */
type SRFail =
  /** the microphone was refused, by the user or by policy — only they can undo it */
  | 'denied'
  /** no usable input device, an engine that cannot serve this language, or a restart loop */
  | 'unavailable';

/**
 * Errors that a restart cannot fix. A refused microphone reports itself on every single
 * start(), so restarting on `onend` turned one refusal into an endless loop — and because
 * start() itself had not thrown, the caller was told listening had begun and left the UI
 * showing LISTENING at a microphone nobody had granted.
 */
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);

/**
 * Restart budget for everything else. An error we do not know by name can loop just as
 * tightly as a refused microphone, and a recogniser that ends this often in this window is
 * not recovering on its own. Normal use stays far below it: `no-speech` ends a session
 * every few seconds at worst.
 */
const RESTART_LIMIT = 8;
const RESTART_WINDOW_MS = 10_000;

let rec: SpeechRecognitionLike | null = null;
let wanted = false;
let restarts = 0;
let windowFrom = 0;
let onFail: ((reason: SRFail) => void) | null = null;

/**
 * A fatal error arrives long after startSR() has returned, and both the plain and the hybrid
 * path listen through this module, so the handler is registered once here instead of being
 * threaded through every caller.
 */
export function setSRFail(h: ((reason: SRFail) => void) | null): void {
  onFail = h;
}

/** Tear down for good: no restart, and the caller is told so it can leave listening state. */
function fail(reason: SRFail): void {
  wanted = false;
  const r = rec;
  rec = null;
  if (r) {
    r.onend = null;
    r.onerror = null;
    try {
      r.stop();
    } catch {
      /* never started */
    }
  }
  onFail?.(reason);
}

/**
 * `onPartial` gets the phrase while it is still being spoken: the face listens and nods along,
 * and a person talking over the bot is noticed before the phrase ends. Only finals reach
 * `onHeard`, so nothing is sent twice.
 */
export function startSR(onHeard: (h: Heard) => void, onPartial?: (text: string) => void): boolean {
  if (rec) return true;
  if (!SR || !allowed('mic')) return false;

  const r = new SR();
  // the language the user chose, not the one the browser was installed in: picking Russian
  // in settings on an English system used to leave the microphone listening for English
  r.lang = speechLang();
  r.continuous = true;
  r.interimResults = Boolean(onPartial);
  r.onresult = (e) => {
    const from = typeof e.resultIndex === 'number' ? e.resultIndex : e.results.length - 1;
    for (let i = from; i < e.results.length; i++) {
      const res = e.results[i];
      const alt = res[0];
      const text = alt.transcript.trim();
      if (!text) continue;
      // engines without interim support never set isFinal; with interim off everything is final
      if (res.isFinal === false && onPartial) onPartial(text);
      else onHeard({ text, confidence: typeof alt.confidence === 'number' ? alt.confidence : 0 });
    }
  };
  r.onerror = (e) => {
    if (!wanted) return; // `aborted` is what our own stopSR() causes
    // `no-speech` and `network` pass through to onend and restart as they always did
    if (!FATAL.has(e.error)) return;
    const denied = e.error === 'not-allowed' || e.error === 'service-not-allowed';
    fail(denied ? 'denied' : 'unavailable');
  };
  // continuous recognition still stops on its own; restart unless we asked it to end
  r.onend = () => {
    if (!wanted) return;
    const now = Date.now();
    if (now - windowFrom > RESTART_WINDOW_MS) {
      windowFrom = now;
      restarts = 0;
    }
    if (++restarts > RESTART_LIMIT) {
      fail('unavailable');
      return;
    }
    try {
      r.start();
    } catch {
      /* already restarting */
    }
  };

  restarts = 0;
  windowFrom = Date.now();
  // set before start() so a fatal error cannot land while we still look stopped and be ignored
  wanted = true;
  try {
    r.start();
  } catch {
    wanted = false;
    return false;
  }
  rec = r;
  return true;
}

export function stopSR(): void {
  wanted = false;
  if (!rec) return;
  rec.onend = null;
  rec.onerror = null;
  try {
    rec.stop();
  } catch {
    /* never started */
  }
  rec = null;
}
