import type { OverlayId } from '@/face/overlay-types';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface EmotionCue {
  name: string;
  /** 0 = hold until the next command, 1..999 = seconds */
  sec: number;
}

/** The model's reply after validation. Everything unrecognised is dropped, not trusted. */
export interface Reply {
  text: string;
  emotions: EmotionCue[];
  /**
   * Surface elements to wear on top of the emotions — a hand gesture, glasses, weather.
   * Already resolved against the slot rules, so nothing here conflicts with anything else
   * here. Empty means "nothing extra", which is different from "leave what is on": an
   * explicit empty set clears the layer.
   */
  overlays: OverlayId[];
  /** a named scripted act, if the model asked for one instead of a static combination */
  act: string | null;
  scene: string | null;
  sound: string | null;
  settings: Record<string, unknown> | null;
  remember: string | null;
  /** short answers the model offers as buttons; tapping one sends it as the user's line */
  choices: string[];
  /** the model's guess at the instant reaction the user's next message will want */
  next: string | null;
}
