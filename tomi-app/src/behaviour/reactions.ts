import { app } from '@/app/state';

import { randNeutral } from '@/face/state';
import { battery } from '@/platform/battery';
import { dom } from '@/ui/dom';
import { claimFace, PRIORITY, noteActivity } from './index';
import { nudge } from './affect';
import { attend } from './mood-hold';
import { noteTyping } from './signals';

/**
 * Reacting to the person, rather than to a timer.
 *
 * All of this is cheap and none of it is new capability: LISTENING has existed as an
 * emotion since the port and was never once triggered, and the battery level was already
 * being read for a widget. What was missing was anything connecting them to what the user is
 * doing — which is most of the difference between a screensaver and something that appears
 * to notice you.
 *
 * **The gaze used to live here and does not any more.** `followPointer` and `wander` wrote
 * `gz` from this file, on two clocks of their own, while `core/loop.ts` wrote it on a third —
 * so following the cursor was interrupted by a random saccade every second and a half and
 * never worked. All three are now one module, `behaviour/gaze.ts`, which is the only writer
 * of `gz` and of the saccade schedule. Nothing about the pointer belongs here again.
 */

/**
 * Typing is noticed.
 *
 * The face turns attentive while the user writes, which is the single cheapest signal that
 * something is listening. Not on every keystroke: the claim is renewed, so a burst of
 * typing is one continuous look rather than a flicker.
 */
function onTyping(): void {
  noteActivity();
  // the local rule layer reads this as "somebody is here and writing" — see behaviour/signals.ts
  noteTyping();
  if (app.busy || app.speaking || app.onboarding) return;
  // an overlay on the mood: a held sad face glances aside rather than turning attentive-neutral
  attend('listen');
}

/**
 * Battery states the bot has an opinion about.
 *
 * Reported once per transition, not per level change: a phone hovering at 19% fires
 * `levelchange` repeatedly, and a bot that looked worried every time would be exhausting.
 */
function watchPower(): void {
  let wasCharging = battery.charging;
  let warnedLow = false;

  setInterval(() => {
    if (battery.level < 0) return; // no battery API here
    // claiming the face and moving the mood for an event nobody saw is pure waste — and the
    // mood nudge writes to storage
    if (document.hidden) return;
    if (battery.charging && !wasCharging) {
      claimFace('HAPPY', { priority: PRIORITY.spontaneous, holdMs: 2500, revertTo: randNeutral() });
      nudge(0.2, 0.1);
      warnedLow = false;
    } else if (!battery.charging && battery.level < 0.15 && !warnedLow) {
      claimFace('WORRIED', { priority: PRIORITY.spontaneous, holdMs: 3000, revertTo: randNeutral() });
      nudge(-0.15, 0.15);
      warnedLow = true;
    }
    if (battery.level > 0.3) warnedLow = false;
    wasCharging = battery.charging;
  }, 30_000);
}

export function initReactions(): void {
  const input = dom.input;
  input.addEventListener('input', onTyping);
  input.addEventListener('focus', onTyping);

  watchPower();
}
