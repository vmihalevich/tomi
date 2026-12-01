import { openMedia, release } from '@/platform/senses';
import { noteLevel } from './level';

/**
 * Microphone capture with voice activity detection, producing WAV segments.
 *
 * Why not MediaRecorder: its output is a container that is only valid from the first chunk,
 * so cutting speech out of a running stream means either losing the first syllable (start
 * on detection) or paying to transcribe minutes of leading silence (start early). Raw PCM
 * through the audio graph keeps a pre-roll ring buffer instead, so a segment begins a beat
 * *before* the voice was detected and ends when it stops — and the duration billed is
 * exactly the duration sent.
 *
 * Why not Silero/onnxruntime: the model plus runtime is megabytes of download for a PWA
 * whose whole app is a fraction of that, to solve a problem an adaptive energy gate handles
 * acceptably in a quiet-to-moderate room. If the energy gate proves too crude in practice,
 * this file is the seam where a real VAD would slot in — the state machine stays the same.
 *
 * ScriptProcessorNode is deprecated in favour of AudioWorklet, but it works in every target
 * browser without a separate worker module, and at 4096-sample buffers the latency it adds
 * (~85 ms) is irrelevant next to the 800 ms of trailing silence the endpointer waits for.
 */

const TARGET_RATE = 16_000;

/** frame ≈ 85 ms at 48 kHz; all the tunables below are in frames */
const PREROLL_FRAMES = 4; // ~340 ms kept from before the voice started
const CONFIRM_FRAMES = 2; // voiced frames needed to call it speech, not a door slam
const HANG_FRAMES = 10; // ~850 ms of silence ends the segment
const MIN_VOICED_FRAMES = 4; // segments with less actual voice are discarded as noise
const MAX_SEGMENT_FRAMES = 520; // ~45 s — a hard stop so a fan cannot record forever

interface CaptureOpts {
  /** a finished utterance, encoded as 16 kHz mono WAV */
  onSegment: (wav: Blob, ms: number) => void;
  /** fires the moment speech is confirmed — this is the barge-in hook */
  onSpeechStart?: () => void;
  /** return false to ignore the microphone right now (asleep, muted) */
  gate?: () => boolean;
}

interface Rig {
  ctx: AudioContext;
  stream: MediaStream;
  proc: ScriptProcessorNode;
  mute: GainNode;
}

let rig: Rig | null = null;

export async function startCapture(opts: CaptureOpts): Promise<boolean> {
  if (rig) return true;

  let stream: MediaStream;
  try {
    stream = await openMedia('mic', {
      // echoCancellation matters most: without it the bot's own voice replies re-enter the
      // microphone and barge-in interrupts the bot with the bot
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    return false;
  }

  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  // Chrome only runs a ScriptProcessor that is connected to the destination; a zero gain
  // in between keeps the microphone from playing back through the speakers
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(proc);
  proc.connect(mute);
  mute.connect(ctx.destination);

  // ---- endpointer state ----
  const preroll: Float32Array[] = [];
  let segment: Float32Array[] = [];
  let speaking = false;
  let confirm = 0;
  let hang = 0;
  let voiced = 0;
  // the floor starts pessimistic and adapts down; a threshold learned from a quiet room
  // rejects breathing and keyboard noise without rejecting a soft voice
  let floor = 0.01;

  const reset = (): void => {
    segment = [];
    speaking = false;
    confirm = 0;
    hang = 0;
    voiced = 0;
  };

  const finish = (): void => {
    const frames = segment;
    const voicedFrames = voiced;
    reset();
    if (voicedFrames < MIN_VOICED_FRAMES) return; // a cough, not an utterance
    const wav = encodeWav(frames, ctx.sampleRate);
    if (wav) opts.onSegment(wav.blob, wav.ms);
  };

  proc.onaudioprocess = (e): void => {
    if (!rig) return;
    if (opts.gate && !opts.gate()) {
      if (speaking) reset();
      preroll.length = 0;
      return;
    }

    const input = e.inputBuffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const rms = Math.sqrt(sum / input.length);
    noteLevel(rms);

    if (rms < floor * 2) floor = floor * 0.95 + rms * 0.05;
    const isVoiced = rms > Math.max(0.012, floor * 3.5);

    if (!speaking) {
      preroll.push(new Float32Array(input));
      if (preroll.length > PREROLL_FRAMES) preroll.shift();

      confirm = isVoiced ? confirm + 1 : 0;
      if (confirm >= CONFIRM_FRAMES) {
        speaking = true;
        segment = preroll.splice(0);
        hang = 0;
        voiced = confirm;
        opts.onSpeechStart?.();
      }
      return;
    }

    segment.push(new Float32Array(input));
    if (isVoiced) {
      voiced++;
      hang = 0;
    } else if (++hang >= HANG_FRAMES) {
      finish();
      return;
    }
    if (segment.length >= MAX_SEGMENT_FRAMES) finish();
  };

  rig = { ctx, stream, proc, mute };
  return true;
}

export function stopCapture(): void {
  if (!rig) return;
  const { ctx, stream, proc, mute } = rig;
  rig = null;
  proc.onaudioprocess = null;
  proc.disconnect();
  mute.disconnect();
  release(stream);
  void ctx.close().catch(() => {
    /* already closed */
  });
}

/** Downsample to 16 kHz mono and wrap in the canonical 44-byte WAV header. */
function encodeWav(frames: Float32Array[], sourceRate: number): { blob: Blob; ms: number } | null {
  const total = frames.reduce((n, f) => n + f.length, 0);
  if (!total) return null;
  const pcm = new Float32Array(total);
  let off = 0;
  for (const f of frames) {
    pcm.set(f, off);
    off += f.length;
  }

  const ratio = sourceRate / TARGET_RATE;
  const outLen = Math.floor(pcm.length / ratio);
  if (!outLen) return null;
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    // nearest-sample decimation; speech survives it fine and the provider resamples anyway
    const v = Math.max(-1, Math.min(1, pcm[Math.floor(i * ratio)]));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }

  const buf = new ArrayBuffer(44 + out.length * 2);
  const v = new DataView(buf);
  const ws = (o: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  ws(0, 'RIFF');
  v.setUint32(4, 36 + out.length * 2, true);
  ws(8, 'WAVE');
  ws(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, TARGET_RATE, true);
  v.setUint32(28, TARGET_RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ws(36, 'data');
  v.setUint32(40, out.length * 2, true);
  new Int16Array(buf, 44).set(out);

  return { blob: new Blob([buf], { type: 'audio/wav' }), ms: Math.round((out.length / TARGET_RATE) * 1000) };
}
