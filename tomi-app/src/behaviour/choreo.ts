import { CHOREO, isChoreoId, type ChoreoId } from '@/face/choreography';
import { randNeutral } from '@/face/state';
import { pinVariant, clearVariantPin } from '@/face/emotions';
import { playGesture } from '@/face/gesture';
import type { OverlayId } from '@/face/overlay-types';
import { claimFace } from './index';
import { claimOverlays, releaseOverlays } from './overlay-channel';
import { PRIORITY } from './priority';

/**
 * Plays a scripted act from face/choreography.ts.
 *
 * The player owns nothing: every step goes out through `claimFace` and `claimOverlays` at
 * one priority, so an act is outranked by exactly the things that should outrank it and
 * cannot outrank them back. If a step's claim is refused — the model took the face
 * mid-script — the act stops rather than limping on with half of itself applied, because
 * half an act is worse than none.
 *
 * The clock is `tickBehaviour`'s, which means the whole thing costs one comparison a frame
 * while nothing is playing, and nothing at all in credits: no act ever reaches the model.
 */

interface Playing {
  id: ChoreoId;
  step: number;
  /** which pass through the timeline this is, counting from 0 */
  lap: number;
  nextAt: number;
  priority: number;
  /**
   * The overlay set currently on screen.
   *
   * Tracked rather than read from the step, because the good acts set their props in the
   * first step and never mention them again — that is the whole doctrine of the layer, since
   * a pause written into a script cannot be varied by the face. But an overlay claim has a
   * deadline, and it was only renewed by steps that named a set: an act whose second step
   * was silent about overlays let the claim lapse and the prop vanished mid-act. Every step
   * now renews whatever is held.
   */
  held: readonly OverlayId[];
  /** what to leave the face on when the act finishes */
  revertTo: string;
}

let playing: Playing | null = null;

export const activeChoreo = (): ChoreoId | null => playing?.id ?? null;

/**
 * Start an act.
 *
 * `priority` defaults to `scene`: an act is a performance, above idle behaviour and the
 * drift, below a reaction to the person and below whatever the model is holding.
 */
export function playChoreo(id: string, opts: { priority?: number } = {}): boolean {
  if (!isChoreoId(id)) return false;
  const priority = opts.priority ?? PRIORITY.scene;
  playing = { id, step: -1, lap: 0, nextAt: 0, priority, held: [], revertTo: randNeutral() };
  return advance(performance.now());
}

export function stopChoreo(): void {
  if (!playing) return;
  const p = playing;
  playing = null;
  releaseOverlays(p.priority);
  claimFace(p.revertTo, { priority: PRIORITY.drift, holdMs: 0 });
}

function advance(now: number): boolean {
  if (!playing) return false;
  const def = CHOREO[playing.id];
  playing.step++;

  if (playing.step >= def.steps.length) {
    playing.lap++;
    /*
     * An act ends.
     *
     * `laps` used to be a boolean `loop`, and a looping act had no exit at all: it held the
     * performance until something outranked it. `tickAutonomous` stands aside while an act is
     * playing, so the first looping act to fire ended the local rule layer for the rest of the
     * session, and the bot never had another spontaneous thought. There is
     * a stopwatch in autonomous.ts now that will cut a runaway act off, and it should never
     * have to: how long an act runs is a property of the act, and it says so in its own data.
     */
    if (playing.lap >= (def.laps ?? 1)) {
      stopChoreo();
      return false;
    }
    playing.step = 0;
  }

  const s = def.steps[playing.step];
  playing.nextAt = now + s.ms;
  if (s.overlays) playing.held = s.overlays;

  // The overlay set goes first: an emotion arriving a frame before the prop it belongs with
  // reads as a glitch, the other way round reads as anticipation. Held a beat past the step
  // so the next step's claim renews it without a gap.
  //
  // A refusal here is not fatal and is deliberately not checked: the only thing that refuses
  // an overlay claim outright is the user having switched that family off, and an act whose
  // props are hidden should still play its faces.
  claimOverlays(playing.held, { priority: playing.priority, holdMs: s.ms + 400 });

  if (s.emotion) {
    /*
     * A step that names a rendition pins it for the resolution the claim is about to trigger.
     *
     * `claimFace` and `selectEmotion` both take a name and nothing else, and neither is this
     * module's to change; calling `setEmotion` here instead would make the act player a
     * second writer to the face, beside the priority chain rather than through it. So the
     * request goes to the one module that resolves renditions — see `pinVariant` in
     * face/emotions.ts — and the claim below is still the only thing that sets the face.
     *
     * Cleared on refusal, because a pin nobody consumed would be waiting for the next time
     * anything asked for that same emotion.
     */
    if (s.variant !== undefined) pinVariant(s.emotion, s.variant);
    const ok = claimFace(s.emotion, {
      priority: playing.priority,
      holdMs: s.ms + 200,
      revertTo: playing.revertTo,
    });
    if (!ok) {
      clearVariantPin();
      // something above us has the face — stand down cleanly instead of half-playing
      const p = playing;
      playing = null;
      releaseOverlays(p.priority);
      return false;
    }
  }

  /*
   * The head gesture goes last, after the emotion has been claimed.
   *
   * Order matters and only in one direction: a gesture started before a refused claim would
   * be a nod played by an act that then stood down, which is a head moving for no reason at
   * all. After the claim, a gesture only ever happens on a beat this act actually owns.
   *
   * Nothing stops it on the way out, deliberately. Cutting the displacement to zero in one
   * frame would snap the whole head, and an eager nod is 15 px from rest. Letting it run its envelope out costs at most 2.6 s of a movement that is already
   * fading, on a face that has already changed, and looks like the end of a nod rather than
   * like a glitch.
   */
  if (s.head) playGesture(s.head, now);
  return true;
}

export function tickChoreo(now: number): void {
  if (!playing || now < playing.nextAt) return;
  advance(now);
}
