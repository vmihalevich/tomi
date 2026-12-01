import { S } from '@/settings/store';
import { claimOverlays, releaseOverlays, playChoreo, PRIORITY } from '@/behaviour';
import { isChoreoId } from '@/face/choreography';
import { onReplyParsed } from './protocol';
import { noteTurn } from '@/behaviour/signals';
import type { Reply } from './types';

/**
 * The model's surface elements, on their way to the face.
 *
 * The emotion half of a reply reaches the face through `queueEmotions` → `claimFace`; this
 * is the same journey for the other half, and it takes the same road on purpose. Nothing
 * here touches `setOverlays` — it claims the overlay channel at `ai`, which is what makes
 * "the model asked for headphones" outrank "the local rules fancied a raincloud" without either
 * side knowing the other exists.
 *
 * How long the elements stay is derived from the emotion sequence rather than invented: an
 * accessory should be on for as long as the mood it was chosen for. A sequence that ends in
 * an open-ended hold (`sec` 0) gets the channel's own open-ended default.
 */

/** the ceiling on a derived hold, so an accessory cannot outlive the conversation */
const MAX_HOLD_MS = 90_000;

function holdFor(r: Reply): number | undefined {
  let total = 0;
  for (const e of r.emotions) {
    if (e.sec <= 0) return undefined; // open-ended: let the channel time it out
    total += e.sec * 1000;
  }
  return Math.min(MAX_HOLD_MS, Math.max(4000, total + 1500));
}

/** Exported as well as subscribed, so a caller that prefers an explicit line can have one. */
function applyReplyOverlays(r: Reply): void {
  // any reply at all counts as a turn — it is what the "this conversation trailed off"
  // signal measures from
  noteTurn();

  // An act is the one thing here the overlay channel cannot gate for us: it plays through
  // `claimFace` step by step and only some of its steps carry overlays, so switching the
  // acts off has to happen at the two places that start one — here, and in the local rule
  // layer. `S.overlays` is the master switch and takes the acts with it: an act is a
  // choreography *of* the layer, and half of one with no props is not the act.
  if (r.act && isChoreoId(r.act) && S.overlays && S.ovlActs) {
    // an act carries its own overlays step by step, so the static set is ignored when both
    // arrive: obeying the list as well would fight the script for the same slots
    playChoreo(r.act, { priority: PRIORITY.ai });
    return;
  }

  if (!r.overlays.length) {
    // an explicit "nothing" — take our own claim down rather than leaving the last reply's
    // props on the face for the next two minutes
    releaseOverlays(PRIORITY.ai);
    return;
  }
  claimOverlays(r.overlays, { priority: PRIORITY.ai, holdMs: holdFor(r) });
}

let wired = false;

/** Subscribe once, from `initPresence`. */
export function initReplyOverlays(): void {
  if (wired) return;
  wired = true;
  onReplyParsed(applyReplyOverlays);
}
