import { app } from '@/app/state';
import { getEmotion } from '@/face/state';
import type { ApiError } from '@/ai/backend';
import { startCapture, stopCapture } from './capture';
import { startSR, stopSR } from './webspeech';
import { transcribeInOrder } from './stt-server';
import { stopAudio, ttsEngine } from './tts';

/**
 * Free first, paid only where free failed.
 *
 * The browser recogniser listens for nothing; our own capture records the same speech in
 * parallel and keeps the WAV. When the browser returns something confident, that is the
 * answer and the recording is thrown away unheard — no request, no cost. When it returns
 * an unsure reading, or nothing at all for speech the endpointer definitely detected, the
 * kept WAV goes to the server, which reads it properly.
 *
 * The payoff is that the paid transcription is spent on exactly the utterances that need
 * it: the mumbled one, the one over music, the one in the wrong accent.
 *
 * Two things this deliberately does not do. It does not pay for a second opinion on a
 * confident reading, because the browser is right most of the time and checking everything
 * would cost more than simply using the server throughout. And it does not ask a model to
 * "clean up" the transcript — that is a second call, a second delay and a second chance to
 * change the meaning. Instead the reply prompt is told the text came from speech and may
 * contain mishearings, which costs nothing and happens inside the answer the user is
 * already waiting for.
 */

/**
 * Below this the browser is telling us it guessed. A confidence of exactly 0 means the
 * engine had no opinion (Safari mostly, and Chrome for some locales) — treating that as
 * failure would send every single utterance to the server and defeat the point.
 */
const CONFIDENT = 0.6;
/** how long a finished recording waits for the browser to say anything about it */
const HEARD_MS = 1500;
/** how long an unsure reading waits for the recording of itself to finish */
const SEGMENT_MS = 1200;

type OnText = (text: string) => void;
type OnErr = (e: ApiError) => void;

/** a finished recording, still hoping the browser will make it unnecessary */
let held: { wav: Blob; timer: ReturnType<typeof setTimeout> } | null = null;
/** the browser read something badly and wants the recording of it, once it arrives */
let wanted: ReturnType<typeof setTimeout> | null = null;

function dropHeld(): Blob | null {
  if (!held) return null;
  clearTimeout(held.timer);
  const { wav } = held;
  held = null;
  return wav;
}

function dropWanted(): boolean {
  if (!wanted) return false;
  clearTimeout(wanted);
  wanted = null;
  return true;
}

export function startHybrid(onText: OnText, onErr?: OnErr, onPartial?: OnText): boolean {
  const listening = startSR((heard) => {
    const unsure = heard.confidence > 0 && heard.confidence < CONFIDENT;
    const wav = dropHeld();

    if (!unsure) {
      dropWanted();
      onText(heard.text);
      return;
    }
    if (wav) {
      transcribeInOrder(wav, onText, onErr);
      return;
    }
    // the recogniser got there first — hold the unsure text just long enough for the
    // endpointer to finish the same utterance, then settle for it
    dropWanted();
    wanted = setTimeout(() => {
      wanted = null;
      onText(heard.text);
    }, SEGMENT_MS);
  }, onPartial);

  if (!listening) return false;

  // A microphone the capture cannot open is not fatal here: the browser recogniser has its
  // own, and hybrid simply degrades to the free path it is built on.
  void startCapture({
    // over the system synthesiser the capture would only record Tomi itself, paid for at the
    // server; the recogniser's partials still catch a real barge-in
    gate: () => getEmotion() !== 'SLEEPING' && !(app.speaking && ttsEngine() === 'browser'),
    // barge-in: the browser recogniser's partials do it (audio/stt.ts), echo-checked; a VAD
    // edge alone cannot tell the person from the system synthesiser leaking into the mic
    onSpeechStart: () => {
      if (app.speaking && ttsEngine() !== 'browser') stopAudio();
    },
    onSegment: (wav) => {
      if (dropWanted()) {
        transcribeInOrder(wav, onText, onErr);
        return;
      }
      dropHeld();
      held = {
        wav,
        timer: setTimeout(() => {
          // the browser said nothing at all about speech we definitely recorded
          held = null;
          transcribeInOrder(wav, onText, onErr);
        }, HEARD_MS),
      };
    },
  });

  return true;
}

export function stopHybrid(): void {
  stopSR();
  stopCapture();
  dropHeld();
  dropWanted();
}
