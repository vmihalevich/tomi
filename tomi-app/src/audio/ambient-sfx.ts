import { S } from '@/settings/store';

/**
 * The body's own little noises: a sneeze, a toot, a hum. Procedural like `audio/sounds.ts`
 * but kept out of its `SOUNDS` table on purpose, because that table is the list the model is
 * offered (`gen:catalogs`), and these belong to the local layer alone.
 */
type BodySound = 'achoo' | 'toot' | 'hum' | 'yawn';

let ctx: AudioContext | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;

function ac(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
  } catch {
    return null;
  }
  void ctx.resume();
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => void ctx?.suspend(), 4000);
  return ctx;
}

function env(c: AudioContext, at: number, peak: number, attack: number, dur: number): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(c.destination);
  return g;
}

function noise(c: AudioContext, at: number, dur: number, out: AudioNode, filter?: BiquadFilterNode): void {
  const n = Math.ceil(c.sampleRate * dur);
  const b = c.createBuffer(1, n, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource();
  s.buffer = b;
  if (filter) s.connect(filter).connect(out);
  else s.connect(out);
  s.start(at);
}

function osc(c: AudioContext, type: OscillatorType, at: number, dur: number, out: AudioNode, f0: number, f1 = f0): void {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  o.frequency.exponentialRampToValueAtTime(f1, at + dur);
  o.connect(out);
  o.start(at);
  o.stop(at + dur + 0.05);
}

const PLAY: Record<BodySound, (c: AudioContext) => void> = {
  achoo: (c) => {
    const t = c.currentTime;
    // the in-breath, then the burst through a band-pass "ch"
    osc(c, 'sine', t, 0.35, env(c, t, 0.03, 0.25, 0.4), 380, 620);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;
    bp.Q.value = 0.8;
    noise(c, t + 0.42, 0.32, env(c, t + 0.42, 0.22, 0.015, 0.32), bp);
    osc(c, 'triangle', t + 0.42, 0.25, env(c, t + 0.42, 0.06, 0.01, 0.25), 520, 260);
  },
  toot: (c) => {
    const t = c.currentTime;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const g = env(c, t, 0.12, 0.02, 0.5);
    lp.connect(g);
    // a wobbling low buzz, short and polite
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(95, t);
    o.frequency.linearRampToValueAtTime(70, t + 0.45);
    const lfo = c.createOscillator();
    const depth = c.createGain();
    lfo.frequency.value = 28;
    depth.gain.value = 18;
    lfo.connect(depth).connect(o.frequency);
    o.connect(lp);
    o.start(t);
    lfo.start(t);
    o.stop(t + 0.5);
    lfo.stop(t + 0.5);
  },
  hum: (c) => {
    const t = c.currentTime;
    const tune = [392, 440, 392, 330, 349, 392];
    tune.forEach((f, i) => osc(c, 'sine', t + i * 0.32, 0.3, env(c, t + i * 0.32, 0.035, 0.05, 0.3), f));
  },
  yawn: (c) => {
    const t = c.currentTime;
    osc(c, 'sine', t, 1.1, env(c, t, 0.03, 0.4, 1.1), 330, 180);
  },
};

export function playBody(n: BodySound): void {
  if (!S.soundsOn) return;
  const c = ac();
  if (!c) return;
  try {
    PLAY[n](c);
  } catch {
    /* a sound is never worth an error */
  }
}
