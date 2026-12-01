import { estimateSpeechMs } from '@/face/speech-shape';

/**
 * Tomi hearing itself.
 *
 * The system synthesiser plays outside the page's audio graph, so no echo canceller removes it
 * from the microphone, and Web Speech has no AEC hook at all: in voice mode on a laptop or a
 * phone on speaker the recogniser transcribed the reply and sent it back as the next message.
 * A transcript is dropped as an echo when it arrives while Tomi is speaking (or just after) and
 * most of its words are words Tomi just said. Someone talking over the bot about anything else
 * still gets through and still barges in.
 */

/** heard words that must come from what Tomi said for the transcript to count as an echo */
const ECHO_SHARE = 0.6;
/** the recogniser finalises a phrase up to this long after the voice has stopped */
const TAIL_MS = 2500;
/** what Tomi said is matched against this many recent lines */
const KEEP = 6;
/**
 * A finished phrase this short is always the person: "да", "ага", "нет, не надо" answer
 * Tomi's question with Tomi's own words, and dropping them loses the reply that matters most.
 */
const SHORT_WORDS = 3;

const lines: string[] = [];
let until = 0;

const words = (s: string): string[] =>
  s.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);

/** A line is about to be voiced. Lines queue one after another, so the window extends. */
export function noteSpoken(text: string): void {
  const now = performance.now();
  until = Math.max(until, now) + estimateSpeechMs(text) + TAIL_MS;
  lines.push(text);
  while (lines.length > KEEP) lines.shift();
}

/** The voice was cut off (barge-in, a new message): only the tail is left to arrive. */
export function noteSilenced(): void {
  until = Math.min(until, performance.now() + TAIL_MS);
}

/**
 * `partial`: a phrase still being recognised. Short partials stay checked, since one that
 * passes barges in on Tomi's own voice; only a final short phrase is exempt.
 */
export function isEcho(heard: string, opts: { partial?: boolean } = {}): boolean {
  if (performance.now() > until || !lines.length) return false;
  if (!opts.partial && heard.trim().split(/\s+/).length <= SHORT_WORDS) return false;
  const h = words(heard);
  if (!h.length) return false;
  const said = new Set(words(lines.join(' ')));
  let hit = 0;
  for (const w of h) if (said.has(w)) hit++;
  return hit / h.length >= ECHO_SHARE;
}
