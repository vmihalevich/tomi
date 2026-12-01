import { app } from '@/app/state';
import { getEmotion } from '@/face/state';
import {
  clampSpeechMs, type SpeechMood, type SpeechSpeed,
} from '@/face/speech-shape';
import { endSpeech, speechActive, speechRemaining, startSpeech } from '@/face/speech';
import { PRIORITY } from './priority';
import { affect } from './affect';

/**
 * The speaking mouth's arbiter, and the only public way to start one.
 *
 * ## Why speech gets its own channel instead of a rung on the emotion ladder
 *
 * The ladder in `priority.ts` arbitrates **one** variable — which emotion the face is holding
 * — and, through `overlay-channel.ts`, which overlays are up. A mouth modulation is a third
 * quantity, additive at draw time, exactly like an overlay's `FaceBias` and
 * `gesture.ts`'s head offset; neither of those stands on the ladder and neither should. Put
 * speech on it and a talking mouth would be able to **refuse** the model's emotion, which is
 * nonsense: you can be angry and talking at the same time, and that combination is the whole
 * point of the mood table.
 *
 * The channel is nevertheless **single-slot and ranked inside itself**, by the same argument
 * `gesture.ts` uses for gestures: two speeches at once are one speech with different
 * parameters. A second `speakMouth` at a *lower* priority while one is live is refused; at
 * equal or higher it replaces, and the engine glides the amplitude across so the swap is not
 * a click.
 *
 * ## What takes the claim away
 *
 *  - the duration ran out — `tickSpeech` reaps it, so the claim ends even on a frame where
 *    the mouth was never drawn (a scene on screen, `S.showMouth` off);
 *  - `stopMouth()` — barge-in, a stopped TTS, a dismissed reply;
 *  - **the face went to sleep.** `getEmotion()` becoming `SLEEPING` or `SNOOZY` kills the
 *    speech in the same frame, with a hard cut rather than a ramp. This is the one link
 *    between the two channels, it costs one comparison, and it lives on the speech side on
 *    purpose: the sleep rung must not have to know that mouths exist. A sleeping face with a
 *    moving mouth is the mumbling bug in new clothes.
 *
 * A higher rung claiming the *face* mid-sentence does nothing at all, and that is the design:
 * the new emotion's mouth becomes the new carrier and the modulation carries on over it.
 * Sleep is the only exception.
 */

interface SpeakOpts {
  /** 10 … 999999 ms; clamped to exactly that range */
  ms: number;
  speed?: SpeechSpeed;
  mood?: SpeechMood;
  /** priority within the speech channel; defaults to `PRIORITY.reaction` */
  priority?: number;
  /**
   * Who asked, so a stop can be selective.
   *
   * The reply typing path and the TTS path both drive the mouth for the same line — typing
   * starts first with the length it can compute, and TTS replaces it when the audio's real
   * duration is known. Without a tag, the typing path finishing would then stop the *audio's*
   * mouth. An unnamed `stopMouth()` still stops whatever is live, which is what barge-in
   * wants.
   */
  tag?: string;
}

let curPriority = 0;
let curTag = '';

const asleep = (): boolean => {
  const e = getEmotion();
  return e === 'SLEEPING' || e === 'SNOOZY';
};

/**
 * Start (or replace) the speaking mouth. Answers with the duration granted, or 0 if refused.
 *
 * No emotion is claimed, ever. If a caller wants the mood on the whole face it claims the
 * emotion itself through `claimFace` before calling — two assertions, two owners, no hidden
 * coupling.
 */
export function speakMouth(o: SpeakOpts): number {
  // A sleeping face does not talk. Refusing here rather than starting and being reaped a
  // frame later matters: the caller gets 0 and can tell that nothing is happening.
  if (asleep()) return 0;

  const priority = o.priority ?? PRIORITY.reaction;
  if (speechActive() && priority < curPriority) return 0;

  const ms = clampSpeechMs(o.ms);
  curPriority = priority;
  curTag = o.tag ?? '';
  startSpeech({ ms, speed: o.speed ?? 'normal', mood: o.mood ?? 'neutral' });
  return ms;
}

/**
 * Stop the mouth. With no `tag` it stops whatever is live; with one it stops only a claim
 * made under that tag — see `SpeakOpts.tag`.
 */
export function stopMouth(tag?: string): void {
  if (!speechActive()) return;
  if (tag !== undefined && tag !== curTag) return;
  endSpeech();
  curPriority = 0;
  curTag = '';
}

export const mouthSpeaking = (): boolean => speechActive();

/** Which caller owns the live mouth, '' when nobody named itself. For the HUD and harness. */
export const speechOwner = (): string => (speechActive() ? curTag : '');

/** How much is left, ms; 0 when silent. */
export const speechLeft = (now?: number): number => speechRemaining(now);

/**
 * Called once a frame from `core/loop.ts`.
 *
 * It is in the loop rather than in `tickBehaviour` for two reasons: speech is nearer a frame
 * than a behaviour, and `core/loop.ts` was already this feature's file, so the whole feature
 * costs the orchestrator one integration line instead of two.
 */
export function tickSpeech(now: number): void {
  if (!speechActive()) return;

  if (asleep()) {
    // one frame, no ramp
    endSpeech(0);
    curPriority = 0;
    curTag = '';
    return;
  }

  // The reply went away while its mouth was still running — dismissed, superseded, or the
  // tour moved on. The typing path cannot notice this itself: it only runs while the reply
  // is being drawn.
  if (curTag === 'reply' && !app.chatActive) {
    endSpeech();
    curPriority = 0;
    curTag = '';
    return;
  }

  if (speechRemaining(now) <= 0) {
    endSpeech(0);
    curPriority = 0;
    curTag = '';
  }
}

/**
 * The mood and speed an automatic caller should use, from the persistent mood in `affect.ts`.
 *
 * One function, so no automatic caller invents its own mapping — the same reason
 * `pickByMood` exists rather than every rule weighting the pool itself. A companion that says
 * everything with the same mouth is exactly what this feature is for, so replies do take
 * their mood from here rather than defaulting to `neutral`.
 *
 * **`vslow` and `vfast` are never chosen automatically.** They are caricatures, and a
 * caricature that happens by itself is a bug, not a personality.
 */
export function moodFromAffect(): { mood: SpeechMood; speed: SpeechSpeed } {
  const { valence: v, arousal: a } = affect();

  const mood: SpeechMood =
    v < -0.55 ? (a > 0.4 ? 'angry' : 'crying')
      : v < -0.2 ? 'sad'
        : v < 0.2 ? 'neutral'
          : v < 0.45 ? 'smirk'
            : v < 0.7 ? 'smiling'
              : a > 0.6 ? 'laughing' : 'happy';

  const speed: SpeechSpeed = a > 0.7 ? 'fast' : a < 0.15 ? 'slow' : 'normal';
  return { mood, speed };
}
