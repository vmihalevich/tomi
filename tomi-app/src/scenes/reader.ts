import { S, ACC, curFont } from '@/settings/store';
import { C } from '@/config/themes';
import { textInk } from '@/ui/ink';
import { soften } from '@/ui/soft-case';
import { FALLBACK } from '@/config/fonts';
import { t } from '@/i18n';
import { announce } from '@/ui/a11y';
import { showQuick, hideQuick } from '@/ui/quickbar';
import { readerBand } from '@/reading/age';
import type { LibText } from '@/reading/library';
import {
  newRun, tickRun, finishReading, segmentOf, progressOf, answer, outcomeOf, type Run, type RunKind,
} from '@/reading/session';
import {
  readingBase, readingView, recentTextIds, checkDue, skipCheck, applyBreak, finishTrain, finishCheck,
  syncReading, type SessionResult,
} from '@/reading/progress';
import { drawFocusWord } from '@/reading/word-draw';
import type { Token } from '@/reading/tokens';
import { bar, crispLayer, ease, gate, px as legible } from './draw';
import { sceneFace, sceneExpression } from './face-link';
import { noteSceneMoment, noteSceneDone, setSceneProgress } from './signals';
import type { Scene } from './registry';

/**
 * The reading trainer: intro → (speed check) → reading → three questions → result.
 *
 * All the rules live in `src/reading/`; this file draws and routes taps. Reading time is
 * fed from the frame's `dt`, so whenever the scene is not drawn — a reply over the content
 * zone, a hidden tab — the text simply waits.
 */

type Screen = 'loading' | 'intro' | 'read' | 'quiz' | 'result' | 'confirm';

interface Btn {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  primary: boolean;
  fn: () => void;
}

const RD = {
  screen: 'intro' as Screen,
  /** the screen a declined "stop?" returns to */
  back: 'read' as Screen,
  kind: 'train' as RunKind,
  text: null as LibText | null,
  run: null as Run | null,
  offerCheck: false,
  brokeOff: false,
  paused: false,
  /** check: which page is up */
  page: 0,
  /** pacer: eased scroll offset, px */
  scroll: 0,
  /** quiz feedback: the option picked, ms left on screen */
  picked: -1,
  feedback: 0,
  result: null as SessionResult | null,
  btns: [] as Btn[],
  quickShown: false,
};

/** How many pages the check text has at the current font; written by the frame that drew it. */
const PAGE_COUNT = { n: 1 };

/** Set by `openReader` just before the scene is shown; read once by `enter`. */
let pendingKind: RunKind | null = null;

/** Injected by `scenes/index.ts`, which owns `showScene`. */
let goHome: (() => void) | null = null;
export function bindReaderHome(fn: () => void): void {
  goHome = fn;
}

/** Ask for a particular start before `showScene('reader')` — the settings tab's two buttons. */
export function openReader(kind: RunKind): void {
  pendingKind = kind;
}

// ---- layout -------------------------------------------------------------------------------

const TOP = 34;
const BOTTOM = 222;
const X0 = 22;
const WIDTH = 436;

function fontFor(px: number, weight = 600): string {
  const F = curFont();
  return `${F.px ? 400 : weight} ${Math.round(px * (F.px ? 0.74 : 1))}px ${F.f},${FALLBACK}`;
}

/** One line in the reading font, from the shared legible size, shrunk until it fits — never wrapped. */
function fit(c: CanvasRenderingContext2D, s: string, x: number, y: number, maxW: number, weight: number, size: number): void {
  let px = Math.round(legible(size));
  c.font = fontFor(px, weight);
  while (px > 9 && c.measureText(s).width > maxW) c.font = fontFor(--px, weight);
  c.fillText(s, x, y);
}

function caption(c: CanvasRenderingContext2D, s: string, colour: string, y: number, size: number): void {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = colour;
  fit(c, soften(s), 240, y, 440, 500, size);
}

const ink = (a: number): string => C(textInk(), a);

interface Placed {
  x: number;
  y: number;
  w: number;
}

/** Word positions of the whole text, in unscrolled px. Cached per run and font. */
const LAY = { run: null as Run | null, font: '', placed: [] as Placed[], height: 0 };
const LH = 26;

function layout(c: CanvasRenderingContext2D, run: Run): Placed[] {
  const font = fontFor(17, 500);
  if (LAY.run === run && LAY.font === font) return LAY.placed;
  c.font = font;
  c.letterSpacing = '0px';
  const space = c.measureText(' ').width;
  const placed: Placed[] = [];
  let x = 0;
  let y = 0;
  for (const tk of run.tokens) {
    const w = c.measureText(tk.text).width;
    if (x > 0 && x + w > WIDTH) {
      x = 0;
      y += LH;
    }
    placed.push({ x, y, w });
    x += w + space;
    if (tk.pause === 3) {
      x = 0;
      y += LH * 1.5;
    }
  }
  LAY.run = run;
  LAY.font = font;
  LAY.placed = placed;
  LAY.height = y + LH;
  return placed;
}

/** Check pages: the first word index of each page. */
function pages(c: CanvasRenderingContext2D, run: Run): number[] {
  const placed = layout(c, run);
  const out = [0];
  let top = 0;
  for (let i = 0; i < placed.length; i++) {
    if (placed[i].y - top > BOTTOM - TOP - LH) {
      out.push(i);
      top = placed[i].y;
    }
  }
  return out;
}

function wrap(c: CanvasRenderingContext2D, s: string, maxW: number): string[] {
  const words = s.split(/\s+/);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && c.measureText(next).width > maxW) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * A centred paragraph from `top` down to `bottom`, starting at the legible size and shrinking
 * until every line fits: dropping the tail of a sentence reads worse than smaller type.
 */
function para(c: CanvasRenderingContext2D, s: string, top: number, bottom: number, maxW: number, size: number): void {
  let sz = legible(size);
  let lines: string[];
  for (;;) {
    c.font = fontFor(sz, 400);
    lines = wrap(c, s, maxW);
    if (sz <= 9 || top + (lines.length - 1) * sz * 1.4 + sz / 2 <= bottom) break;
    sz -= 0.5;
  }
  lines.forEach((ln, i) => c.fillText(ln, 240, top + i * sz * 1.4));
}

// ---- state changes ------------------------------------------------------------------------

function btn(x: number, y: number, w: number, label: string, fn: () => void, primary = true): Btn {
  return { x, y, w, h: 40, label: soften(label), primary, fn };
}

// hit areas reach past the drawn shapes: at 360 css wide a logical unit is ~0.73 px, and a
// 40-unit button or a 12-unit X is under a fingertip
const exitHit = (x: number, y: number): boolean => x > 412 && y < 56;

function setScreen(s: Screen): void {
  RD.screen = s;
  RD.btns = [];
  if (s !== 'quiz') dropQuick();
  if (s === 'intro') {
    if (RD.offerCheck) {
      RD.btns = RD.kind === 'check'
        ? [btn(150, 178, 180, t('rdCheckGo'), () => begin('check'))]
        : [btn(64, 178, 170, t('rdCheckGo'), () => begin('check')), btn(246, 178, 170, t('rdSkip'), () => {
          skipCheck();
          begin('train');
        }, false)];
    } else {
      RD.btns = [btn(150, 178, 180, t('rdGo'), () => begin('train'))];
    }
  } else if (s === 'result') {
    RD.btns = [btn(64, 198, 170, t('rdAgain'), restart, false), btn(246, 198, 170, t('rdDone'), () => goHome?.())];
  } else if (s === 'confirm') {
    RD.btns = [btn(64, 160, 170, t('rdExitYes'), () => goHome?.(), false), btn(246, 160, 170, t('rdExitNo'), () => {
      setScreen(RD.back);
      if (RD.back === 'quiz') showQuestion();
    })];
  }
}

/** Bumped on every prepare, so a library load that lands after the scene moved on is dropped. */
let ticket = 0;

/** The texts are a lazy chunk: ~30 kB nobody needs before opening the trainer. */
function prepare(kind: RunKind): void {
  const mine = ++ticket;
  RD.kind = kind;
  RD.run = null;
  RD.result = null;
  RD.paused = false;
  setScreen('loading');
  void import('@/reading/library').then((lib) => {
    if (mine !== ticket || RD.screen !== 'loading') return;
    RD.brokeOff = applyBreak();
    RD.offerCheck = kind === 'check' || checkDue();
    RD.text = lib.pickText(lib.textLangFor(S.readLang, S.lang), readerBand().level, recentTextIds());
    setScreen('intro');
    announce(`${RD.text.title}. ${t('rdSpeedLine', { n: readingBase() })}`);
  });
}

function begin(kind: RunKind): void {
  if (!RD.text) return;
  RD.kind = kind;
  RD.run = newRun(kind, kind === 'check' ? 'pacer' : readingView(), RD.text, readingBase());
  RD.page = 0;
  RD.scroll = 0;
  RD.paused = false;
  setScreen('read');
  sceneFace('FOCUSED', { holdMs: 30_000, keep: true });
  announce(RD.text.body);
}

function restart(): void {
  prepare('train');
}

function showQuestion(): void {
  const run = RD.run;
  if (!run || run.phase !== 'quiz') return;
  const q = run.text.questions[run.q];
  RD.picked = -1;
  RD.feedback = 0;
  showQuick(q.options.map((o, i) => ({ l: o, fn: () => pick(i) })));
  RD.quickShown = true;
  announce(`${t('rdQ', { n: run.q + 1, m: run.text.questions.length })}. ${q.q} ${q.options.map((o, i) => `${i + 1}. ${o}`).join('; ')}`);
}

function dropQuick(): void {
  if (!RD.quickShown) return;
  RD.quickShown = false;
  hideQuick();
}

function pick(i: number): void {
  const run = RD.run;
  if (RD.screen !== 'quiz' || !run || RD.feedback > 0 || run.phase !== 'quiz') return;
  const q = run.text.questions[run.q];
  RD.picked = i;
  RD.feedback = 1100;
  dropQuick();
  const right = answer(run, i);
  announce(right ? t('rdRight') : t('rdWrong', { a: q.options[q.answer] }));
  if (!right) noteSceneMoment('mistake');
}

function toQuiz(): void {
  setScreen('quiz');
  sceneFace('CURIOUS', { holdMs: 20_000, keep: true });
  showQuestion();
}

function toResult(): void {
  const run = RD.run;
  if (!run) return;
  const o = outcomeOf(run);
  RD.result = run.kind === 'train' ? finishTrain(o) : finishCheck(o);
  setScreen('result');
  noteSceneDone();
  const c = o.total ? o.correct / o.total : 0;
  if (c >= 0.8) sceneExpression(['up', 'play'], { holdMs: 3200 });
  else if (c < 0.6) sceneFace('HOPEFUL', { holdMs: 3000 });
  else sceneExpression(['calm', 'up'], { holdMs: 2600 });
  if (RD.result.after > RD.result.before) noteSceneMoment('level_up');
  announce(resultLines().join('. '));
}

function resultLines(): string[] {
  const run = RD.run;
  const r = RD.result;
  if (!run || !r) return [];
  const o = outcomeOf(run);
  const out = [
    run.kind === 'train' ? t('rdResTrain', { n: o.wpm }) : t('rdResCheck', { n: o.wpm }),
    t('rdResUnderstood', { k: o.correct, n: o.total }),
  ];
  if (run.kind === 'check' && r.after !== r.before) out.push(t('rdResSet', { n: r.after }));
  else if (r.after > r.before) out.push(t('rdResUp', { from: r.before, to: r.after }));
  else if (r.after < r.before) out.push(t('rdResDown', { from: r.before, to: r.after }));
  else out.push(t('rdResSame', { n: r.after }));
  return out;
}

// ---- drawing ------------------------------------------------------------------------------

function drawBtns(c: CanvasRenderingContext2D): void {
  for (const b of RD.btns) {
    c.fillStyle = b.primary ? C(ACC, 0.2) : ink(0.07);
    c.strokeStyle = b.primary ? C(ACC, 0.55) : ink(0.16);
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(b.x, b.y, b.w, b.h, 14);
    c.fill();
    c.stroke();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = b.primary ? C(ACC, 1) : ink(0.9);
    fit(c, b.label, b.x + b.w / 2, b.y + b.h / 2 + 1, b.w - 20, 600, 15);
  }
}

function drawExit(c: CanvasRenderingContext2D): void {
  c.strokeStyle = ink(0.45);
  c.lineWidth = 2;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(450, 14);
  c.lineTo(462, 26);
  c.moveTo(462, 14);
  c.lineTo(450, 26);
  c.stroke();
}

function drawIntro(c: CanvasRenderingContext2D): void {
  const text = RD.text;
  if (!text) return;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = ink(0.95);
  fit(c, text.title, 240, 52, 420, 600, 24);
  const mode = soften(RD.offerCheck ? t('rdModePacer') : readingView() === 'rsvp' ? t('rdModeRsvp') : t('rdModePacer'));
  c.fillStyle = ink(0.6);
  fit(c, `${mode} · ${t('rdSpeedLine', { n: readingBase() })}`, 240, 84, 420, 500, 14);
  let y = 114;
  if (RD.brokeOff) {
    c.fillStyle = C(ACC, 0.9);
    fit(c, t('rdBreak'), 240, y, 430, 500, 13);
    y += 22;
  }
  if (RD.offerCheck) {
    c.fillStyle = ink(0.72);
    // the buttons start at 178
    para(c, t('rdCheckOffer'), y, 172, 420, 14);
  }
  drawBtns(c);
}

function drawRsvp(c: CanvasRenderingContext2D, run: Run): void {
  const tk: Token | undefined = run.tokens[run.i];
  const sprint = segmentOf(run)?.kind === 'sprint';
  if (tk) {
    drawFocusWord(c, tk, 240, 124, {
      family: `${curFont().f},${FALLBACK}`,
      weight: curFont().px ? 400 : 600,
      px: curFont().px ? 30 : 42,
      maxW: 440,
      fg: ink(RD.paused ? 0.4 : 0.95),
      acc: C(ACC, RD.paused ? 0.5 : 1),
      tick: sprint ? C(ACC, 0.9) : ink(0.28),
    });
  }
}

function drawPage(c: CanvasRenderingContext2D, run: Run, from: number, to: number, scroll: number, hi: number): void {
  const placed = layout(c, run);
  c.font = LAY.font;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.save();
  c.beginPath();
  // starts below the close mark, so a line scrolling out never runs under it
  c.rect(0, TOP - 6, 480, BOTTOM - TOP + 12);
  c.clip();
  for (let i = from; i < to; i++) {
    const p = placed[i];
    const y = TOP + p.y - scroll + LH / 2 - 6;
    if (y < TOP - LH || y > BOTTOM + LH) continue;
    if (i === hi) {
      c.fillStyle = C(ACC, 0.2);
      c.beginPath();
      c.roundRect(X0 + p.x - 4, y - 12, p.w + 8, 24, 8);
      c.fill();
      c.fillStyle = C(ACC, 1);
    } else {
      c.fillStyle = ink(hi < 0 ? 0.92 : i < hi ? 0.78 : 0.45);
    }
    c.fillText(run.tokens[i].text, X0 + p.x, y);
  }
  c.restore();
}

function drawRead(c: CanvasRenderingContext2D, run: Run, dt: number): void {
  if (run.kind === 'check') {
    const pg = pages(c, run);
    const from = pg[RD.page];
    const to = RD.page + 1 < pg.length ? pg[RD.page + 1] : run.tokens.length;
    drawPage(c, run, from, to, layout(c, run)[from]?.y ?? 0, -1);
    const last = RD.page + 1 >= pg.length;
    caption(c, last ? t('rdPageLast') : t('rdPageNext', { n: RD.page + 1, m: pg.length }), ink(0.5), 250, 13);
    return;
  }
  if (run.view === 'rsvp') drawRsvp(c, run);
  else {
    const placed = layout(c, run);
    const cur = placed[run.i];
    const target = Math.max(0, Math.min(LAY.height - (BOTTOM - TOP), (cur?.y ?? 0) - LH * 2));
    RD.scroll += (target - RD.scroll) * ease(dt, 6);
    drawPage(c, run, 0, run.tokens.length, RD.scroll, run.i);
  }
  bar(c, 40, 234, 400, 5, progressOf(run), textInk(), C(ACC, 0.85));
  caption(c, RD.paused ? t('rdPaused') : t('rdTapPause'), ink(RD.paused ? 0.75 : 0.55), 256, 12.5);
}

function drawQuiz(c: CanvasRenderingContext2D, run: Run): void {
  const qi = Math.min(run.q - (RD.feedback > 0 ? 1 : 0), run.text.questions.length - 1);
  const q = run.text.questions[qi];
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = ink(0.5);
  fit(c, soften(t('rdQ', { n: qi + 1, m: run.text.questions.length })), 240, 22, 380, 500, 12.5);
  c.font = fontFor(18, 600);
  c.fillStyle = ink(0.95);
  let y = 52;
  for (const ln of wrap(c, q.q, 430).slice(0, 2)) {
    c.fillText(ln, 240, y);
    y += 24;
  }
  for (let i = 0; i < 3; i++) {
    const oy = 104 + i * 46;
    const right = RD.feedback > 0 && i === q.answer;
    const wrong = RD.feedback > 0 && i === RD.picked && i !== q.answer;
    c.fillStyle = right ? C(ACC, 0.2) : ink(wrong ? 0.03 : 0.07);
    c.strokeStyle = right ? C(ACC, 0.6) : ink(wrong ? 0.08 : 0.16);
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(40, oy, 400, 38, 14);
    c.fill();
    c.stroke();
    c.fillStyle = right ? C(ACC, 1) : ink(wrong ? 0.4 : 0.9);
    fit(c, q.options[i], 240, oy + 20, 380, 500, 15);
  }
}

function drawResult(c: CanvasRenderingContext2D): void {
  const lines = resultLines();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = C(ACC, 1);
  fit(c, lines[0] ?? '', 240, 56, 440, 600, 28);
  c.fillStyle = ink(0.88);
  fit(c, lines[1] ?? '', 240, 98, 420, 500, 17);
  c.fillStyle = ink(0.65);
  para(c, lines[2] ?? '', 130, 192, 430, 14);
  drawBtns(c);
}

function drawConfirm(c: CanvasRenderingContext2D): void {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = ink(0.9);
  c.font = fontFor(17, 500);
  let y = 104;
  for (const ln of wrap(c, t('rdExitQ'), 420)) {
    c.fillText(ln, 240, y);
    y += 24;
  }
  drawBtns(c);
}

// ---- the scene ----------------------------------------------------------------------------

const reader: Scene = {
  id: 'reader',
  kind: 'app',
  // its own close mark asks before it abandons a session
  ownExit: true,
  enter() {
    const kind = pendingKind ?? 'train';
    pendingKind = null;
    prepare(kind);
    void syncReading();
  },
  exit() {
    ticket++;
    dropQuick();
    RD.run = null;
    RD.screen = 'loading';
  },
  // a text being read or a quiz waiting for answers is not a screen to take away
  hold: () => RD.screen === 'read' || RD.screen === 'quiz' || RD.screen === 'confirm',
  tap(x, y) {
    if (x < 0 || x > 480 || y < 0 || y > 270) return;
    if (RD.screen !== 'confirm' && exitHit(x, y)) {
      if (RD.screen === 'read' || RD.screen === 'quiz') {
        RD.back = RD.screen;
        RD.paused = true;
        setScreen('confirm');
      } else goHome?.();
      return;
    }
    const b = RD.btns.find((k) => x >= k.x && x <= k.x + k.w && y >= k.y - 8 && y <= k.y + k.h + 8);
    if (b) {
      b.fn();
      return;
    }
    const run = RD.run;
    if (RD.screen === 'read' && run) {
      if (run.kind === 'check') {
        // the page count is measured by the draw that is on screen right now
        if (RD.page + 1 < PAGE_COUNT.n) RD.page++;
        else {
          finishReading(run);
          toQuiz();
        }
      } else {
        RD.paused = !RD.paused;
        sceneFace(RD.paused ? 'CALM' : 'FOCUSED', { holdMs: 30_000, keep: true });
      }
    } else if (RD.screen === 'quiz' && run && y >= 100 && y <= 244 && x >= 40 && x <= 440) {
      const i = Math.floor((y - 104) / 46);
      if (i >= 0 && i < 3) pick(i);
    }
  },
  draw({ c: grid, now, dt }) {
    // text has to be read here, so the whole screen goes to the crisp layer when there is one
    const c = crispLayer() ?? grid;
    const run = RD.run;
    // a hidden tab hands back one giant dt; reading time must not leap with it
    const ms = Math.min(dt, 0.1) * 1000;

    if (RD.screen === 'read' && run) {
      if (!RD.paused) tickRun(run, ms);
      if (run.kind === 'check') PAGE_COUNT.n = pages(c, run).length;
      setSceneProgress(progressOf(run));
      if (gate('reader-face', now, 25_000) && !RD.paused) sceneFace('FOCUSED', { holdMs: 30_000, keep: true });
      if (run.phase === 'quiz') toQuiz();
    } else if (RD.screen === 'quiz' && run && RD.feedback > 0) {
      RD.feedback -= ms;
      if (RD.feedback <= 0) {
        RD.feedback = 0;
        if (run.phase === 'done') toResult();
        else showQuestion();
      }
    }

    if (RD.screen === 'intro') drawIntro(c);
    else if (RD.screen === 'read' && run) drawRead(c, run, dt);
    else if (RD.screen === 'quiz' && run) drawQuiz(c, run);
    else if (RD.screen === 'result') drawResult(c);
    else if (RD.screen === 'confirm') drawConfirm(c);
    if (RD.screen !== 'confirm') drawExit(c);
  },
};

export const READER_APPS = [reader];
