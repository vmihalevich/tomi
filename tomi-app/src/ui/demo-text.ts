import { selectEmotion } from '@/core/loop';
import { renderTyped, type TextMode } from './typewriter';

/** Canned lines for the TEXT DEMO scene — used to eyeball typography without burning tokens. */
export const PHRASES = [
  { t: "Hi! I'm Tomi.", e: 'HAPPY' },
  { t: 'I live inside a pixel grid. And I love it here!', e: 'LOVE' },
  { t: 'Hmm… interesting question. Let me think.', e: 'THINKING' },
  { t: 'Whoa! Did you see that?!', e: 'SURPRISED' },
  { t: 'If you stare at pixels long enough, they start staring back.', e: 'SMUG' },
  { t: 'Oops… I mixed up the timezones. Again.', e: 'SHY' },
  { t: "Okay, I'm off to sleep. Wake me if it's important…", e: 'SLEEPING' },
];

const TW = { i: 0, ch: 0, t: 0, phase: 'type' as 'type' | 'hold' | 'pause' };

export function resetDemo(now = performance.now()): void {
  TW.i = 0;
  TW.ch = 0;
  TW.t = now;
  TW.phase = 'type';
  selectEmotion(PHRASES[0].e);
}

export function drawDemo(c: CanvasRenderingContext2D | null, now: number, mode: TextMode): void {
  const full = PHRASES[TW.i].t;

  if (TW.phase === 'type') {
    TW.ch = Math.min(full.length, ((now - TW.t) / 26) | 0);
    if (TW.ch >= full.length) {
      TW.phase = 'hold';
      TW.t = now;
    }
  } else if (TW.phase === 'hold' && now - TW.t > 1600 + full.length * 26) {
    TW.phase = 'pause';
    TW.t = now;
  } else if (TW.phase === 'pause' && now - TW.t > 420) {
    TW.i = (TW.i + 1) % PHRASES.length;
    TW.t = now;
    TW.ch = 0;
    TW.phase = 'type';
    selectEmotion(PHRASES[TW.i].e);
  }

  if (c) renderTyped(c, full, TW.ch, now, TW.phase !== 'pause', mode);
}
