/**
 * What the interaction probe checks, as data.
 *
 * Split out of overlay-probe.ts for the same reason overlay-combos.ts is split out of
 * overlays.ts: the specifications are pure and the runner is not. There are two runners now —
 * `?ovlprobe`, which drives the real app through the real arbiter, and
 * `src/dev/probe.mjs`, which steps the same modules headlessly — and a check that only one of
 * them can see is a check that gets skipped.
 *
 * The headless runner exists because the browser one cannot be relied on to produce a number
 * at all: the springs advance in the app's `requestAnimationFrame` loop, Chrome suspends rAF
 * in a background tab, and a run behind another tab reports every phase as 0 and every gate as
 * its resting value — a page full of FAILs that say nothing about the code. With five agents
 * sharing one browser that is the normal case, not the exception.
 *
 * Four kinds of claim live here (the fourth, `scale`, is described below):
 *
 *   gate   a shut gate freezes the phase where it is, and it resumes from there rather than
 *          restarting. The layer's central claim, and the one that looks identical in motion
 *          whether it is true or false.
 *   pair   one element's bias changes because another element is on.
 *   ratio  one element's *clock rate* changes because another element is on. `PairProbe`
 *          cannot see these.
 */
interface PairProbe {
  kind: 'pair';
  label: string;
  /** the element on its own */
  a: readonly [string, string];
  /** the same element with its partner */
  b: readonly [string, string];
  /** which bias field the interaction moves */
  field: 'lidT' | 'browY' | 'blush' | 'eyeHide';
  /** what must be true of the two readings */
  want: (a: number, b: number) => boolean;
  says: string;
}

interface GateProbe {
  kind: 'gate';
  label: string;
  ids: string;
  /** the element whose clock is watched */
  watch: string;
  /** a face that opens its gate, and one that shuts it */
  open: string;
  shut: string;
  says: string;
}

/**
 * One element's *clock rate* compared between two compositions.
 *
 * The third kind. The lightning striking more often in the rain and the thermometer climbing
 * under a blanket change no number in `FaceBias`, so `PairProbe` cannot see them.
 *
 * The face is held constant and only the partner changes, so the ratio is the interaction and
 * nothing else.
 */
interface RatioProbe {
  kind: 'ratio';
  label: string;
  /** the element whose gate is read */
  watch: string;
  /** the composition without the partner, and with it */
  a: string;
  b: string;
  /** one face for both readings */
  on: string;
  /** what must be true of gate(a) and gate(b) */
  want: (a: number, b: number) => boolean;
  says: string;
}

/**
 * One element's clock rate compared between two *faces*.
 *
 * The fourth kind, and it exists because not every gate is a freeze. `gateEffort` is
 * `0.35 + closed × 1.5` and the blanket's is `0.25 + (1 − closed) × 0.9`: both scale, neither
 * ever reaches zero, and a face cannot stop either of them. Filed as `GateProbe`s they failed
 * — correctly, and uselessly, because "the phase did not freeze" is not a claim anybody made
 * about them. What is claimed is that the rate *moves with the face*, which is this.
 *
 * The distinction is worth keeping visible in the file: an element whose gate can reach 0 can
 * be paused by an emotion and resumed by another, and an element whose gate has a floor can
 * only be hurried. Those are different behaviours and only one of them is the layer's headline
 * trick.
 */
interface ScaleProbe {
  kind: 'scale';
  label: string;
  ids: string;
  /** the element whose gate is read */
  watch: string;
  /** two faces, measured the same way */
  a: string;
  b: string;
  want: (a: number, b: number) => boolean;
  says: string;
}

type Probe = PairProbe | GateProbe | RatioProbe | ScaleProbe;

export const PROBES: readonly Probe[] = [
  {
    kind: 'gate',
    label: 'thoughts churn only while the gaze is up',
    ids: 'thoughts', watch: 'thoughts', open: 'THINKING', shut: 'WRITING',
    says: 'the working dots only churn while the eyes are off the work',
  },
  {
    kind: 'gate',
    label: 'idea lights only on a look up',
    ids: 'idea', watch: 'idea', open: 'INSPIRED', shut: 'WRITING',
    says: 'the bulb dims and holds where it was',
  },
  {
    kind: 'gate',
    label: 'dream drifts only behind shut eyes',
    ids: 'dream', watch: 'dream', open: 'SLEEPING', shut: 'CURIOUS',
    says: 'the cloud freezes when the eyes open and resumes when they close',
  },
  {
    kind: 'gate',
    label: 'tear only rolls from a low lid',
    ids: 'tear', watch: 'tear', open: 'CRYING', shut: 'SURPRISED',
    says: 'wide-open eyes hold the drop at the rim',
  },

  // ---- scalers: a rate that moves with the face but has a floor ----
  {
    kind: 'scale',
    label: 'the blanket settles as the eyes close',
    ids: 'blanket', watch: 'blanket', a: 'CURIOUS', b: 'SLEEPING',
    want: (x, y) => y < x * 0.4,
    says: 'the fabric keeps shifting on an awake face and very nearly stops on a sleeping one',
  },
  {
    kind: 'scale',
    label: 'the headband shifts on a working head',
    ids: 'headband', watch: 'headband', a: 'TERRIFIED', b: 'CALM',
    want: (x, y) => y < x * 0.8,
    says: 'the jitter is the input, so a calm head wears it still',
  },
  {
    kind: 'scale',
    label: 'the question mark bobs only while the eyes sweep',
    ids: 'question', watch: 'question', a: 'THINKING', b: 'BORED',
    want: (x, y) => y < x * 0.5,
    says: 'the only gate in the layer on the *sideways* gaze; a stare holds the mark still',
  },
  {
    kind: 'scale',
    label: 'music in the room never actually stops',
    ids: 'notes', watch: 'notes', a: 'SINGING', b: 'NEUTRAL',
    want: (x, y) => y < x && y > 0.4,
    says: 'the floor is the point — `notes` thins on a shut mouth, `song` goes silent',
  },

  // ---- gate ratios: the interactions the bias cannot see ----
  {
    kind: 'ratio',
    label: 'lightning strikes more often in the rain',
    watch: 'lightning', a: 'lightning', b: 'lightning+rain', on: 'SCARED',
    want: (x, y) => y > x * 1.8,
    says: 'a storm is the one place a strike is expected',
  },
  {
    kind: 'ratio',
    label: 'a bang in the dark comes round twice as often',
    watch: 'flash', a: 'flash', b: 'flash+gloom', on: 'CALM',
    want: (x, y) => y > x * 1.6,
    says: 'and it is brighter, which is the draw reading the same intensity',
  },
  {
    kind: 'ratio',
    label: 'the thermometer climbs faster under a blanket',
    watch: 'thermometer', a: 'thermometer', b: 'thermometer+blanket', on: 'SICK',
    want: (x, y) => y > x * 1.5,
    says: 'neither element knows what the other is for; the row says it once, where it shows',
  },
  {
    kind: 'ratio',
    label: 'and so does the heat coming off it',
    watch: 'fever', a: 'fever', b: 'fever+blanket', on: 'SICK',
    want: (x, y) => y > x * 1.2,
    says: 'a second reading of the same intensity — three elements, one picture of being ill',
  },

  {
    kind: 'pair',
    label: 'sunglasses cancel the sun',
    a: ['sun', 'NEUTRAL'], b: ['sun+sunglasses', 'NEUTRAL'],
    field: 'lidT', want: (x, y) => y < x * 0.35,
    says: 'the squint is the sun’s bias, and tinted glass takes it away',
  },
  {
    kind: 'pair',
    label: 'a visor cancels it too',
    a: ['sun', 'NEUTRAL'], b: ['sun+visor', 'NEUTRAL'],
    field: 'lidT', want: (x, y) => y < x * 0.4,
    says: 'the same cancellation through a different piece of glass',
  },
  {
    kind: 'pair',
    label: 'an umbrella lifts the rain',
    a: ['rain', 'MELANCHOLY'], b: ['rain+umbrella', 'MELANCHOLY'],
    field: 'browY', want: (x, y) => y < x * 0.45,
    says: 'being rained on stops being the point once you are under something',
  },
  {
    kind: 'pair',
    label: 'the gloom weighs on the brow and holds',
    a: ['blush', 'CALM'], b: ['gloom', 'CALM'],
    field: 'browY', want: (x, y) => y > x + 2,
    says: 'the dark closing in is a bias, so it lifts the moment the element goes',
  },
  {
    kind: 'pair',
    label: 'the thermometer flushes the face',
    a: ['blush', 'CURIOUS'], b: ['thermometer', 'CURIOUS'],
    field: 'blush', want: (x, y) => y > 0.2 && y < x,
    says: 'a temperature reddens the face less than an actual blush does, and does squint it',
  },
  {
    kind: 'pair',
    label: 'blush stacks on a blushing face',
    a: ['blush', 'NEUTRAL'], b: ['blush', 'EMBARRASSED'],
    field: 'blush', want: (x, y) => y > x,
    says: 'asking for blush over EMBARRASSED reads as more flushed, not as the same twice',
  },
];
