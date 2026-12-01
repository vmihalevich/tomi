import { setOverlays, activeOverlays } from '@/face/overlay-state';
import { resolveOverlays } from '@/face/overlays';
import { partCount } from '@/face/particles';
import type { OverlayId } from '@/face/overlay-types';
import { OPEN_ENDED_MS } from './priority';
import { filterOverlays } from './overlay-families';

/**
 * The overlay layer's arbiter — the same ranking as the face, on a channel of its own.
 *
 * The temptation was to let each subsystem switch its own overlays on and off, since an
 * overlay is "only" an accessory. That is exactly the argument that produced the bug this
 * project's priority chain exists to fix: six things wrote one variable, each of them
 * reasonably, and the result was a bot that fell asleep in the middle of an emotion the
 * model was holding. An accessory is no different — a model that asked for headphones and a
 * rain rule that fires four seconds later would fight over the same head.
 *
 * So there is one writer here too, and two tiers under it:
 *
 *   ambient  what the situation says should be on — weather, a long-running mood prop.
 *            Owned by behaviour/autonomous.ts, persistent, no deadline.
 *   claim    a timed, ranked hold — the model's choice, a reaction, an act.
 *
 * The live set is the union, resolved by face/overlays.ts with the claim last, so a claimed
 * element wins a contested slot and everything non-conflicting from the ambient set survives
 * underneath it. When the claim expires the ambient set is simply still there, which is what
 * makes rain outlast a gesture without either of them knowing about the other.
 *
 * Being the one writer is also what makes the user's switches cheap: `filterOverlays` runs
 * here, on the way in, so every producer obeys the settings panel and none of them contains
 * a check for it. A second gate at a call site would be the same mistake in a smaller hat.
 *
 * And it is what makes the *noise budget* possible, which is the second thing this seam is
 * for — see `budgetFor` below.
 */

interface OverlayClaim {
  priority: number;
  until: number;
  ids: OverlayId[];
}

const NONE: OverlayId[] = [];

let ambient: OverlayId[] = NONE;
/** what the ambient layer asked for before the settings gate, so a flipped switch re-reads it */
let ambientWanted: readonly OverlayId[] = NONE;
let claim: OverlayClaim = { priority: 0, until: 0, ids: NONE };
let claimWanted: readonly OverlayId[] = NONE;

/**
 * How much may be on the face at once — the whole face, not just this layer.
 *
 * `MAX_ACTIVE` in `face/overlay-model.ts` is a bound on *draw cost* and it is applied inside
 * `resolveOverlays`, a pure function with no idea what else the face is doing. It counts
 * overlays and only overlays: four of them plus an emotion throwing confetti plus that
 * emotion's own props is six independent things moving, and it is the reason a face that was
 * meant to live by its expression reads as a noticeboard instead.
 *
 * The budget belongs here because this is the only place where the whole picture is visible —
 * the ambient layer, the claim, the user's family switches and, through `partCount()`, the
 * emotion's own particle field. `resolveOverlays` cannot do it: it is pure, it is called from
 * `ai/protocol.ts` on a parsed reply and from the dev harnesses, and a cap that moved with the
 * particle count would make it non-deterministic in exactly the places that rely on it not
 * being.
 *
 * Two levels, and the second is the point:
 *
 *   2   the ordinary ceiling, down from four. Two accessories is a costume; four is a set.
 *   1   while the emotion is spending particles of its own. A face crying a column of water
 *       or throwing confetti is already saying something at full volume, and a second and
 *       third element laid over it is not more expression, it is less legible.
 *
 * The tail is kept when the budget bites, which is `resolveOverlays`' own rule and puts the
 * claim ahead of the ambient set: a claim is what just happened and it is timed, so the
 * weather comes back on its own when the claim expires. The alternative — a claim that holds
 * the channel while showing nothing — is the worse failure, because nothing on screen says
 * why the next ninety seconds are empty.
 */
const MAX_LIVE = 2;
const BUSY_LIVE = 1;

/**
 * How long the tightened budget outlives the last particle.
 *
 * Several effects are deliberately gappy — `bang` spawns every 850 ms and lives 320, so the
 * field is empty for half a second between bursts — and a budget read straight off
 * `partCount() > 0` would flap with it, taking an overlay down and back up through its 300 ms
 * fade twice a second. 1.5 s clears the widest gap in `face/particles.ts` (`bang`'s 530 ms)
 * with room to spare, and is short enough that the second element returns while the emotion
 * that suppressed it is still visibly over.
 */
const PARTICLE_SETTLE_MS = 1500;

/** when the particle field may next be considered quiet */
let busyUntil = 0;
/** the budget the live set was last computed under, so the tick can notice it moved */
let liveCap = MAX_LIVE;

function budgetFor(now: number): number {
  if (partCount() > 0) busyUntil = now + PARTICLE_SETTLE_MS;
  return now < busyUntil ? BUSY_LIVE : MAX_LIVE;
}

/**
 * Which elements survive the budget.
 *
 * The tail is the freshest — an act builds its picture by adding to it, step after step — but
 * the head is usually the premise the rest hangs on. `['rain', 'lightning', 'umbrella']` is
 * the case that makes the rule: cutting from the front leaves an umbrella held up under a
 * clear sky, which reads as a bug rather than as a shower. So the first element is kept and
 * the cut is taken out of the middle, where the decoration lives.
 *
 * At a budget of one there is no room for a premise, and the newest element wins — the same
 * rule the channel already applies when a claim covers the weather.
 */
function trim(ids: readonly OverlayId[], cap: number): OverlayId[] {
  if (cap <= 1) return ids.slice(ids.length - cap);
  return [ids[0], ...ids.slice(ids.length - (cap - 1))];
}

function apply(now: number = performance.now()): void {
  const live = claim.ids.length ? [...ambient, ...claim.ids] : ambient;
  // resolved here rather than left to `setOverlays`, because the budget has to cut a set that
  // has already lost its slot conflicts — trimming first would spend the budget on elements
  // the slot rules were about to drop anyway
  const legal = resolveOverlays(live);
  liveCap = budgetFor(now);
  setOverlays(legal.length > liveCap ? trim(legal, liveCap) : legal);
}

/** What is on screen right now, after slot conflicts and the cap. */
export const heldOverlays = (): readonly OverlayId[] => activeOverlays();

/**
 * Take the overlay channel at a priority. Refused, and returns false, while a stronger
 * claim is live — exactly like `claimFace`.
 *
 * Also refused when the user has switched off every family the request belongs to: there is
 * nothing to show, and taking the channel to display nothing would block whatever comes
 * next for the length of the hold.
 */
export function claimOverlays(
  ids: readonly OverlayId[],
  opts: { priority: number; holdMs?: number },
): boolean {
  const now = performance.now();
  if (now < claim.until && opts.priority < claim.priority) return false;
  const allowed = filterOverlays(ids);
  if (ids.length && !allowed.length) return false;
  claimWanted = ids;
  claim = {
    priority: opts.priority,
    until: now + (opts.holdMs ?? OPEN_ENDED_MS),
    ids: resolveOverlays(allowed),
  };
  apply(now);
  return true;
}

/** Let go early — a reply finishing, an act ending. */
export function releaseOverlays(priority: number): void {
  if (claim.priority !== priority) return;
  claim = { priority: 0, until: 0, ids: NONE };
  claimWanted = NONE;
  apply();
}

/**
 * The persistent, situational layer. Never expires; replaced wholesale.
 *
 * Only behaviour/autonomous.ts should call this. It is deliberately not ranked: ambient
 * elements are always the weakest thing on screen, because anything with an opinion strong
 * enough to need a rank should be making a claim.
 */
export function setAmbientOverlays(ids: readonly OverlayId[]): void {
  ambientWanted = ids;
  const next = resolveOverlays(filterOverlays(ids));
  if (next.length === ambient.length && next.every((id, i) => ambient[i] === id)) return;
  ambient = next;
  apply();
}

/**
 * Re-read the settings gate against whatever is currently on.
 *
 * The ambient layer is rewritten twice a second and corrects itself, but a live claim can be
 * holding a ninety-second gesture, and a switch that visibly does nothing for a minute and a
 * half reads as a broken switch. Called by the settings panel; costs one filter.
 */
export function refreshOverlayGate(): void {
  ambient = resolveOverlays(filterOverlays(ambientWanted));
  const allowed = filterOverlays(claimWanted);
  if (claim.ids.length && !allowed.length) {
    claim = { priority: 0, until: 0, ids: NONE };
    claimWanted = NONE;
  } else if (claim.ids.length) {
    claim = { ...claim, ids: resolveOverlays(allowed) };
  }
  apply();
}

/**
 * Expire a finished claim, and re-read the noise budget. Called once a frame from
 * tickBehaviour.
 *
 * The budget is the reason this does work on a frame where nothing claimed anything: it is a
 * function of the particle field, which comes and goes with the emotion and never touches this
 * channel. Without the second half an element suppressed by a burst of confetti would stay
 * suppressed until the next claim, which could be minutes.
 */
export function tickOverlayClaim(now: number): void {
  if (claim.ids.length && now > claim.until) {
    claim = { priority: 0, until: 0, ids: NONE };
    claimWanted = NONE;
    apply(now);
    return;
  }
  if (budgetFor(now) !== liveCap) apply(now);
}
