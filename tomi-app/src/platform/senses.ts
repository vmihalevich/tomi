import { S, save } from '@/settings/store';

/**
 * The one door to the microphone and the camera.
 *
 * Both switches are off until the user says yes (onboarding asks, settings can change it).
 * Every getUserMedia and every recogniser start goes through here, so a switch that is off
 * holds in every code path rather than only hiding a button; turning one off stops whatever
 * is already open at once.
 */
export type Sense = 'mic' | 'cam';

export class SenseBlocked extends Error {
  constructor(readonly sense: Sense) {
    super(`${sense} is switched off`);
  }
}

const streams: Record<Sense, Set<MediaStream>> = { mic: new Set(), cam: new Set() };
const revokers: Record<Sense, (() => void)[]> = { mic: [], cam: [] };
const watchers: ((sense: Sense, on: boolean) => void)[] = [];

export const allowed = (sense: Sense): boolean => (sense === 'mic' ? S.allowMic : S.allowCam);

/** Called when the sense is switched off: stop recognisers, drop timers, forget frames. */
export function onRevoke(sense: Sense, fn: () => void): void {
  revokers[sense].push(fn);
}

/** UI that mirrors a switch (settings rows, the mic key). */
export function onSenseChange(fn: (sense: Sense, on: boolean) => void): void {
  watchers.push(fn);
}

export function setAllowed(sense: Sense, on: boolean): void {
  if (allowed(sense) === on) return;
  if (sense === 'mic') S.allowMic = on;
  else S.allowCam = on;
  save();
  if (!on) {
    for (const st of streams[sense]) stopStream(st);
    streams[sense].clear();
    for (const fn of revokers[sense]) {
      try {
        fn();
      } catch {
        /* one consumer failing to stop must not keep the others running */
      }
    }
  }
  for (const w of watchers) w(sense, on);
}

function stopStream(st: MediaStream): void {
  for (const tr of st.getTracks()) tr.stop();
}

/**
 * getUserMedia behind the switch. A stream granted after the switch went off (the prompt was
 * still open) is closed and refused. Callers still stop their own streams; `release` keeps the
 * registry from holding dead ones.
 */
export async function openMedia(sense: Sense, constraints: MediaStreamConstraints): Promise<MediaStream> {
  if (!allowed(sense)) throw new SenseBlocked(sense);
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('no media devices');
  const st = await navigator.mediaDevices.getUserMedia(constraints);
  if (!allowed(sense)) {
    stopStream(st);
    throw new SenseBlocked(sense);
  }
  streams[sense].add(st);
  return st;
}

export function release(st: MediaStream | null | undefined): void {
  if (!st) return;
  stopStream(st);
  streams.mic.delete(st);
  streams.cam.delete(st);
}
