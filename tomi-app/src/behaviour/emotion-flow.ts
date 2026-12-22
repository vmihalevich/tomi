import {
  CANONICAL, META, canonical, metaOf,
  type EmotionMeta, type EmotionName, type Family,
} from '../face/emotion-families';

/**
 * How one emotion flows into the next: a pure policy over the family taxonomy.
 *
 * The model names a feeling per reply; played literally, a conversation reads as crying, then
 * laughing, then furious. This decides what is actually shown: a jump that is large in family,
 * valence or intensity and not justified (a startle, an `abrupt` face, the caller saying so) is
 * bridged through a calmer member of the old family and, for unrelated families, a calm face,
 * and the target's intensity is capped so it builds over turns instead of arriving at full
 * strength. No DOM, no clock, no Math.random — the runtime half is `behaviour/mood-hold.ts`.
 */

export const FLOW = {
  /** intensity may rise this much per turn within a family, and from a bridge into the target */
  maxRise: 2,
  /** a drop deeper than this within one family gets a midway bridge */
  maxDrop: 2,
  /** leaving a family is done from this intensity or lower */
  crossAt: 2,
  /** from a genuinely calm face (not a bridge) a target may arrive this strong */
  calmEntryMax: 4,
  /** neighbouring families still need valences this close to cross without a calm bridge */
  maxValenceJump: 1,
  /** bridge steps last this long (seconds), and never more than this many per transition */
  bridgeSec: 1.1,
  maxBridges: 2,
  hub: 'calm' as Family,
  /** contextual families (an activity, a sneeze, sleep): entering or leaving them is never bridged */
  free: ['body', 'system', 'activity', 'sleep'] as readonly Family[],
  /** a face on this family starting a reply announces a sudden change: what follows may jump */
  startle: ['surprise'] as readonly Family[],
  /** listening/thinking faces are attention, not mood: history looks through them */
  transparent: { family: 'thought' as Family, maxIntensity: 2 },
  /** remembered mood fades one intensity step per `decayStepMs` after it left the screen */
  memory: { decayStepMs: 20_000, forgetMs: 90_000 },
  /** near-equal candidates (score within this) are drawn at random instead of always the first */
  tieEps: 0.06,
  /** pickMember(): weight of arousal distance against valence distance, and of intensity mismatch */
  score: { arousalW: 0.5, intensityW: 0.15 },
  shimmer: {
    /** families whose members are close enough to drift between; calm already has the drift */
    families: ['joy', 'love', 'sly', 'thought', 'surprise', 'sadness', 'fear', 'anger', 'dislike', 'shy'] as readonly Family[],
    maxDelta: 1,
    /** never drifts stronger than the held face: a step up reads as the mood escalating */
    maxUp: 0,
    /** the runtime's clock: next look-away `everyMinMs` … `+everyJitterMs`, held `holdMinMs` … `+holdJitterMs` */
    everyMinMs: 7000,
    everyJitterMs: 7000,
    holdMinMs: 2200,
    holdJitterMs: 1600,
  },
  settle: {
    /** a family with no gentle member settles into another one first */
    via: { surprise: 'thought' } as Partial<Record<Family, Family>>,
    /** each settle step lowers intensity by this much */
    drop: 2,
    /** runtime: the first step lands as the hold ends, the next ones this far apart */
    stepMs: 9000,
  },
  attend: {
    /** the mood is light enough that a listening/thinking face may replace it */
    overFamilies: ['calm', 'thought'] as readonly Family[],
    overMaxIntensity: 1,
    overMaxAbsValence: 0.35,
    listenIntensity: 1,
    thinkIntensity: 2,
    /** otherwise the mood stays and the deliberate gaze glances up and aside (px of GB) */
    glance: { x: 3, y: -2 },
  },
} as const;

/** Symmetric family adjacency; calm is the hub and borders everything. */
const NEIGHBOURS: readonly [Family, Family][] = [
  ['joy', 'love'], ['joy', 'sly'], ['joy', 'surprise'], ['joy', 'thought'], ['joy', 'shy'],
  ['love', 'shy'], ['love', 'sly'],
  ['sly', 'dislike'], ['sly', 'thought'],
  ['thought', 'surprise'], ['thought', 'dislike'], ['thought', 'sadness'],
  ['surprise', 'fear'],
  ['sadness', 'fear'], ['sadness', 'shy'], ['sadness', 'anger'], ['sadness', 'dislike'],
  ['fear', 'shy'],
  ['anger', 'dislike'],
];

const neighbours = (a: Family, b: Family): boolean =>
  a === b || a === FLOW.hub || b === FLOW.hub ||
  NEIGHBOURS.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

export interface Cue {
  name: string;
  sec: number;
}

export interface Step extends Cue {
  /** inserted by the policy rather than asked for */
  bridge?: true;
  /** the asked-for face, when the policy showed a milder member instead */
  asked?: string;
}

export interface Shown {
  name: string;
  /** when it left the screen; the face still showing has `to` = now */
  to: number;
}

interface FlowContext {
  now: number;
  /** most recent last */
  history: readonly Shown[];
  /** circumstances force the change: a startle, a shake, a debug command */
  abrupt?: boolean;
  rng: () => number;
  /** faces that play once and hand back; kept out of holds (shimmer, settle, the calm hub) */
  transient?: (name: string) => boolean;
}

export interface Plan {
  steps: Step[];
  /** the first face asked for is the one already showing: the hold is extended, not restarted */
  extended: boolean;
  bridged: boolean;
}

/** A mood in effect: a face's meta, with intensity possibly decayed. */
interface Mood {
  name: string;
  meta: EmotionMeta;
  intensity: number;
  /** the source is a calm face actually shown, not a bridge */
  rest: boolean;
}

const membersOf = (f: Family): EmotionName[] => CANONICAL.filter((n) => META[n].family === f);

interface PickOpts {
  maxI?: number;
  prefI: number;
  valence: number;
  arousal: number;
  exclude?: (name: string) => boolean;
  /** abrupt faces (a startle) are skipped unless the caller is reacting to something sudden */
  abrupt?: boolean;
}

/** The family member closest to a point on the mood plane at a preferred intensity. */
export function pickMember(family: Family, o: PickOpts, rng: () => number): EmotionName | undefined {
  const { arousalW, intensityW } = FLOW.score;
  const scored = membersOf(family)
    .filter((n) => (o.abrupt || !META[n].abrupt) && !o.exclude?.(n) && (o.maxI === undefined || META[n].intensity <= o.maxI))
    .map((n) => {
      const m = META[n];
      return {
        n,
        s: Math.abs(m.valence - o.valence) + arousalW * Math.abs(m.arousal - o.arousal) +
          intensityW * Math.abs(m.intensity - o.prefI),
      };
    });
  if (!scored.length) return undefined;
  const best = Math.min(...scored.map((x) => x.s));
  const near = scored.filter((x) => x.s <= best + FLOW.tieEps);
  return near[Math.min(near.length - 1, Math.floor(rng() * near.length))].n;
}

const isFree = (f: Family): boolean => FLOW.free.includes(f);
const isTransparent = (m: EmotionMeta): boolean =>
  m.family === FLOW.transparent.family && m.intensity <= FLOW.transparent.maxIntensity;

/** The mood the next face has to follow on from, read through attention faces and faded by age. */
function moodFrom(history: readonly Shown[], now: number): Mood | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    const meta = metaOf(h.name);
    if (!meta || isTransparent(meta)) continue;
    const age = Math.max(0, now - h.to);
    if (age > FLOW.memory.forgetMs) return undefined;
    const intensity = meta.intensity - Math.floor(age / FLOW.memory.decayStepMs);
    if (intensity < 1) return undefined;
    return { name: canonical(h.name), meta, intensity, rest: meta.family === FLOW.hub };
  }
  return undefined;
}

const moodOf = (name: string, rest = false): Mood | undefined => {
  const meta = metaOf(name);
  return meta ? { name: canonical(name), meta, intensity: meta.intensity, rest } : undefined;
};

/** Can `to` follow `from` directly, with no bridge and no clamp? */
function smooth(from: Mood, to: EmotionMeta): boolean {
  const fa = from.meta.family;
  const fb = to.family;
  if (isFree(fa) || isFree(fb)) return true;
  if (fa === fb) {
    const d = to.intensity - from.intensity;
    return d >= 0 ? d <= FLOW.maxRise : -d <= FLOW.maxDrop;
  }
  if (fa === FLOW.hub) return to.intensity <= (from.rest ? FLOW.calmEntryMax : from.intensity + FLOW.maxRise);
  if (fb === FLOW.hub) return from.intensity <= FLOW.crossAt + 1;
  return (
    neighbours(fa, fb) &&
    Math.abs(from.meta.valence - to.valence) <= FLOW.maxValenceJump &&
    from.intensity <= FLOW.crossAt + 1 &&
    to.intensity <= from.intensity + FLOW.maxRise
  );
}

/** The path from one mood to an asked-for face: bridges, then the (possibly milder) target. */
function transition(from: Mood, cue: Cue, ctx: FlowContext): Step[] {
  const to = metaOf(cue.name)!;
  if (smooth(from, to)) return [{ name: canonical(cue.name), sec: cue.sec }];

  const out: Step[] = [];
  const bridge = (name: string): void => {
    if (out.length < FLOW.maxBridges) out.push({ name, sec: FLOW.bridgeSec, bridge: true });
  };
  let cur = from;

  if (from.meta.family === to.family) {
    if (to.intensity < from.intensity) {
      // a deep drop: one step halfway down first
      const mid = pickMember(to.family, {
        maxI: from.intensity - 1, prefI: Math.ceil((from.intensity + to.intensity) / 2),
        valence: (from.meta.valence + to.valence) / 2, arousal: (from.meta.arousal + to.arousal) / 2,
      }, ctx.rng);
      if (mid && mid !== cur.name) bridge(mid);
      return [...out, { name: canonical(cue.name), sec: cue.sec }];
    }
  } else {
    // de-escalate inside the old family before leaving it
    if (cur.intensity > FLOW.crossAt) {
      const down = pickMember(cur.meta.family, {
        // calming down on the way out: lower arousal, leaning toward the target's valence
        maxI: FLOW.crossAt, prefI: 1, valence: to.valence, arousal: cur.meta.arousal * 0.5,
      }, ctx.rng);
      const dm = down ? moodOf(down) : undefined;
      if (down && dm) {
        bridge(down);
        cur = dm;
      }
    }
    // unrelated families meet in a calm face whose valence lies between them
    if (!neighbours(cur.meta.family, to.family) || Math.abs(cur.meta.valence - to.valence) > FLOW.maxValenceJump) {
      const hub = pickMember(FLOW.hub, {
        maxI: 2, prefI: 1,
        valence: (cur.meta.valence + to.valence) / 2, arousal: (cur.meta.arousal + to.arousal) / 2,
        // its eyes wander off, which mid-conversation says "I am not listening"
        exclude: (n) => n === 'DISTRACTED' || Boolean(ctx.transient?.(n)),
      }, ctx.rng);
      const hm = hub ? moodOf(hub) : undefined;
      if (hub && hm) {
        bridge(hub);
        cur = hm;
      }
    }
  }

  const cap = cur.intensity + FLOW.maxRise;
  if (to.intensity <= cap) return [...out, { name: canonical(cue.name), sec: cue.sec }];
  const milder = pickMember(to.family, {
    maxI: cap, prefI: cap, valence: to.valence, arousal: to.arousal,
  }, ctx.rng);
  return [...out, milder
    ? { name: milder, sec: cue.sec, asked: canonical(cue.name) }
    : { name: canonical(cue.name), sec: cue.sec }];
}

const startles = (m: EmotionMeta | undefined): boolean => Boolean(m && (m.abrupt || FLOW.startle.includes(m.family)));

/**
 * The sequence actually played for the faces a reply asked for.
 *
 * Unknown names are dropped. The first face follows on from the remembered mood; each later one
 * from the step before it. A startle (an `abrupt` face, or a surprise face) justifies the jump
 * into it and the jump out of it — leading with SURPRISED is how a reply says "this changes
 * everything".
 */
export function planFlow(requested: readonly Cue[], ctx: FlowContext): Plan {
  const cues = requested.filter((c) => metaOf(c.name));
  const current = ctx.history.length ? canonical(ctx.history[ctx.history.length - 1].name) : undefined;
  const extended = Boolean(cues.length && current && canonical(cues[0].name) === current);
  let from = moodFrom(ctx.history, ctx.now);
  let justified = Boolean(ctx.abrupt);
  const steps: Step[] = [];

  for (const cue of cues) {
    const meta = metaOf(cue.name)!;
    const free = justified || startles(meta);
    const path = !from || free ? [{ name: canonical(cue.name), sec: cue.sec }] : transition(from, cue, ctx);
    steps.push(...path);
    const last = path[path.length - 1];
    from = moodOf(last.name, metaOf(last.name)?.family === FLOW.hub);
    justified = Boolean(ctx.abrupt) || startles(meta);
  }
  return { steps, extended, bridged: steps.some((s) => s.bridge || s.asked) };
}

/** A sibling of the held face to drift to for a moment; undefined when the family does not shimmer. */
export function shimmerPick(
  anchor: string, current: string, rng: () => number, transient?: (name: string) => boolean,
): EmotionName | undefined {
  const a = metaOf(anchor);
  if (!a || !FLOW.shimmer.families.includes(a.family)) return undefined;
  const ca = canonical(anchor);
  const cc = canonical(current);
  const options = membersOf(a.family).filter((n) =>
    n !== ca && n !== cc && !META[n].abrupt && !transient?.(n) &&
    META[n].intensity - a.intensity <= FLOW.shimmer.maxUp &&
    a.intensity - META[n].intensity <= FLOW.shimmer.maxDelta);
  if (!options.length) return undefined;
  return pickMember(a.family, {
    prefI: a.intensity, valence: a.valence, arousal: a.arousal,
    exclude: (n) => !options.includes(n as EmotionName),
  }, rng);
}

/**
 * One step of a face settling down once nothing holds it: a gentler member of its own family,
 * then a calm face leaning the same way. Undefined once calm. `calmPool` limits the last step to
 * the faces the idle layer treats as resting.
 */
export function settleStep(
  current: string, rng: () => number,
  opts: { transient?: (name: string) => boolean; calmPool?: readonly string[] } = {},
): string | undefined {
  const m = metaOf(current);
  if (!m || m.family === FLOW.hub) return undefined;
  const calm = (): string | undefined => pickMember(FLOW.hub, {
    maxI: 2, prefI: 1, valence: m.valence * 0.5, arousal: Math.min(m.arousal, 0.3),
    exclude: (n) => Boolean(opts.transient?.(n)) || (opts.calmPool ? !opts.calmPool.includes(n) : false),
  }, rng);
  if (isFree(m.family) || m.intensity <= 1) return calm();
  const fam = FLOW.settle.via[m.family] ?? m.family;
  const target = Math.max(1, m.intensity - FLOW.settle.drop);
  const next = pickMember(fam, {
    maxI: target, prefI: target,
    valence: m.valence, arousal: m.arousal * 0.7, exclude: opts.transient,
  }, rng);
  return next && next !== canonical(current) ? next : calm();
}

/**
 * What listening or thinking does to the face: a thought face when the mood is light enough to
 * give way, otherwise null — keep the mood, glance aside (`FLOW.attend.glance`).
 */
export function attendFace(current: string, kind: 'listen' | 'think', rng: () => number): EmotionName | null {
  const m = metaOf(current);
  const a = FLOW.attend;
  const light = !m || (isFree(m.family) && m.family !== 'activity') ||
    a.overFamilies.includes(m.family) ||
    (m.intensity <= a.overMaxIntensity && Math.abs(m.valence) <= a.overMaxAbsValence);
  if (!light) return null;
  const i = kind === 'listen' ? a.listenIntensity : a.thinkIntensity;
  return pickMember('thought', { maxI: i, prefI: i, valence: 0, arousal: kind === 'listen' ? 0.5 : 0.3 }, rng) ?? null;
}

/** A small deterministic RNG (mulberry32) for tests and replays. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
