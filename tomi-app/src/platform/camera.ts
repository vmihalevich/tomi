import { allowed, openMedia, release, onRevoke } from './senses';

/**
 * One still frame per user turn, for a model that can see.
 *
 * The camera opens only behind the `cam` switch and only when a message is about to go out —
 * never in the background. It stays warm for a minute so a conversation doesn't blink the
 * camera light on every turn, then closes; a hidden page or a revoked switch closes it at once.
 * The frame goes up with the request and is not kept anywhere.
 */
const WARM_MS = 60_000;
// a cold camera rarely has a lit frame sooner; past this the turn goes without a picture
const COLD_WAIT_MS = 800;
const MAX_SIDE = 512;
const QUALITY = 0.7;
// the server's MAX_IMAGE_B64
const MAX_B64 = 200_000;

let stream: MediaStream | null = null;
let video: HTMLVideoElement | null = null;
let opening: Promise<void> | null = null;
let closeTimer = 0;
// a refused prompt is not asked again every message; a new page load may ask again
let refused = false;

// ---- presence, while the camera is warm anyway ----

/** the Shape Detection API: Chromium on Android, macOS and ChromeOS; elsewhere presence stays unknown */
interface FaceDetectorLike {
  detect(src: CanvasImageSource): Promise<{ boundingBox: DOMRectReadOnly }[]>;
}
type FaceDetectorCtor = new (o?: { fastMode?: boolean; maxDetectedFaces?: number }) => FaceDetectorLike;
const FD = (window as unknown as { FaceDetector?: FaceDetectorCtor }).FaceDetector;
const PRESENCE_EVERY_MS = 1500;
/** a face this wide a share of the frame is leaning in */
const NEAR_SHARE = 0.35;

export type Presence = 'unknown' | 'none' | 'present' | 'near';
let presence: Presence = 'unknown';
let presenceTimer = 0;
let detector: FaceDetectorLike | null = null;

/** Who is in front of the camera; 'unknown' unless it is already open for a turn and can detect faces. */
export const cameraPresence = (): Presence => presence;

function watchPresence(): void {
  if (!FD || presenceTimer) return;
  presenceTimer = window.setInterval(() => {
    const v = video;
    if (!ready(v) || !allowed('cam')) return;
    try {
      detector ??= new FD({ fastMode: true, maxDetectedFaces: 1 });
    } catch {
      return;
    }
    detector.detect(v).then(
      (faces) => {
        if (video !== v) return;
        const w = faces[0]?.boundingBox.width ?? 0;
        presence = !faces.length ? 'none' : w / v.videoWidth >= NEAR_SHARE ? 'near' : 'present';
      },
      () => {
        presence = 'unknown';
      },
    );
  }, PRESENCE_EVERY_MS);
}

function close(): void {
  clearInterval(presenceTimer);
  presenceTimer = 0;
  presence = 'unknown';
  clearTimeout(closeTimer);
  release(stream);
  stream = null;
  if (video) video.srcObject = null;
  video = null;
  opening = null;
}

onRevoke('cam', close);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) close();
});

async function open(): Promise<void> {
  const st = await openMedia('cam', {
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = st;
  await v.play();
  stream = st;
  video = v;
  watchPresence();
}

const ready = (v: HTMLVideoElement | null): v is HTMLVideoElement =>
  !!v && v.readyState >= 2 && v.videoWidth > 0;

/** base64 JPEG without the data-URL prefix, or null: switched off, refused, not ready in time. */
export async function grabFrame(): Promise<string | null> {
  if (!allowed('cam') || refused || document.hidden) return null;
  if (!stream && !opening) {
    opening = open().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'NotAllowedError') refused = true;
      close();
    });
  }
  const start = performance.now();
  while (!ready(video) && performance.now() - start < COLD_WAIT_MS) {
    await new Promise((r) => setTimeout(r, 50));
  }
  clearTimeout(closeTimer);
  closeTimer = window.setTimeout(close, WARM_MS);
  // the switch may have gone off while waiting
  if (!ready(video) || !allowed('cam')) return null;

  const k = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(video.videoWidth * k);
  c.height = Math.round(video.videoHeight * k);
  c.getContext('2d')?.drawImage(video, 0, 0, c.width, c.height);
  const b64 = c.toDataURL('image/jpeg', QUALITY).split(',')[1] ?? '';
  return b64.startsWith('/9j/') && b64.length <= MAX_B64 ? b64 : null;
}
