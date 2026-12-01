import { getEmotion, isTransient, randNeutral } from '@/face/state';
import type { OverlayId } from '@/face/overlay-types';
// narrowest imports on purpose: `priority` and `overlay-channel` are leaves, so only the
// two functions that genuinely live in the arbiter pull the arbiter's own module in
import { PRIORITY } from '@/behaviour/priority';
import { claimOverlays, releaseOverlays } from '@/behaviour/overlay-channel';
import { playChoreo } from '@/behaviour/choreo';
import { pickExpression } from '@/behaviour/expressions';
import { claimFace, releaseFace } from '@/behaviour';

/**
 * The one door between a scene and the face.
 *
 * `PRIORITY.scene` was declared with the rest of the ladder and never used by anything, and
 * `releaseFace` had no call site at all — which is not a tidiness complaint. It is why the
 * scenes reached past the arbiter: `apps.ts` and `games.ts` imported `selectEmotion` from
 * the render loop and wrote the face directly, from four places, at no priority. A pomodoro
 * phase could overwrite an emotion the model was holding; a won game could be overwritten by
 * the neutral drift a frame later; and leaving a scene left whatever face it had set sitting
 * there, because nothing ever handed it back.
 *
 * So: scenes claim at `scene` — above auto-sleep, idle behaviour and the drift, below a
 * reaction to the person and below the model — and they stand down when they exit. That is
 * the whole contract, and it is in one file so that "a scene must not set the face itself"
 * is enforceable by grep rather than by memory.
 */

/** Cancels the hand-back if a newer claim, or the exit, gets there first. */
let revertTimer: ReturnType<typeof setTimeout> | null = null;
/** what we last put on the face, so the hand-back can tell ours from someone else's */
let held: string | null = null;

function clearRevert(): void {
  if (revertTimer !== null) {
    clearTimeout(revertTimer);
    revertTimer = null;
  }
}

interface SceneFaceOpts {
  /** how long the claim outranks weaker channels. Default 2600 ms */
  holdMs?: number;
  /** elements to wear along with it, for the same span */
  overlays?: readonly OverlayId[];
  /**
   * Leave the face where it is when the hold runs out, instead of drifting back to neutral.
   *
   * For a face that *is* the scene's state rather than a reaction inside it — the breathing
   * pacer's calm, a paused game's boredom. The claim still expires on schedule, so anything
   * else may take over; nothing actively takes it away.
   */
  keep?: boolean;
}

/**
 * Put a face on, from a scene.
 *
 * Returns false when a stronger channel has the face — which callers should treat as "not
 * now" and nothing more. A scene that retries, or that draws differently because its claim
 * was refused, has started keeping a second copy of the face's state.
 */
export function sceneFace(name: string, opts: SceneFaceOpts = {}): boolean {
  const hold = opts.holdMs ?? 2600;
  if (!claimFace(name, { priority: PRIORITY.scene, holdMs: hold, revertTo: randNeutral() })) {
    return false;
  }
  held = name;
  clearRevert();
  if (opts.overlays?.length) {
    claimOverlays(opts.overlays, { priority: PRIORITY.scene, holdMs: hold });
  }
  // A transient plays once and hands the face back itself; everything else has to be given
  // back explicitly or it sits there — the drift only moves a face that is already neutral.
  if (!opts.keep && !isTransient(name)) {
    revertTimer = setTimeout(() => {
      revertTimer = null;
      if (getEmotion() !== name) return; // somebody above us moved on; leave it alone
      held = null;
      claimFace(randNeutral(), { priority: PRIORITY.drift, holdMs: 0 });
    }, hold);
  }
  return true;
}

/**
 * Put *a* face on for a situation, drawn from the catalogue rather than named.
 *
 * The tags are `behaviour/expressions.ts`'s own vocabulary, and going through its draw is
 * what keeps a scene from having one face per event forever: the pick is weighted by the
 * current mood and suppresses whatever has been on lately, so winning twice in a row is not
 * the same two frames twice. A scene should reach for a literal name only when the name is
 * the point — SLEEPING for a finished bedtime, not "something cheerful".
 */
export function sceneExpression(tags: readonly string[], opts: SceneFaceOpts = {}): boolean {
  const name = pickExpression(tags);
  return name ? sceneFace(name, opts) : false;
}

/** Wear something without changing the expression — headphones over whatever face is up. */
export function sceneOverlays(ids: readonly OverlayId[], holdMs = 2600): boolean {
  return claimOverlays(ids, { priority: PRIORITY.scene, holdMs });
}

/**
 * Keep an element on for as long as the scene runs.
 *
 * A rain screen should make the face rainy, and "for as long as it rains" is not a duration
 * the overlay channel accepts — every claim there has a deadline, deliberately, because an
 * eternal claim is how a channel with one writer grows a second one. So it is renewed: a
 * thirty-second hold re-taken every twenty, which is cheap (one comparison a frame), yields
 * to anything stronger the moment it is outranked, and stops on its own within half a minute
 * if the scene ever dies without exiting.
 *
 * Called from a draw path, so it keeps its own clock rather than allocating one per scene.
 */
const renewAt = new Map<string, number>();
export function sceneOverlaysHeld(key: string, ids: readonly OverlayId[], now: number): void {
  if (now < (renewAt.get(key) ?? 0)) return;
  renewAt.set(key, now + 20_000);
  claimOverlays(ids, { priority: PRIORITY.scene, holdMs: 30_000 });
}

/**
 * Play a scripted act at the scene's own rung.
 *
 * A scene that wants a whole performance — a win celebration, a bedtime — should ask for one
 * rather than script it out of `sceneFace` calls, because `behaviour/choreo.ts` already
 * knows how to abandon an act cleanly when something outranks it mid-script.
 */
export function sceneChoreo(id: string): boolean {
  return playChoreo(id, { priority: PRIORITY.scene });
}

/**
 * Stand down. Called by the registry on every scene exit, so no scene can forget.
 *
 * Releasing both channels is not enough on its own: the face would keep whatever expression
 * the scene left on it, and since the neutral drift only moves an already-neutral face, a
 * game lost at the moment you closed it made the bot sad for as long as you left it alone.
 * So the face is also handed back — but only if it is still the one we put there.
 */
export function sceneReleaseFace(): void {
  clearRevert();
  renewAt.clear();
  releaseFace(PRIORITY.scene);
  releaseOverlays(PRIORITY.scene);
  if (held !== null && getEmotion() === held && !isTransient(held)) {
    claimFace(randNeutral(), { priority: PRIORITY.drift, holdMs: 0 });
  }
  held = null;
}
