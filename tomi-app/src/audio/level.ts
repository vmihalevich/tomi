/**
 * The microphone's loudness, for the local affect model. Published by `capture.ts` only while
 * a capture is already running (voice mode or server recognition), so reading it never opens
 * the microphone; stale readings count as silence.
 */
const STALE_MS = 400;
/** an RMS this high reads as full loudness: a shout or a slammed door close to the mic */
const FULL_RMS = 0.25;

let rms = 0;
let at = 0;

export function noteLevel(value: number): void {
  rms = value;
  at = performance.now();
}

/** 0..1, 0 when no capture is running */
export function micLevel(now = performance.now()): number {
  if (now - at > STALE_MS) return 0;
  return Math.min(1, rms / FULL_RMS);
}
