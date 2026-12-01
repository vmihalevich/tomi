import { app } from '@/app/state';
import { S } from '@/settings/store';
import { listening } from '@/audio/stt';
import { ttsAvailable } from '@/audio/tts';
import { dom } from './dom';

/**
 * How long the face stays aside after the last sign of a conversation: a minute of quiet.
 * Reading a reply and typing an answer takes longer than a reply stays up (`textLife`), and
 * gliding back in between made the head swing to the centre and away again on every turn.
 */
const HOLD_MS = 60_000;

let engaged = false;
let liveAt = 0;

/**
 * A conversation starts when the person does something — types, speaks, sends, answers the
 * onboarding — and stays alive while a reply is on screen or the model is thinking. A line
 * Tomi says on its own starts nothing, so idle chatter never moves the face aside for long.
 */
export function conversing(now: number): boolean {
  // voice-only takes the text off the screen: there is no column to make room for
  if (S.hideText && S.voiceOn && ttsAvailable()) return (engaged = false);
  const asking = app.busy || app.onboarding || listening() || dom.input.value !== '';
  if (asking) engaged = true;
  if (engaged && (asking || app.chatActive)) liveAt = now;
  else if (engaged && now - liveAt > HOLD_MS) engaged = false;
  return engaged;
}
