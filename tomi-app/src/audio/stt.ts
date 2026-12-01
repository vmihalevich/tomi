import { S } from '@/settings/store';
import { app } from '@/app/state';
import { getEmotion } from '@/face/state';
import { ApiError, signedIn } from '@/ai/backend';
import { startCapture, stopCapture } from './capture';
import { srSupported, startSR, stopSR, setSRFail } from './webspeech';
import { transcribeInOrder } from './stt-server';
import { startHybrid, stopHybrid } from './stt-hybrid';
import { stopAudio, ttsEngine } from './tts';
import { isEcho } from './echo';
import { allowed, onRevoke } from '@/platform/senses';

/**
 * Three ways to hear.
 *
 * `browser` is Web Speech: free and low-latency, Chrome and Safari only, and the audio
 * goes to whoever made the browser. `server` records locally, detects speech itself
 * (capture.ts) and sends finished utterances to /api/stt — it works in every browser with
 * a microphone and is billed like every other paid call. `hybrid` runs both and pays only
 * for the utterances the free one could not read; see stt-hybrid.ts.
 *
 * `auto` prefers the free one where it exists. Anything that spends the balance is a
 * deliberate choice, never a default.
 */

type Engine = 'browser' | 'server' | 'hybrid';

function pickEngine(): Engine | null {
  const browserOk = srSupported();
  const serverOk = S.useBackend && signedIn();
  if (S.sttEngine === 'browser') return browserOk ? 'browser' : null;
  if (S.sttEngine === 'server') return serverOk ? 'server' : null;
  if (S.sttEngine === 'hybrid') return browserOk && serverOk ? 'hybrid' : browserOk ? 'browser' : null;
  return browserOk ? 'browser' : serverOk ? 'server' : null;
}

export const sttSupported = (): boolean => pickEngine() !== null;

let engine: Engine | null = null;

export const listening = (): boolean => engine !== null;

onRevoke('mic', () => stopRec());

/**
 * The browser recogniser can fail after it has already started — a refused microphone is
 * reported asynchronously — and both `browser` and `hybrid` hear through it. Without this
 * the engine stays "on" and the interface keeps listening to a microphone nobody granted.
 */
function srFailed(onErr?: (e: ApiError) => void): () => void {
  return () => {
    stopRec();
    // 'mic-denied' is the only microphone message the interface has, so both fatal reasons
    // land on it; a refused microphone is by far the common one
    onErr?.(new ApiError('mic-denied', 0));
  };
}

/**
 * The bot's own voice is not the person talking; anything else said over it is a barge-in.
 * A file voice is echo-cancelled at the microphone, the system synthesiser is not — so with
 * the synthesiser only a transcript that is not an echo may interrupt it.
 */
function guard(onText: (text: string) => void): (text: string) => void {
  return (text) => {
    if (isEcho(text)) return;
    if (app.speaking) stopAudio();
    onText(text);
  };
}

const vadBargeIn = (): void => {
  if (app.speaking && ttsEngine() !== 'browser') stopAudio();
};

/** Returns false if no engine can run here, so the caller can surface a message. */
export function startRec(
  onHeard: (text: string) => void,
  onErr?: (e: ApiError) => void,
  onPartial?: (text: string) => void,
): boolean {
  if (engine) return true;
  if (!allowed('mic')) return false;
  const pick = pickEngine();
  if (!pick) return false;
  const onText = guard(onHeard);
  const partial = (text: string): void => {
    if (isEcho(text, { partial: true })) return;
    // two words is a person, one may be a cough the recogniser guessed at
    if (app.speaking && text.split(/\s+/).length >= 2) stopAudio();
    onPartial?.(text);
  };

  if (pick === 'hybrid') {
    setSRFail(srFailed(onErr));
    if (!startHybrid(onText, onErr, partial)) {
      setSRFail(null);
      return false;
    }
    engine = 'hybrid';
    return true;
  }

  if (pick === 'server') {
    engine = 'server';
    void startCapture({
      // asleep means asleep: nothing is recorded, nothing is billed, and speaking to a
      // sleeping bot does not wake it — tapping does
      gate: () => getEmotion() !== 'SLEEPING',
      onSpeechStart: vadBargeIn,
      onSegment: (wav) => transcribeInOrder(wav, onText, onErr),
    }).then((ok) => {
      if (!ok) {
        engine = null;
        onErr?.(new ApiError('mic-denied', 0));
      }
    });
    return true;
  }

  setSRFail(srFailed(onErr));
  if (!startSR((heard) => onText(heard.text), partial)) {
    setSRFail(null);
    return false;
  }
  engine = 'browser';
  return true;
}

export function stopRec(): void {
  const was = engine;
  engine = null;
  setSRFail(null);
  if (was === 'hybrid') {
    stopHybrid();
    return;
  }
  stopCapture();
  stopSR();
}
