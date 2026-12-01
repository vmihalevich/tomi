import { CHOREO, CHOREO_IDS, type ChoreoId } from '@/face/choreography';
import type { OverlayId } from '@/face/overlay-types';
import { EXPRESSIONS } from './expressions';
import { pickByMood } from './affect';

/**
 * The scripted acts, placed on the mood plane and tagged by situation — read off the acts
 * themselves.
 *
 * Nothing here names an act — the same answer expressions.ts gives for faces, one level up. An act is a sequence of faces, every one of those faces is already placed
 * (see expressions.ts), so an act's own tone and tags are the tone and tags of the faces it
 * spends the most time on. Add an act to face/choreography.ts and the local layer can reach
 * it on the next frame, with no line to write here.
 *
 * "The most time on" rather than "all of them" is the whole trick. A four-step act touches
 * four moods, so a plain union of their tags matches nearly every request and the mood
 * average lands on nothing in particular. Weighting by each step's duration, and taking tags
 * only from the steps that dominate the run, gives `storm` the tags of being rained on
 * rather than of the relief at the end of it.
 *
 * ## Which is why a tag has to earn a *share* of the act, not just appear in it
 *
 * The first version of that idea kept every step at least half as long as the longest one,
 * which sounds selective and is not: these scripts run five or six beats of roughly equal
 * length, so "at least half the longest" admitted nearly all of them and the union came back.
 * `thunderclap` ended up carrying twelve tags, which is another way of saying it answered
 * every request in the table — the startle was a candidate yawn. A tag now has to cover at least `SHARE` of the act's placed runtime, so
 * it describes what the act *is* rather than something it passes through. The floor is the
 * longest step's own tags, so no act can come out of this tagless.
 */

interface Act {
  id: ChoreoId;
  tone: { valence: number; arousal: number };
  tags: readonly string[];
  /** one pass, ms — a looping act reports the length of a single lap */
  lengthMs: number;
}

/**
 * What an overlay says about an act, where the faces do not say it.
 *
 * Short on purpose: the emotions carry nearly all of the meaning, and this only exists for
 * the handful of acts whose subject is the prop rather than the mood. Music is the clear
 * case — `music_break` opens on COZY, which says nothing about music, and the
 * headphones are the only thing in the script that is. Anything not named here contributes
 * nothing, which is the right default: a new prop should not silently change what an act is
 * for.
 *
 * The atmospheric elements are named here one by one, and used to come from `overlayFamily`
 * instead. That was the wrong authority to borrow: the families answer "may the reader switch
 * this off with the weather toggle", so they take in anything full-frame and skyish — a night
 * sky, a disco light — and the `weather_act` rule, which fires only when it is actually wet or
 * sunny out, was drawing a stargazing act and a dance.
 */
const OVERLAY_TAG: Partial<Record<OverlayId, string>> = {
  notes: 'music',
  headphones: 'music',
  thoughts: 'think',
  idea: 'think',
  rain: 'rain',
  snow: 'snow',
  sun: 'sun',
  umbrella: 'rain',
  // real weather that is neither rain, snow nor sun: a storm's flash, a darkened sky, autumn
  // blowing past. `night`, `moon`, `stars`, `disco` and the rest of the atmospheric set are
  // deliberately not here — a night sky is a time of day and a disco light is a party
  lightning: 'weather',
  flash: 'weather',
  gloom: 'weather',
  leaves: 'weather',
  // wind gets a name of its own rather than joining the leftover bucket, because it is the
  // only route the one blown-about performance has and a rule asking for `weather` would get
  // the fog and the thunderclap with it. A pool of one is fine — `hot` is another
  wind: 'wind',
  sleeping: 'tired',
  // A prop earns a tag only when it means the same thing in every act that uses it. That keeps
  // `spaghetti`, `mop`, `wipe_screen`, `driving`, `shiver` and `melting` out: their acts
  // already spend most of their runtime on faces that place them (`freezing` on COLD,
  // `heatwave` on HOT), and a prop row would only change the answer in the case it must not,
  // an element appearing in somebody else's act.
};

const PLACED = new Map(EXPRESSIONS.map((e) => [e.name, e]));

/**
 * How much of an act a tag has to describe before the act answers to it.
 *
 * A little over a quarter: two beats of a five-step script, or one long one. Enough that
 * somebody watching would say the act was about that, and little enough that a script of six
 * different moods still keeps the two or three it is actually made of.
 *
 * The number was picked by counting, not by taste. At a third, `workout` loses both `work` and
 * `play` — its six beats spread the subject too thinly for any single tag to reach 34 % — and
 * three acts fall out of the table's reach entirely. At a quarter the tag lists start growing
 * back toward the union this replaces. Between them, every act still answers to something and
 * the average act carries 4.8 tags instead of the 7.7 it did.
 */
const SHARE = 0.28;

function describe(id: ChoreoId): Act {
  const def = CHOREO[id];
  const steps = def.steps;
  const lengthMs = steps.reduce((n, s) => n + s.ms, 0);

  // Every step's placement, weighted by how long it is held — the tone and the tag vote come
  // off the same pass. A step whose emotion is reserved (SLEEPING in `bedtime`) has no
  // placement, so it is skipped rather than guessed at, and it is left out of `held` too:
  // `dream_sequence` spends eight of its fifteen seconds asleep, and counting that silence
  // against its tags would make an act that is *entirely* about sleep look half about it.
  let wv = 0;
  let wa = 0;
  let held = 0;
  let longest: { ms: number; tags: readonly string[] } | null = null;
  const byTag = new Map<string, number>();
  for (const s of steps) {
    const e = s.emotion ? PLACED.get(s.emotion) : undefined;
    if (!e) continue;
    wv += e.tone.valence * s.ms;
    wa += e.tone.arousal * s.ms;
    held += s.ms;
    if (!longest || s.ms > longest.ms) longest = { ms: s.ms, tags: e.tags };
    for (const t of e.tags) byTag.set(t, (byTag.get(t) ?? 0) + s.ms);
  }
  const tone = held ? { valence: wv / held, arousal: wa / held } : { valence: 0, arousal: 0.3 };

  const tags = new Set<string>();
  for (const [t, ms] of byTag) if (ms >= SHARE * held) tags.add(t);
  // nothing dominated — a script of five unrelated beats. Its longest one is then the closest
  // thing it has to a subject, and taking those tags is what keeps the act reachable at all
  if (!tags.size) for (const t of longest?.tags ?? []) tags.add(t);
  // every overlay the script touches, not just the dominant steps': a prop that appears for
  // one beat is still what the act is about (the umbrella in `storm`, the sunglasses in
  // `sun_glare` — both arrive last and are the point of the whole thing)
  for (const s of steps) {
    for (const id2 of s.overlays ?? []) {
      const named = OVERLAY_TAG[id2];
      if (named) tags.add(named);
    }
  }
  // an act is a performance, so it is never the quiet option — `calm` and `quiet` would let a
  // "do something small" rule reach for a fifteen-second script
  tags.delete('calm');
  tags.delete('quiet');
  /*
   * `weather` is the leftover bucket — the skies that have no rule of their own — so an act
   * that already says *which* sky it is about does not also answer to "some weather".
   *
   * Measured, not assumed: `freezing` takes `snow weather` off COLD and `heatwave` takes
   * `sun weather` off HOT, so both sat in the same pool as the fog and the thunderclap, and
   * the leftover rule could draw a melt on a foggy day. `thunderstorm` had the same shape and
   * keeps its `rain`. Nothing becomes unreachable: every act this touches carries the more
   * specific tag, which is the one a sky-specific rule asks for.
   */
  if (tags.has('rain') || tags.has('snow') || tags.has('sun')) tags.delete('weather');
  tags.add('act');

  return { id, tone, tags: [...tags], lengthMs };
}

export const ACTS: readonly Act[] = CHOREO_IDS.map((id) => describe(id as ChoreoId));

// ---- picking ---------------------------------------------------------------------------

/** The acts a request can land on: any tag in `tags`, none in `avoid`, and passing `accept`. */
export function actCandidates(
  tags: readonly string[],
  opts: { avoid?: readonly string[]; accept?: (id: ChoreoId) => boolean } = {},
): Act[] {
  return ACTS.filter((a) =>
    (tags.length === 0 || tags.some((t) => a.tags.includes(t))) &&
    !opts.avoid?.some((t) => a.tags.includes(t)) &&
    (!opts.accept || opts.accept(a.id)));
}

const recent: ChoreoId[] = [];
const RECENT_KEEP = 4;

/**
 * Draw an act for a situation, or null when none of them fits.
 *
 * Same shape as `pickExpression`, with a shorter memory: there are an order of magnitude
 * fewer acts than faces and each one runs for ten seconds or more, so repeating one is far
 * more noticeable and the suppression has to bite harder — an act seen in the last four
 * draws is offered once against a fresh one's four times.
 */
export function pickAct(
  tags: readonly string[],
  opts: { avoid?: readonly string[]; accept?: (id: ChoreoId) => boolean } = {},
): ChoreoId | null {
  const pool = actCandidates(tags, opts);
  if (!pool.length) return null;

  const weighted: Act[] = [];
  for (const a of pool) {
    const n = recent.includes(a.id) ? 1 : 4;
    for (let i = 0; i < n; i++) weighted.push(a);
  }
  const pick = pickByMood(weighted);
  recent.push(pick.id);
  if (recent.length > RECENT_KEEP) recent.shift();
  return pick.id;
}
