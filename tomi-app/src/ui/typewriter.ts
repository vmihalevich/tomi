import { S, MAIN, ACC, curFont } from '@/settings/store';
import { C } from '@/config/themes';
import { FALLBACK } from '@/config/fonts';
import { langTag, isRtl } from '@/i18n';
import { speakMouth, stopMouth, moodFromAffect } from '@/behaviour/speech-channel';
import { drawFocusWord } from '@/reading/word-draw';
import type { Token } from '@/reading/tokens';
import { textInk } from './ink';
import { stage } from '@/core/layout';

/**
 * 0 = overlay/bottom block, 1 = split-portrait (top-anchored), 2 = split-landscape
 * (left-anchored), 3 = caption under the centred face (top-anchored, box in `stage`)
 */
export type TextMode = 0 | 1 | 2 | 3;

/** A wrapped line plus where it starts in the full text, so the reveal index stays honest. */
interface Line {
  text: string;
  start: number;
  /**
   * The line's full measured width. Centring needs it on every frame and it only changes
   * when the wrap does, so it is measured once here rather than N times a frame in the
   * draw loop — `measureText` shapes the whole run to answer.
   */
  w: number;
}

/**
 * Kinsoku shori, the short version: Japanese and Chinese never open a line with a closing
 * bracket, a full stop or a sound mark. A break before one of these is pushed onto the
 * previous line instead, which is why a line may run a few pixels past the measure.
 * The Western set is here too: Intl.Segmenter makes "Vova?" two segments, and without it
 * the question mark could open the next line on its own.
 */
const NO_LINE_START = '。、，．・：；？！ー〜」』）】〕》〉”’…ゝゞ々.,!?;:)]}»›%؟،';

const segmenter = ((): Intl.Segmenter | null => {
  // Safari below 16.4 and Firefox below 125 have no Segmenter; the caller falls back
  if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return null;
  try {
    return new Intl.Segmenter(langTag(), { granularity: 'word' });
  } catch {
    return null;
  }
})();

/**
 * Split into the smallest runs a line is allowed to break between.
 *
 * Splitting on spaces alone is fine for every language that has them, and useless for
 * Chinese and Japanese: one reply is a single "word" that the 430px clip rect simply cuts
 * off. Intl.Segmenter knows where those words end; without it, a run too wide to fit is
 * broken per character rather than dropped off the edge.
 */
function pieces(text: string): string[] {
  const runs = text.split(/(\s+)/).filter((s) => s !== '');
  if (!segmenter) return runs;

  const out: string[] = [];
  for (const run of runs) {
    if (/^\s+$/.test(run)) out.push(run);
    else for (const s of segmenter.segment(run)) out.push(s.segment);
  }
  return out;
}

function wrap(c: CanvasRenderingContext2D, text: string, maxW: number): Line[] {
  const lines: Line[] = [];
  let cur = '';
  let start = 0;
  let pos = 0;

  const push = (): void => {
    // the space that caused the break belongs to the line it ended, but not to its width
    const t = cur.replace(/\s+$/, '');
    lines.push({ text: t, start, w: c.measureText(t).width });
  };

  // a run still wider than the whole measure has no break opportunity of its own — an
  // unsegmented CJK reply, or a URL — so it is allowed to break anywhere rather than clip
  const parts: string[] = [];
  for (const p of pieces(text)) {
    if (/^\s+$/.test(p) || c.measureText(p).width <= maxW) parts.push(p);
    else parts.push(...Array.from(p));
  }

  for (const p of parts) {
    const space = /^\s+$/.test(p);
    if (!cur) {
      // a wrapped line never opens with the whitespace that wrapped it
      if (space) {
        pos += p.length;
        continue;
      }
      start = pos;
      cur = p;
    } else if (!space && !NO_LINE_START.includes(p[0]) && c.measureText(cur + p).width > maxW) {
      push();
      cur = p;
      start = pos;
    } else {
      cur += p;
    }
    pos += p.length;
  }
  if (cur) push();

  return lines.length ? lines : [{ text: '', start: 0, w: 0 }];
}

/**
 * Wrapping runs on every frame for the same string, and Segmenter is not cheap — one
 * measured layout is reused until the text, the measure or the font actually changes.
 *
 * The three parts of the key are compared separately rather than joined into one string.
 * A template literal here allocated a fresh copy of the entire reply on every frame, purely
 * to discover that nothing had changed; a reply is up to 500 characters and this runs for as
 * long as one is on screen. The font comes from the caller, which built it a
 * moment ago, instead of being read back off the context — reading `c.font` hands back a
 * normalised copy, which is another string a frame.
 */
let cFont = '';
let cMaxW = -1;
let cText = '';
let cacheLines: Line[] = [];

function wrapText(
  c: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  font: string,
): Line[] {
  if (text !== cText || maxW !== cMaxW || font !== cFont) {
    cText = text;
    cMaxW = maxW;
    cFont = font;
    cacheLines = wrap(c, text, maxW);
  }
  return cacheLines;
}

/**
 * Arabic reshapes as it goes: revealing one character at a time makes every letter already
 * on screen change form each frame, which reads as a flicker rather than as typing. Whole
 * words are revealed instead, so the shaping of what is visible is final.
 */
function snapToWord(s: string, n: number): number {
  if (n >= s.length) return s.length;
  const i = s.lastIndexOf(' ', n);
  return i < 0 ? 0 : i;
}

// ---- the mouth that goes with a typed reply ------------------------------------------

/** Milliseconds a character takes to appear while a reply is typed out. */
export const TYPE_MS = 24;

/** How long typing `full` takes — the one number both the reveal and the mouth use. */
export const typeMs = (full: string): number => full.length * TYPE_MS;

let seenText = '';
let seenDone = false;

/**
 * Move the mouth for as long as the reply is being revealed, typed or word by word.
 *
 * This is the caller that makes the feature visible to most people: the voice is off by
 * default, so without it the mouth would only move for the minority who turned TTS on. It is
 * also the mouth for the local proactive phrases and the onboarding questions — all of them
 * arrive through `showAnswer`.
 *
 * `ms` is the reveal's own duration from `ui/reply.ts`, and the stop is exact either way: the
 * mouth closes on the frame the reveal reaches the end. It does not run in voice-only mode
 * (no context reaches this file there, and TTS owns the mouth with a real duration), and it
 * does not fight the audio path: the claim is tagged `reply`, so a TTS claim replaces it.
 * Sleep-talk is refused by the channel itself, because a sleeping face does not move its mouth.
 */
function replyMouth(full: string, done: boolean, ms: number): void {
  if (full !== seenText || (seenDone && !done)) {
    seenText = full;
    seenDone = false;
    if (full.length > 0) speakMouth({ ms, ...moodFromAffect(), tag: 'reply' });
    return;
  }
  if (!seenDone && done) {
    seenDone = true;
    stopMouth('reply');
  }
}

/** Reply typography; the size alone is a setting (`txtScale`). */
const TXT_WEIGHT = 600;
const LINE_SP = 1.25;
/** halo strength, 0..1 */
const TXT_GLOW = 0.15;

/** Size of reply text for the chosen font and scale; 1.1 rebases the default size. */
const replyScale = (): number => (curFont().px ? 0.74 : 1) * S.txtScale * 1.1;

/** A caption keeps one size; the other modes set a short reply large and a long one small. */
const bodySize = (full: string, cap: boolean): number =>
  (cap ? 26 : full.length <= 18 ? 42 : full.length > 90 ? 21 : 26) * replyScale();

const replyFont = (fh: number): string => {
  const F = curFont();
  return `${F.px ? 400 : TXT_WEIGHT} ${fh}px ${F.f},${FALLBACK}`;
};

let scratch: CanvasRenderingContext2D | null = null;

/** a longer line is a reply to read, not a caption */
const CAPTION_LINES = 3;

/**
 * Height `full` takes as a caption wrapped at `w` content-logical units, exactly as
 * `renderTyped` will wrap it; Infinity past `CAPTION_LINES`. Asked once per reply, on a
 * scratch context, so the draw path's one-entry wrap cache is left alone.
 */
export function captionHeight(full: string, w: number, word: boolean): number {
  if (word) return 42 * replyScale() * 1.4;
  scratch ??= document.createElement('canvas').getContext('2d');
  if (!scratch) return Infinity;
  const fh = bodySize(full, true);
  scratch.font = replyFont(fh);
  const n = wrap(scratch, full, w).length;
  return n > CAPTION_LINES ? Infinity : n * fh * LINE_SP + 8;
}

/**
 * A reply shown one word at a time: the word on its fixation letter, where a short typed
 * reply would sit. `ms` is the whole reveal, for the mouth.
 */
export function renderWord(
  c: CanvasRenderingContext2D,
  full: string,
  word: Token,
  ms: number,
  mode: TextMode,
): void {
  replyMouth(full, false, ms);
  const F = curFont();
  const px = 42 * replyScale();
  const y = mode === 3 ? px * 0.7 : mode === 2 ? Math.min(135, stage.colBottom - px * 0.7) : mode === 1 ? 60 : 196;
  stage.textBottom = y + px * 0.7;
  drawFocusWord(c, word, 240, y, {
    family: `${F.f},${FALLBACK}`,
    weight: F.px ? 400 : TXT_WEIGHT,
    px,
    maxW: mode === 3 ? stage.capW : 440,
    fg: C(textInk(), 1),
    acc: C(ACC, 1),
    tick: C(textInk(), 0.3),
    outline: true,
  });
}

/**
 * Draws `full` revealed up to `ch` characters, with a blinking caret. `quiet` draws without
 * driving the mouth: the text is only being shown again, not said.
 *
 * Layout is computed from the FULL text, not the revealed prefix — otherwise every new
 * character would re-wrap and re-centre the block and the text would jitter as it types.
 */
export function renderTyped(
  c: CanvasRenderingContext2D,
  full: string,
  ch: number,
  now: number,
  active: boolean,
  mode: TextMode,
  quiet = false,
): void {
  if (!quiet) replyMouth(full, ch >= full.length, typeMs(full));

  const cap = mode === 3;
  const fh = bodySize(full, cap);
  const lh = fh * LINE_SP;
  const rtl = isRtl();
  const measure = cap ? stage.capW : 430;

  const font = replyFont(fh);
  c.font = font;
  c.textAlign = rtl ? 'right' : 'left';
  c.direction = rtl ? 'rtl' : 'ltr';
  c.textBaseline = 'middle';
  c.letterSpacing = '0px';

  const lines = wrapText(c, full, measure, font);
  let y0: number;
  let leftAlign = false;
  if (cap) {
    y0 = 4 + fh * 0.6;
  } else if (mode === 2) {
    // centred in the part of the frame the text may use; a block taller than that starts at
    // its top and autoscrolls, instead of starting above the clip
    y0 = Math.max(4 + fh * 0.6, (4 + stage.colBottom) / 2 - ((lines.length - 1) * lh) / 2);
    leftAlign = true;
  } else if (mode === 1) {
    y0 = 26 + fh * 0.6;
  } else {
    y0 = full.length <= 18 ? 196 : lines.length > 2 ? 150 : 170;
  }

  // autoscroll: keep the line currently being typed inside the zone
  const availTop = mode === 1 ? 12 : mode === 2 || cap ? 4 : 130;
  const availBottom = cap ? stage.capH - 4 : mode === 2 ? stage.colBottom : 264;
  stage.textBottom = Math.min(availBottom, y0 + (lines.length - 1) * lh + fh * 0.6);
  let curLine = 0;
  for (let i = 0; i < lines.length; i++) if (ch >= lines[i].start) curLine = i;
  const visLines = Math.max(1, Math.floor((availBottom - y0) / lh) + 1);
  const shift = Math.max(0, curLine - visLines + 1) * lh;

  const clipTop = availTop - 14;
  const clipBot = availBottom + 16;
  c.save();
  c.beginPath();
  if (cap) c.rect(240 - measure / 2 - 30, clipTop, measure + 60, clipBot - clipTop);
  else c.rect(-30, clipTop, 540, clipBot - clipTop);
  c.clip();
  // The dark outline carries legibility; the halo stays faint, because a strong one smears the
  // strokes into a bloomed face behind them.
  const glow = TXT_GLOW;
  c.lineJoin = 'round';
  c.lineWidth = Math.max(2, fh * 0.16);
  c.strokeStyle = 'rgba(0,0,0,0.85)';
  c.fillStyle = C(textInk(), 1);
  c.shadowColor = C(MAIN, 0.7 * glow);

  const caretW = Math.max(2, fh * 0.22);
  // Anything this far outside the clip cannot reach it: a glyph box runs about `fh` either
  // side of a middle baseline and the glow spreads ≤12 logical px, so 1.5×fh plus 30 is
  // slack, not a limit. A long autoscrolled reply pushes most of its lines out of the zone
  // and each one was still being shaped, filled and blurred for the clip to throw away.
  const margin = fh * 1.5 + 30;
  let curX = 0;
  let curY = y0;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const x0 = leftAlign ? 16 : 240 - ln.w / 2; // left edge of the line box
    const y = y0 + i * lh - shift;
    // right-aligning RTL pins the text to the edge it actually starts from
    const anchor = rtl ? x0 + ln.w : x0;

    let typed = Math.max(0, Math.min(ln.text.length, ch - ln.start));
    if (rtl) typed = snapToWord(ln.text, typed);

    const shown = ln.text.slice(0, typed);
    // only the line the caret sits on needs its revealed prefix measured; every earlier
    // line was measured too and then had its answer overwritten by the next one
    if (i === curLine && ch >= ln.start) {
      const sw = c.measureText(shown).width;
      curX = rtl ? anchor - sw - caretW - 4 : x0 + sw;
      curY = y;
    }
    if (typed > 0 && y > clipTop - margin && y < clipBot + margin) {
      c.shadowBlur = 0;
      c.strokeText(shown, anchor, y);
      c.shadowBlur = glow > 0 ? 4 + 8 * glow : 0;
      c.fillText(shown, anchor, y);
    }
  }

  c.shadowBlur = 0;
  if (active && now % 1060 < 560) {
    c.fillStyle = C(MAIN, 0.95);
    c.fillRect(rtl ? curX : curX + 4, curY - fh * 0.58, caretW, fh);
  }
  c.restore();
}
