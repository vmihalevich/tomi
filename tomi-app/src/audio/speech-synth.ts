import { S } from '@/settings/store';
import { app } from '@/app/state';
import { langTag } from '@/i18n';
import { estimateSpeechMs } from '@/face/speech-shape';
import { speakMouth, stopMouth, moodFromAffect } from '@/behaviour/speech-channel';
import { affect } from '@/behaviour/affect';

/**
 * The voice that costs nothing: the synthesiser already installed in the browser.
 *
 * It is nobody's favourite — the voices range from decent (macOS, modern Android) to
 * openly robotic (older Windows) — but it needs no account, no server, no key and no
 * credits, and it works offline. For a companion that mostly says short lines, that trade
 * is worth offering, and it is now the default: spending a user's balance on speech should
 * be something they chose, not something that happened.
 *
 * Two long-standing quirks of the API are worked around here rather than in the caller:
 * the voice list arrives asynchronously (and is empty on the first call in Chrome), and
 * Chrome silently cuts off any utterance running longer than about fifteen seconds.
 */

export const synthSupported = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window;

let cache: SpeechSynthesisVoice[] = [];
const listeners = new Set<() => void>();

function refresh(): void {
  if (!synthSupported()) return;
  const next = speechSynthesis.getVoices();
  if (next.length === cache.length) return;
  cache = next;
  for (const fn of listeners) fn();
}

if (synthSupported()) {
  refresh();
  // Chrome populates the list asynchronously; Safari fires this too, and firing twice is
  // harmless because `refresh` bails when nothing changed
  speechSynthesis.addEventListener('voiceschanged', refresh);
}

/** Notified when the voice list finally arrives — the settings panel redraws on it. */
export function onVoices(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Voices worth offering for the current interface language.
 *
 * Region is matched loosely: a user reading the Portuguese interface should see pt-BR as
 * well as pt-PT, and refusing to offer en-GB to someone whose tag says en-US would leave
 * most Windows installs with an empty list.
 */
export function voicesForLang(): SpeechSynthesisVoice[] {
  refresh();
  const code = langTag().slice(0, 2).toLowerCase();
  return cache.filter((v) => v.lang.replace('_', '-').slice(0, 2).toLowerCase() === code);
}

export function chooseVoice(): SpeechSynthesisVoice | null {
  const usable = voicesForLang();
  if (!usable.length) return null;
  const saved = usable.find((v) => v.voiceURI === S.voices.browser);
  if (saved) return saved;
  // exact tag first (pt-BR over pt-PT for a Brazilian tag), then whatever the platform
  // marked as its own default for the language
  const tag = langTag().toLowerCase();
  const exact = usable.filter((v) => v.lang.replace('_', '-').toLowerCase() === tag);
  // Chrome's own voices sound better than the installed ones but are synthesised online
  const online = navigator.onLine ? exact.find((v) => v.name.startsWith('Google')) : undefined;
  return (
    online ??
    exact[0] ??
    usable.find((v) => v.default) ??
    usable[0]
  );
}

let speaking: SpeechSynthesisUtterance | null = null;
let keepAlive: ReturnType<typeof setInterval> | null = null;

export function stopLocal(): void {
  if (keepAlive) {
    clearInterval(keepAlive);
    keepAlive = null;
  }
  speaking = null;
  if (!synthSupported()) return;
  try {
    speechSynthesis.cancel();
  } catch {
    /* nothing was speaking */
  }
}

/** Resolves when the line has been spoken; rejects only if the synthesiser refused it. */
export function speakLocal(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!synthSupported()) {
      reject(new Error('speech synthesis unavailable'));
      return;
    }

    stopLocal();
    const u = new SpeechSynthesisUtterance(text);
    const voice = chooseVoice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? langTag();
    // a companion reads a shade faster than the neutral default, which drags; the mood bends
    // pitch and pace a little — brighter and quicker when glad, lower and slower when low
    const { valence: v, arousal: a } = affect();
    u.rate = Math.min(1.2, Math.max(0.92, 1.02 + 0.12 * a + (v < -0.3 ? -0.06 : 0)));
    u.pitch = Math.min(1.15, Math.max(0.88, 1 + 0.12 * v));

    const done = (): void => {
      // Superseded by a newer line, or cancelled. It must still settle: the caller awaits
      // this promise, so returning silently left one pending forever per barge-in, holding
      // its closure and utterance. `onerror` already resolves for the cancel case, so this
      // is the same contract, not a new one.
      if (speaking !== u) {
        resolve();
        return;
      }
      stopLocal();
      app.speaking = false;
      stopMouth('tts');
      resolve();
    };

    u.onend = done;
    u.onerror = (e) => {
      if (speaking !== u) return;
      stopLocal();
      app.speaking = false;
      stopMouth('tts');
      // an utterance cancelled by barge-in reports as an error; that is not a failure
      if (e.error === 'canceled' || e.error === 'interrupted') resolve();
      else reject(new Error(e.error || 'speech synthesis failed'));
    };

    /*
     * The mouth moves for as long as the line is likely to take.
     *
     * `SpeechSynthesisUtterance` reports no duration at any point in its life — there is no
     * `duration`, and `boundary` events are unreliable across engines and absent in several —
     * so the length comes from `estimateSpeechMs`, the same fallback the audio path uses. It is
     * started on `onstart` and not before `speak()`: the queue can hold an utterance for a
     * moment, and a mouth moving before the voice does is worse than one starting a beat late.
     */
    u.onstart = () => {
      if (speaking !== u) return;
      speakMouth({ ms: estimateSpeechMs(text), ...moodFromAffect(), tag: 'tts' });
    };

    speaking = u;
    app.speaking = true;
    speechSynthesis.speak(u);

    // Chrome drops an utterance after ~15 s of speech unless the queue is nudged. Pausing
    // and resuming immediately is the only nudge that reliably works, and it is inaudible.
    keepAlive = setInterval(() => {
      if (!speechSynthesis.speaking) return;
      speechSynthesis.pause();
      speechSynthesis.resume();
    }, 9000);
  });
}
