import { S } from '@/settings/store';
import { app } from '@/app/state';
import { t, type TKey } from '@/i18n';
import { getEmotion } from '@/face/state';
import { showAnswer, hideAnswer } from '@/ui/reply';
import { claimFace, PRIORITY } from './index';

/**
 * Talking in its sleep.
 *
 * A sleeping face is the one state where a companion is visibly *not* waiting for input,
 * and that is exactly when a small unprompted sign of life is worth the most: it says the
 * thing is still there rather than switched off. The lines are nonsense on purpose —
 * anything meaningful said while asleep would read as the bot pretending to sleep.
 *
 * Same rules as the rest of proactive behaviour: local phrases only, never the model,
 * never while the tab is hidden. Sleep is also when the user is least likely to be
 * watching, so this stays rare — a mumble every few minutes, not every minute.
 */

const MUMBLES: TKey[] = ['slp1', 'slp2', 'slp3', 'slp4'];

/** how long after nodding off the first mumble may come */
const SETTLE_MS = 120_000;
const GAP_MIN = 3 * 60_000;
const GAP_MAX = 8 * 60_000;
/** roughly the typewriter's own pace (see ui/reply.ts), plus a beat to read it */
const READ_MS = 2600;
const TYPE_MS = 24;

let next = 0;
let showing = false;
let hideAt = 0;
let lastPick = -1;

const dozing = (): boolean => getEmotion() === 'SLEEPING' || getEmotion() === 'SNOOZY';

function pick(): TKey {
  let i = (Math.random() * MUMBLES.length) | 0;
  if (i === lastPick) i = (i + 1) % MUMBLES.length;
  lastPick = i;
  return MUMBLES[i];
}

export function tickSleepTalk(now: number): void {
  // Clear our own text. `textLife` 0 means a reply waits for a tap, and a mumble nobody
  // was awake for would then sit on the screen until morning.
  if (showing && (!dozing() || now > hideAt)) {
    const ours = dozing() && !app.busy;
    showing = false;
    if (ours) hideAnswer();
  }

  if (!dozing()) {
    next = 0;
    return;
  }
  if (!S.proactive || document.hidden) return;
  if (app.chatActive || app.busy || app.speaking || app.voiceMode || app.onboarding) return;
  if (app.scene !== 'face') return;

  if (!next) {
    next = now + SETTLE_MS + Math.random() * GAP_MIN;
    return;
  }
  if (now < next) return;

  const text = t(pick());
  showAnswer(text);
  showing = true;
  hideAt = now + text.length * TYPE_MS + READ_MS;
  next = now + GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN);

  // A shift in position now and then, so it reads as sleep rather than as a notification.
  // SNOOZY is not a transient, so it has to be handed back by hand — and a tap during it
  // still wakes the bot, see noteActivity.
  if (Math.random() < 0.6 && claimFace('SNOOZY', { priority: PRIORITY.spontaneous, holdMs: 2600 })) {
    setTimeout(() => {
      if (getEmotion() === 'SNOOZY') claimFace('SLEEPING', { priority: PRIORITY.sleep });
    }, 2400);
  }
}
