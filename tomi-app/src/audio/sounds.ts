import { S } from '@/settings/store';

/** Procedural WebAudio blips — no files, so nothing to load and nothing to cache. */
let ctx: AudioContext | null = null;
let idleSuspend: ReturnType<typeof setTimeout> | null = null;

/**
 * A running AudioContext keeps the audio render thread awake at 128-sample quanta. This one
 * exists to play a few hundred milliseconds of blips a day, and nothing ever suspended it —
 * so the first sound of the morning cost battery until the tab closed. Suspending after a few
 * seconds of quiet is free: `resume()` here brings it straight back, and the tones are all
 * scheduled from `currentTime` after that call.
 */
function ac(): AudioContext {
  ctx ??= new AudioContext();
  void ctx.resume();
  if (idleSuspend) clearTimeout(idleSuspend);
  idleSuspend = setTimeout(() => {
    idleSuspend = null;
    void ctx?.suspend();
  }, 3000);
  return ctx;
}

function tone(f: number, t0: number, dur: number, type: OscillatorType = 'square', vol = 0.12, slide?: number): void {
  const c = ac();
  const o = c.createOscillator();
  const g = c.createGain();
  const st = c.currentTime + t0;
  o.type = type;
  o.frequency.setValueAtTime(f, st);
  if (slide) o.frequency.linearRampToValueAtTime(slide, st + dur);
  g.gain.setValueAtTime(vol, st);
  g.gain.exponentialRampToValueAtTime(0.001, st + dur);
  o.connect(g).connect(c.destination);
  o.start(st);
  o.stop(st + dur + 0.02);
}

function noiseBurst(t0: number, dur: number, vol = 0.15): void {
  const c = ac();
  const n = (c.sampleRate * dur) | 0;
  const b = c.createBuffer(1, n, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource();
  const g = c.createGain();
  const st = c.currentTime + t0;
  s.buffer = b;
  g.gain.setValueAtTime(vol, st);
  g.gain.exponentialRampToValueAtTime(0.001, st + dur);
  s.connect(g).connect(c.destination);
  s.start(st);
}

export const SOUNDS = {
  laugh: () => [0, 1, 2, 3].forEach((i) => tone(520 + i * 70, i * 0.09, 0.07, 'square', 0.11)),
  hurt: () => tone(320, 0, 0.28, 'sawtooth', 0.14, 110),
  shot: () => {
    noiseBurst(0, 0.1, 0.22);
    tone(190, 0, 0.09, 'square', 0.18, 50);
  },
  applause: () => {
    for (let i = 0; i < 16; i++) noiseBurst(i * 0.045 + Math.random() * 0.02, 0.03, 0.07);
  },
  dizzy: () => {
    tone(420, 0, 0.45, 'sine', 0.11, 240);
    tone(240, 0.45, 0.45, 'sine', 0.11, 420);
  },
  glitch: () => {
    for (let i = 0; i < 7; i++) tone(180 + Math.random() * 950, i * 0.045, 0.04, 'square', 0.09);
  },
  think: () => [440, 560, 380, 620, 500, 340].forEach((f, i) => tone(f, i * 0.11, 0.08, 'sine', 0.09)),
  yay: () => {
    tone(500, 0, 0.1, 'square', 0.1);
    tone(700, 0.1, 0.1, 'square', 0.1);
    tone(940, 0.2, 0.22, 'square', 0.1);
  },
} as const;

type SoundName = keyof typeof SOUNDS;
export const SOUND_NAMES = Object.keys(SOUNDS) as SoundName[];

export function playSnd(n: string): void {
  if (!S.soundsOn) return;
  const f = SOUNDS[n as SoundName];
  if (!f) return;
  try {
    f();
  } catch {
    /* audio blocked until the first gesture — not worth surfacing */
  }
}
