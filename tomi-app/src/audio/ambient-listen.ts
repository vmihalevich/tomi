import { allowed, openMedia, release, onRevoke } from '@/platform/senses';
import { t } from '@/i18n';
import { classifyRoom, to16k, type RoomSound } from './ambient-classify';

/**
 * Ten seconds of the room, heard and dropped.
 *
 * Never asks: `micGranted()` reads the permission state, and the caller only listens when it
 * is already `granted`, so no prompt can ever come from here. The samples live in memory for
 * the length of one classification and go nowhere; the track is stopped the moment the ten
 * seconds are in, or as soon as `abort()` is called.
 *
 * Not `audio/capture.ts`: that rig runs with echo cancellation, noise suppression and gain
 * control on, which is right for a voice and wrong for a room — music comes out of noise
 * suppression as a smear, and automatic gain makes a whisper and a shout the same level.
 */

/** 'unknown' where the browser cannot say (Firefox): treated as no */
export async function micGranted(): Promise<boolean> {
  if (!allowed('mic')) return false;
  try {
    const st = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    return st?.state === 'granted';
  } catch {
    return false;
  }
}

let busy: { stop: () => void } | null = null;
let dot: HTMLDivElement | null = null;

export const ambientListening = (): boolean => busy !== null;

/** a small dot in the corner while the microphone is open; never hidden behind a setting */
function indicator(on: boolean): void {
  if (on && !dot) {
    dot = document.createElement('div');
    dot.setAttribute('role', 'status');
    dot.setAttribute('aria-label', t('livSound'));
    dot.title = t('livSound');
    Object.assign(dot.style, {
      position: 'fixed',
      top: 'calc(10px + env(safe-area-inset-top, 0px))',
      right: 'calc(10px + env(safe-area-inset-right, 0px))',
      width: '7px',
      height: '7px',
      borderRadius: '50%',
      background: 'var(--acc)',
      opacity: '0.7',
      zIndex: '30',
      pointerEvents: 'none',
      animation: 'pulse 1.4s ease-in-out infinite',
    });
    document.body.appendChild(dot);
  } else if (!on && dot) {
    dot.remove();
    dot = null;
  }
}

/** Stop a listen in progress; its result is discarded. */
onRevoke('mic', () => abortAmbient());

export function abortAmbient(): void {
  busy?.stop();
}

/**
 * Listen for `ms`, classify, release. Resolves null when the microphone could not be opened
 * or the listen was aborted.
 */
export async function listenRoom(ms: number): Promise<RoomSound | null> {
  if (busy || !allowed('mic')) return null;
  let stream: MediaStream;
  try {
    stream = await openMedia('mic', {
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
  } catch {
    return null;
  }

  let ctx: AudioContext;
  try {
    ctx = new AudioContext();
  } catch {
    release(stream);
    return null;
  }
  indicator(true);

  const chunks: Float32Array[] = [];
  let got = 0;
  const want = Math.ceil((ms / 1000) * ctx.sampleRate);
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  // Chrome runs a ScriptProcessor only when it reaches the destination; zero gain keeps it silent
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(proc);
  proc.connect(mute);
  mute.connect(ctx.destination);

  const heard = await new Promise<boolean>((resolve) => {
    let done = false;
    let guard: ReturnType<typeof setTimeout> | undefined;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      resolve(ok);
    };
    busy = { stop: () => finish(false) };
    proc.onaudioprocess = (e): void => {
      const x = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(x));
      got += x.length;
      if (got >= want) finish(true);
    };
    // a suspended context never calls back; do not hold the microphone waiting for it
    guard = setTimeout(() => finish(got >= want * 0.8), ms + 3000);
  });

  proc.onaudioprocess = null;
  release(stream);
  const rate = ctx.sampleRate;
  void ctx.close().catch(() => {});
  busy = null;
  indicator(false);
  if (!heard) return null;

  const all = new Float32Array(got);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return classifyRoom(to16k(all, rate));
}
