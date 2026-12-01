/**
 * The render loop's two oscillator tables, as data; `core/loop.ts` looks them up by emotion name.
 *
 * Numbers, string tags, plain objects. `as const`, so a typo in
 * a key is a type error where it is used rather than an `undefined` in a draw path. Anything
 * named `*Ms` is milliseconds; `divisorMs` is the divisor of `now` inside the wave, not a
 * period (period = 2π · divisorMs).
 */

/**
 * Mouth-opening oscillators for the three emotions that chew, cough or sing.
 *
 * The target is the `mOpen` **spring**, not the drawn value — these are slow enough for a
 * spring to follow. The speaking mouth is deliberately not here: it is a draw-time bias over
 * nine params in `face/speech.ts` (see `face/speech-shape.ts`), because a spring settling in
 * ~120 ms cannot follow a mouth that opens and shuts in 110 ms.
 *
 *   wave 'sin':  mOpen = base + amplitude * sin(now / divisorMs)
 *   wave 'gate': mOpen = base + (sin(now / divisorMs) > threshold ? addWhenAbove : 0)
 */
export const LIPSYNC = {
  EATING: { wave: 'sin', base: 8, amplitude: 7, divisorMs: 140 },
  SINGING: { wave: 'sin', base: 14, amplitude: 10, divisorMs: 180 },
  COUGHING: { wave: 'gate', base: 4, divisorMs: 110, threshold: 0.4, addWhenAbove: 13 },
} as const;

/**
 * Gaze-bias oscillators: the emotions that move the eyes on a clock of their own.
 *
 * These write `GB`, the *deliberate* gaze bias — not `gz`, which belongs to
 * `behaviour/gaze.ts` alone. That distinction is load-bearing: the overlay layer gates the
 * pen, the lightbulb and the question mark on `GB`, so idle wander must never appear here.
 *
 *   kind 'osc': axis = amplitude * wave(now / divisorMs)
 *   kind 'arc': p = progress through the transient;
 *               x = x.amplitude * cos(PI * p);  y = y.amplitude * sin(PI * p) + y.bias
 *
 * `fallbackMs` is only reached when the emotion has lost its entry in `TRANSIENT` — an arc
 * driven by progress needs a denominator, and dividing by zero throws the eyes off screen.
 */
export const GAZE_OSC = {
  PARTY: {
    kind: 'osc',
    y: { wave: 'sin', divisorMs: 210, amplitude: 6 },
    x: { wave: 'cos', divisorMs: 420, amplitude: 5 },
  },
  VIBING: { kind: 'osc', x: { wave: 'sin', divisorMs: 850, amplitude: 6 } },
  CODING: { kind: 'osc', x: { wave: 'sin', divisorMs: 260, amplitude: 8 } },
  WHISTLING: { kind: 'osc', x: { wave: 'sin', divisorMs: 900, amplitude: 6 } },
  EYEROLL: {
    kind: 'arc',
    fallbackMs: 1700,
    x: { amplitude: -8 },
    y: { amplitude: -10, bias: -2 },
  },
} as const;

/** One entry of `LIPSYNC`, so a lookup by a run-time emotion name keeps its discriminant. */
export type LipsyncMode = (typeof LIPSYNC)[keyof typeof LIPSYNC];

/** One entry of `GAZE_OSC`, likewise discriminated on `kind`. */
export type GazeOsc = (typeof GAZE_OSC)[keyof typeof GAZE_OSC];
