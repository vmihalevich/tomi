/**
 * What a ten-second listen heard, decided on the device from a handful of signal features.
 *
 * Pure: 16 kHz mono samples in, a label and the numbers behind it out. No model, nothing
 * sent. Heuristics, not a trained classifier: the thresholds were set against the synthetic
 * signals in `scripts/check-life.mjs`, and a real room will disagree with them now and then.
 * A wrong guess costs one odd face, which is why every class is only ever answered by a face.
 */

export type RoomSound = 'silence' | 'speech' | 'laughter' | 'music' | 'loud' | 'noise';

export const RATE = 16_000;
const WIN = 512;
const HOP = 256;
/** envelope frames per second */
const FPS = RATE / HOP;
/** about -50 dBFS with gain control off: a quiet room sits well below it */
const ACTIVE = 0.003;

interface RoomFeatures {
  /** 95th-percentile frame RMS, linear full scale */
  level: number;
  floor: number;
  /** frames above a quiet room's level */
  activeRatio: number;
  /** of the active frames, how many carry a pitch */
  tonalRatio: number;
  /** of the active frames, how many carry any periodicity at all — breathy voices included */
  voicedRatio: number;
  /** median length of an unbroken pitched stretch, ms */
  tonalRunMs: number;
  /** dips of 120 ms or more between bursts of sound, per second of sound */
  pauseRate: number;
  /** how regular the onsets are at a musical tempo (0.3–1 s), 0..1 */
  beat: number;
  /** the strongest 3.5–7 Hz regularity of the envelope inside any busy 1.5 s stretch, 0..1 */
  burst: number;
  /** median pitch of the voiced frames, Hz (0 when there are none) */
  pitch: number;
  /** spectral flatness of the active frames: 0 pure tone … 1 white noise */
  flatness: number;
  /** frames loud enough to be a shout or a slam */
  loudFrames: number;
}

// ---- small numeric helpers ----

function quantile(xs: ArrayLike<number>, q: number): number {
  const a = Array.from(xs).sort((x, y) => x - y);
  if (!a.length) return 0;
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))))];
}

/** in-place radix-2 FFT */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** normalised autocorrelation of a mean-removed series, best peak in [lo, hi] lags */
function periodicity(x: ArrayLike<number>, lo: number, hi: number): number {
  const n = x.length;
  if (n < hi * 2) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  const d = new Float64Array(n);
  let e0 = 0;
  for (let i = 0; i < n; i++) {
    d[i] = x[i] - mean;
    e0 += d[i] * d[i];
  }
  if (e0 <= 1e-12) return 0;
  let best = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += d[i] * d[i + lag];
    // unbiased, so a long lag is not penalised for having fewer pairs
    const r = (s / (n - lag)) / (e0 / n);
    if (r > best) best = r;
  }
  return Math.min(1, best);
}

/** pitch and its strength by normalised autocorrelation, 70–500 Hz */
function pitchOf(fr: Float64Array): [hz: number, strength: number] {
  const lo = Math.floor(RATE / 500);
  const hi = Math.floor(RATE / 70);
  let e0 = 0;
  for (let i = 0; i < fr.length; i++) e0 += fr[i] * fr[i];
  if (e0 <= 1e-9) return [0, 0];
  let best = 0;
  let bestLag = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0;
    let e1 = 0;
    for (let i = 0; i + lag < fr.length; i++) {
      s += fr[i] * fr[i + lag];
      e1 += fr[i + lag] * fr[i + lag];
    }
    const r = s / Math.sqrt(e0 * e1 + 1e-12);
    if (r > best) {
      best = r;
      bestLag = lag;
    }
  }
  // a peak pinned to the shortest lag is low-pass noise sloping away, not a pitch
  if (bestLag <= lo) return [0, 0];
  return [RATE / bestLag, best];
}

// ---- features ----

export function roomFeatures(samples: Float32Array): RoomFeatures {
  const frames = Math.max(0, Math.floor((samples.length - WIN) / HOP) + 1);
  const rms = new Float64Array(frames);
  const flat = new Float64Array(frames);
  const flux = new Float64Array(frames);
  const hz = new Float64Array(frames);
  const tonal = new Uint8Array(frames);
  const voiced = new Uint8Array(frames);
  const hann = new Float64Array(WIN);
  for (let i = 0; i < WIN; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1));

  const re = new Float64Array(WIN);
  const im = new Float64Array(WIN);
  const fr = new Float64Array(WIN);
  let prevMag = new Float64Array(WIN / 2);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    let s = 0;
    for (let i = 0; i < WIN; i++) {
      const v = samples[o + i];
      fr[i] = v;
      s += v * v;
      re[i] = v * hann[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(s / WIN);
    fft(re, im);
    const mag = new Float64Array(WIN / 2);
    let logSum = 0;
    let linSum = 0;
    let fl = 0;
    // 60 Hz to 6 kHz: below is mains hum and handling, above is mostly hiss
    const a = 2;
    const b = 192;
    for (let k = a; k < b; k++) {
      const m = Math.hypot(re[k], im[k]) + 1e-9;
      mag[k] = m;
      logSum += Math.log(m);
      linSum += m;
      // linear, so an onset is weighted by its energy and not by how noisy an empty bin is
      const up = m - prevMag[k];
      if (up > 0) fl += up;
    }
    flat[f] = Math.exp(logSum / (b - a)) / (linSum / (b - a));
    flux[f] = fl;
    prevMag = mag;
    const [p, st] = rms[f] > ACTIVE ? pitchOf(fr) : [0, 0];
    hz[f] = p;
    voiced[f] = st > 0.45 ? 1 : 0;
    tonal[f] = st > 0.6 && flat[f] < 0.35 ? 1 : 0;
  }

  const floor = quantile(rms, 0.1);
  const level = quantile(rms, 0.95);
  // a dip is quiet against this listen's own loud parts, so a pause under a fan still counts
  const dip = Math.max(ACTIVE, quantile(rms, 0.9) * 0.2);
  const active = new Uint8Array(frames);
  let nActive = 0;
  let nTonal = 0;
  let nVoiced = 0;
  let loudFrames = 0;
  const flats: number[] = [];
  const pitches: number[] = [];
  for (let f = 0; f < frames; f++) {
    if (rms[f] > ACTIVE) {
      active[f] = 1;
      nActive++;
      flats.push(flat[f]);
      nTonal += tonal[f];
      if (voiced[f]) {
        nVoiced++;
        pitches.push(hz[f]);
      }
    }
    if (rms[f] >= 0.2) loudFrames++;
  }

  // unbroken pitched stretches, and the dips between bursts of sound
  const runs: number[] = [];
  let run = 0;
  let gaps = 0;
  let gap = 0;
  let seenSound = false;
  const minGap = Math.round(0.12 * FPS);
  for (let f = 0; f <= frames; f++) {
    const t = f < frames && active[f] && tonal[f];
    if (t) run++;
    else if (run) {
      runs.push((run * 1000) / FPS);
      run = 0;
    }
    if (f < frames && rms[f] > dip) {
      if (seenSound && gap >= minGap) gaps++;
      gap = 0;
      seenSound = true;
    } else gap++;
  }

  // onsets at a tempo: 0.3–1 s between beats
  const beat = periodicity(flux, Math.round(0.3 * FPS), Math.round(1.0 * FPS));

  // ha-ha-ha: inside any 1.5 s stretch that is mostly sound, a strongly regular 3.5–7 Hz pulse
  const span = Math.round(1.5 * FPS);
  let burst = 0;
  for (let s = 0; s + span <= frames; s += Math.round(span / 3)) {
    let busy = 0;
    for (let f = s; f < s + span; f++) busy += active[f];
    if (busy < span * 0.4) continue;
    const env = Array.from(rms.subarray(s, s + span), (v) => Math.log(v + 1e-4));
    burst = Math.max(burst, periodicity(env, Math.round(FPS / 7), Math.round(FPS / 3.5)));
  }

  return {
    level,
    floor,
    activeRatio: frames ? nActive / frames : 0,
    tonalRatio: nActive ? nTonal / nActive : 0,
    voicedRatio: nActive ? nVoiced / nActive : 0,
    tonalRunMs: quantile(runs, 0.5),
    pauseRate: nActive ? gaps / ((nActive * HOP) / RATE) : 0,
    beat,
    burst,
    pitch: quantile(pitches, 0.5),
    flatness: quantile(flats, 0.5),
    loudFrames,
  };
}

/**
 * The decision, in order of how sure a feature makes it: nothing heard, something very
 * loud, a steady musical bed, a regular burst of voiced pulses, the stop-start of talk.
 * Everything else is noise and gets no reaction.
 */
function classifyFeatures(x: RoomFeatures): RoomSound {
  if (x.level < 0.004 || x.activeRatio < 0.04) return 'silence';
  // about 100 ms at shouting level, close to the device
  if (x.loudFrames >= 6) return 'loud';
  if (x.activeRatio > 0.75 && x.pauseRate < 0.5 && (x.beat > 0.35 || (x.tonalRatio > 0.55 && x.tonalRunMs > 350))) {
    return 'music';
  }
  if (x.burst > 0.7 && x.voicedRatio > 0.3 && x.pitch > 170) return 'laughter';
  if (x.voicedRatio > 0.4 && x.pauseRate > 0.3 && x.tonalRunMs < 600) return 'speech';
  return 'noise';
}

export const classifyRoom = (samples: Float32Array): RoomSound => classifyFeatures(roomFeatures(samples));

/**
 * Down to 16 kHz by averaging blocks then linear interpolation. Good enough for features
 * that live below 6 kHz; not a resampler for anything anyone listens to.
 */
export function to16k(input: Float32Array, rate: number): Float32Array {
  if (rate === RATE) return input;
  const ratio = rate / RATE;
  const box = Math.max(1, Math.floor(ratio));
  const n = Math.floor(input.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const at = i * ratio;
    const j = Math.floor(at);
    let s = 0;
    let c = 0;
    for (let k = 0; k < box && j + k < input.length; k++, c++) s += input[j + k];
    out[i] = c ? s / c : 0;
  }
  return out;
}
