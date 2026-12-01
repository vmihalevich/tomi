import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { playSnd } from '@/audio/sounds';
import { app } from '@/app/state';
import { caption, fitText, font, px, rndInt, label } from './draw';
import { t, type TKey } from '@/i18n';
import { sceneFace, sceneExpression } from './face-link';
import { noteSceneMoment } from './signals';
import type { Scene } from './registry';

/**
 * The two games that were here, both now actually games.
 *
 * `snake` was registered as a game and played itself: a greedy autopilot the person could
 * not influence in any way, which is a screensaver with a scoreboard. `ttt` was playable but
 * had no memory of the last round, no difficulty and one canned line per outcome, so the
 * fourth match was identical to the first.
 *
 * Both now go through `scenes/face-link.ts` instead of writing the face directly, and both
 * report their outcomes to `scenes/signals.ts` — which is the piece that lets the behaviour
 * layer know it just lost, without any of this knowing the behaviour layer exists.
 */

const BEST_KEY = 'tomi.snake.best';

function loadBest(): number {
  try {
    return Number(localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    return 0;
  }
}

function saveBest(n: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(n));
  } catch {
    /* private mode: the score is still on screen, it just will not outlive the tab */
  }
}

// ---- snake ----
type Cell = [number, number];

const SN = {
  /**
   * 30x15 at 15px, inset asymmetrically.
   *
   * A 16-row board ended at y 261 and the score row sits just below it, so the footer text
   * was drawn straight through the board's own border. The playfield lost one row and gained
   * a legible footer.
   */
  cols: 30,
  rows: 15,
  cell: 15,
  offX: 15,
  offY: 8,
  snake: [] as Cell[],
  dir: [1, 0] as Cell,
  food: [0, 0] as Cell,
  last: 0,
  /** ms per step; falls as the snake grows */
  interval: 130,
  /** false until the first tap: the autopilot is the demo, not the game */
  manual: false,
  lastTap: 0,
  score: 0,
  best: 0,
  /** timestamp of the crash, so the wreck is visible before the restart */
  deadAt: 0,
  /** eaten since the last restart, for the "getting somewhere" milestones */
  milestone: 0,
};

// the top-right cells sit under the close chip: an apple there could not be seen or tapped for
const underChip = (x: number, y: number): boolean => x >= SN.cols - 2 && y <= 1;

function snakePlaceFood(): void {
  do {
    SN.food = [rndInt(SN.cols), rndInt(SN.rows)];
  } while (underChip(SN.food[0], SN.food[1]) || SN.snake.some((p) => p[0] === SN.food[0] && p[1] === SN.food[1]));
}

const KEY_DIR: Record<string, Cell> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
};

function snakeReset(): void {
  SN.snake = [[8, 7], [7, 7], [6, 7]];
  SN.dir = [1, 0];
  SN.score = 0;
  SN.interval = 130;
  SN.deadAt = 0;
  SN.milestone = 0;
  snakePlaceFood();
}

function snakeEnter(): void {
  SN.best = loadBest();
  SN.manual = false;
  SN.lastTap = 0;
  snakeReset();
}

/** The greedy autopilot, kept as the attract mode it always really was. */
function snakeAuto(): Cell | null {
  const h = SN.snake[0];
  const f = SN.food;
  let best: { m: Cell; dist: number } | null = null;
  for (const m of MOVES) {
    if (m[0] === -SN.dir[0] && m[1] === -SN.dir[1]) continue; // no reversing into itself
    const nx = h[0] + m[0];
    const ny = h[1] + m[1];
    const eats = nx === f[0] && ny === f[1];
    // the tail vacates unless we grow, so the cell behind it is legal this step
    const tail = eats ? 0 : 1;
    if (nx < 0 || ny < 0 || nx >= SN.cols || ny >= SN.rows) continue;
    let hit = false;
    for (let i = 0; i < SN.snake.length - tail; i++) {
      if (SN.snake[i][0] === nx && SN.snake[i][1] === ny) {
        hit = true;
        break;
      }
    }
    if (hit) continue;
    const dist = Math.abs(f[0] - nx) + Math.abs(f[1] - ny);
    if (!best || dist < best.dist) best = { m, dist };
  }
  return best?.m ?? null;
}

const MOVES: readonly Cell[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function snakeDie(): void {
  SN.deadAt = performance.now();
  if (!SN.manual) return; // the autopilot dying is not the person's defeat
  playSnd('hurt');
  noteSceneMoment('loss');
  sceneExpression(['down', 'fail'], { holdMs: 2400, overlays: ['sweatdrop'] });
}

function snakeStep(): void {
  if (SN.deadAt) return;

  if (!SN.manual) {
    const m = snakeAuto();
    if (!m) {
      snakeDie();
      return;
    }
    SN.dir = m;
  }

  const h = SN.snake[0];
  const nx = h[0] + SN.dir[0];
  const ny = h[1] + SN.dir[1];
  const eats = nx === SN.food[0] && ny === SN.food[1];

  if (nx < 0 || ny < 0 || nx >= SN.cols || ny >= SN.rows) {
    snakeDie();
    return;
  }
  for (let i = 0; i < SN.snake.length - (eats ? 0 : 1); i++) {
    if (SN.snake[i][0] === nx && SN.snake[i][1] === ny) {
      snakeDie();
      return;
    }
  }

  SN.snake.unshift([nx, ny]);
  if (eats) {
    snakePlaceFood();
    SN.score++;
    // the pace picks up, but never past the point where a tap cannot land in time
    SN.interval = Math.max(62, 130 - SN.score * 3.5);
    if (SN.manual) {
      playSnd('laugh');
      if (SN.score > SN.best) {
        SN.best = SN.score;
        saveBest(SN.best);
      }
      // a face every five, not every apple: constant celebration is no celebration
      if (SN.score - SN.milestone >= 5) {
        SN.milestone = SN.score;
        noteSceneMoment('level_up');
        sceneExpression(['up', 'play'], { holdMs: 1800 });
      }
    }
  } else {
    SN.snake.pop();
  }
}

/** Relative steering, because a tap has no direction: left of centre turns left. */
function snakeTurn(left: boolean): void {
  const [dx, dy] = SN.dir;
  SN.dir = left ? [dy, -dx] : [-dy, dx];
}

const snake: Scene = {
  id: 'snake',
  kind: 'game',
  enter: snakeEnter,
  hold: () => SN.manual && !SN.deadAt,
  key(e) {
    const d = KEY_DIR[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    const go = e.key === ' ' || e.key === 'Enter';
    if (!d && !go) return false;
    if (SN.deadAt || !SN.manual) {
      snake.tap!(240, 135);
      if (!d) return true;
    }
    SN.lastTap = performance.now();
    if (!d) return true;
    // against where the head last moved, not `dir`: two quick keys within a step would otherwise fold it back on itself
    const [h, n] = SN.snake;
    if (n && h[0] + d[0] === n[0] && h[1] + d[1] === n[1]) return true;
    SN.dir = d;
    return true;
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    SN.lastTap = performance.now();
    if (SN.deadAt) {
      snakeReset();
      SN.manual = true;
      return;
    }
    if (!SN.manual) {
      // the first tap takes the wheel and starts the run from scratch, so the score is the
      // person's rather than inherited from the autopilot
      SN.manual = true;
      snakeReset();
      sceneFace('FOCUSED', { holdMs: 1800 });
      return;
    }
    snakeTurn(x < 240);
  },
  draw({ c, now }) {
    if (!SN.snake.length) snakeReset();

    // handing the wheel back: two minutes without a tap and the autopilot resumes, so the
    // scene is still something to look at when nobody is playing it
    if (SN.manual && !SN.deadAt && now - SN.lastTap > 120_000) SN.manual = false;

    if (SN.deadAt) {
      if (now - SN.deadAt > 1400) {
        snakeReset();
        if (!SN.manual) SN.lastTap = 0;
      }
    } else if (now - SN.last > SN.interval) {
      SN.last = now;
      snakeStep();
    }

    const s = SN.cell;
    const ox = SN.offX;
    const oy = SN.offY;

    c.strokeStyle = C(MAIN, 0.25);
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(ox - 6, oy - 6, SN.cols * s + 12, SN.rows * s + 12, 8);
    c.stroke();

    const f = SN.food;
    c.fillStyle = C(ACC, 1);
    c.beginPath();
    c.arc(ox + f[0] * s + s / 2, oy + f[1] * s + s / 2, s * 0.32 + Math.sin(now / 160) * 1.5, 0, 7);
    c.fill();

    const dead = SN.deadAt > 0;
    const flash = dead ? 0.35 + 0.4 * Math.abs(Math.sin(now / 90)) : 1;
    SN.snake.forEach((p, i) => {
      const a = dead ? flash : Math.max(0.45, 1 - i * 0.03);
      c.fillStyle = C(dead ? ACC : MAIN, i === 0 ? (dead ? flash : 1) : a);
      c.beginPath();
      c.roundRect(ox + p[0] * s + 1, oy + p[1] * s + 1, s - 2, s - 2, i === 0 ? 5 : 4);
      c.fill();
    });

    const hd = SN.snake[0];
    const d = SN.dir;
    const hx = ox + hd[0] * s + s / 2;
    const hy = oy + hd[1] * s + s / 2;
    c.fillStyle = '#04211c';
    for (const k of [1, -1]) {
      c.beginPath();
      c.arc(hx + d[0] * 2.5 - d[1] * k * 3.2, hy + d[1] * 2.5 + d[0] * k * 3.2, 1.8, 0, 7);
      c.fill();
    }

    c.textBaseline = 'middle';
    font(c, 700, 15);
    const score = `${SN.score}`;
    const best = t('scBest', { n: SN.best });
    c.textAlign = 'left';
    c.fillStyle = C(MAIN, 0.75);
    label(c, score, 20, 252);
    c.textAlign = 'right';
    c.fillStyle = C(MAIN, 0.55);
    label(c, best, 460, 252);
    // centred between the score and the best, so it gets what is left of the row and no more
    const side = Math.max(c.measureText(score).width, c.measureText(best).width);
    c.textAlign = 'center';
    c.fillStyle = dead ? C(ACC, 1) : C(MAIN, 0.6);
    const status = t(dead ? 'scSnDead' : SN.manual ? 'scSnManual' : 'scSnAuto');
    const room = 2 * (220 - side) - 24;
    font(c, 700, 12);
    // a narrow phone's legible sizes do not leave the status a readable middle: it drops a row
    if (c.measureText(status).width <= room) fitText(c, status, 240, 252, room, 700, 15);
    else fitText(c, status, 240, 252 + Math.max(16, (px(15) + px(12)) / 2 + 1), 450, 700, 12);
  },
};

// ---- tic-tac-toe: player is X (1), Tomi is O (−1) ----
const WINL = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

/**
 * Several lines per situation rather than one, and a separate set for each score: one canned
 * sentence per outcome is what made the fourth match feel like the first. Each key holds
 * `|`-separated variants, so a language can have as many as reads naturally.
 */
const TALK = {
  my: 'scTtMy',
  block: 'scTtBlock',
  win: 'scTtWin',
  lose: 'scTtLose',
  draw: 'scTtDraw',
  start: 'scTtStart',
  mine: 'scTtMine',
} as const satisfies Record<string, TKey>;

const LEVELS = ['scTtEasy', 'scTtSolid', 'scTtPerfect'] as const;

const pick = (k: TKey): string => {
  const a = t(k).split('|');
  return a[rndInt(a.length)];
};

const TTT = {
  b: new Array<number>(9).fill(0),
  over: false,
  turn: 1,
  msg: '',
  line: null as number[] | null,
  overAt: 0,
  tmr: null as ReturnType<typeof setTimeout> | null,
  /**
   * Who opens the next round; alternates, because always going second is a handicap.
   *
   * Minus one, so that `tttReset`'s flip makes the *person* open the first round of a
   * session. It started at +1, which meant Tomi opened the board with a centre O before you
   * had touched anything — a poor first impression of a game you had just asked for.
   */
  opener: -1,
  /** the keyboard's cell, -1 until a key is used */
  cur: -1,
  /**
   * 0 lenient · 1 solid · 2 perfect.
   *
   * A fixed heuristic is either always beatable or never beatable, and both are boring after
   * two rounds. This follows the score: beat Tomi and it stops making mistakes; beat it twice
   * and it starts taking forks. Lose twice and it hands one back.
   */
  level: 1,
  wins: 0,
  losses: 0,
};

function tttReset(): void {
  TTT.b.fill(0);
  TTT.over = false;
  TTT.line = null;
  if (TTT.tmr) {
    clearTimeout(TTT.tmr);
    TTT.tmr = null;
  }
  TTT.opener = -TTT.opener as 1 | -1;
  TTT.turn = TTT.opener;
  if (TTT.turn === 1) {
    TTT.msg = pick(TALK.start);
  } else {
    TTT.msg = pick(TALK.mine);
    TTT.tmr = setTimeout(tttAiMove, 650);
  }
}

function tttWinner(): { who: number; line: number[] | null } | null {
  for (const L of WINL) {
    const s = TTT.b[L[0]] + TTT.b[L[1]] + TTT.b[L[2]];
    if (s === 3) return { who: 1, line: L };
    if (s === -3) return { who: -1, line: L };
  }
  return TTT.b.every((v) => v) ? { who: 0, line: null } : null;
}

/** index of the cell completing a line where `who` already holds two */
function tttFind2(who: number): number {
  for (const L of WINL) {
    const v = L.map((i) => TTT.b[i]);
    if (v.filter((x) => x === who).length === 2 && v.includes(0)) return L[v.indexOf(0)];
  }
  return -1;
}

/** How many winning lines `who` would threaten by playing `at` — two is a fork. */
function tttThreats(who: number, at: number): number {
  TTT.b[at] = who;
  let n = 0;
  for (const L of WINL) {
    const v = L.map((i) => TTT.b[i]);
    if (v.filter((x) => x === who).length === 2 && v.includes(0)) n++;
  }
  TTT.b[at] = 0;
  return n;
}

function tttEnd(w: { who: number; line: number[] | null }): void {
  TTT.over = true;
  TTT.line = w.line;
  TTT.overAt = performance.now();
  if (w.who === -1) {
    TTT.msg = pick(TALK.win);
    TTT.losses++;
    noteSceneMoment('loss');
    playSnd('laugh');
    sceneExpression(['play', 'up'], { holdMs: 2800 });
  } else if (w.who === 1) {
    TTT.msg = pick(TALK.lose);
    TTT.wins++;
    noteSceneMoment('win');
    sceneExpression(['down', 'social'], { holdMs: 2800 });
  } else {
    TTT.msg = pick(TALK.draw);
    noteSceneMoment('draw');
    sceneExpression(['think', 'idle'], { holdMs: 2400 });
  }
  // the difficulty follows the scoreline, one step at a time
  const edge = TTT.wins - TTT.losses;
  TTT.level = edge >= 2 ? 2 : edge <= -2 ? 0 : 1;
}

function tttAiMove(): void {
  TTT.tmr = null;
  if (app.scene !== 'ttt' || TTT.over) return;
  const empty: number[] = [];
  for (let i = 0; i < 9; i++) if (!TTT.b[i]) empty.push(i);
  if (!empty.length) return;

  let m = -1;
  let blocked = false;

  // level 0 throws one move in four away — a deliberate, visible mistake rather than a
  // weaker algorithm, so the game gets easier without getting stupid
  const blunder = TTT.level === 0 && Math.random() < 0.28;

  if (!blunder) {
    m = tttFind2(-1); // win if we can
    if (m < 0) {
      m = tttFind2(1); // otherwise block
      blocked = m >= 0;
    }
    if (m < 0 && TTT.level === 2) {
      // take a fork, or deny theirs. Only at the top level: this is the move that makes
      // tic-tac-toe unwinnable, and unwinnable is not fun until you have asked for it
      let bestN = 1;
      for (const i of empty) {
        const n = tttThreats(-1, i);
        if (n > bestN) {
          bestN = n;
          m = i;
        }
      }
      if (m < 0) {
        for (const i of empty) {
          if (tttThreats(1, i) >= 2) {
            m = i;
            blocked = true;
            break;
          }
        }
      }
    }
    if (m < 0 && TTT.b[4] === 0) m = 4; // centre
    if (m < 0) {
      const corners = [0, 2, 6, 8].filter((i) => !TTT.b[i]);
      if (corners.length) m = corners[rndInt(corners.length)];
    }
  }
  if (m < 0) m = empty[rndInt(empty.length)];
  TTT.b[m] = -1;

  const w = tttWinner();
  if (w) {
    tttEnd(w);
    return;
  }
  TTT.turn = 1;
  TTT.msg = blocked ? pick(TALK.block) : pick(TALK.my);
  sceneExpression(blocked ? ['work', 'play'] : ['play', 'up'], { holdMs: 1800 });
}

const tictactoe: Scene = {
  id: 'ttt',
  kind: 'game',
  enter() {
    tttReset();
    sceneFace('CURIOUS', { holdMs: 2200 });
  },
  exit() {
    if (TTT.tmr) {
      clearTimeout(TTT.tmr);
      TTT.tmr = null;
    }
    TTT.b.fill(0);
    TTT.over = false;
    TTT.line = null;
  },
  hold: () => !TTT.over && TTT.b.some((v) => v !== 0),
  key(e) {
    // 1–9 laid out like the board, reading order; arrows walk a cursor that Enter or Space plays
    const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    if (n >= 0) TTT.cur = n;
    else if (step !== undefined) {
      const c = TTT.cur < 0 ? 4 : TTT.cur;
      const nx = (c % 3) + (Math.abs(step) === 1 ? step : 0);
      const ny = Math.floor(c / 3) + (Math.abs(step) === 3 ? step / 3 : 0);
      TTT.cur = Math.min(2, Math.max(0, ny)) * 3 + Math.min(2, Math.max(0, nx));
      return true;
    } else if (!(e.key === 'Enter' || e.key === ' ') || TTT.cur < 0) return false;
    tictactoe.tap!(134 + (TTT.cur % 3) * 71 + 35, 22 + Math.floor(TTT.cur / 3) * 71 + 35);
    return true;
  },
  tap(x, y) {
    if (TTT.over || TTT.turn !== 1) return;
    // Math.floor, not `| 0`: bitwise truncation rounds toward zero, so a tap in the cell-wide
    // strip LEFT of the board gave cx = 0 rather than -1 and the guard below never fired —
    // a fat-finger miss outside the board played a real move into the top-left cell.
    const cx = Math.floor((x - 134) / 71);
    const cy = Math.floor((y - 22) / 71);
    if (cx < 0 || cx > 2 || cy < 0 || cy > 2) return;
    const i = cy * 3 + cx;
    if (TTT.b[i]) return;

    TTT.b[i] = 1;
    const w = tttWinner();
    if (w) {
      tttEnd(w);
      return;
    }
    TTT.turn = -1;
    TTT.msg = t('scTtThink');
    sceneFace('THINKING', { holdMs: 1200, overlays: ['thoughts'] });
    // a beat longer at the top level, because a "perfect" opponent that answers instantly
    // reads as a lookup table rather than a player
    TTT.tmr = setTimeout(tttAiMove, TTT.level === 2 ? 780 : 550);
  },
  draw({ c, now }) {
    const bx = 134;
    const by = 22;
    const s = 71;
    if (TTT.over && now - TTT.overAt > 3400) tttReset();

    c.strokeStyle = C(MAIN, 0.5);
    c.lineWidth = 4;
    c.lineCap = 'round';
    for (let i = 1; i < 3; i++) {
      c.beginPath();
      c.moveTo(bx + i * s, by + 6);
      c.lineTo(bx + i * s, by + 3 * s - 6);
      c.stroke();
      c.beginPath();
      c.moveTo(bx + 6, by + i * s);
      c.lineTo(bx + 3 * s - 6, by + i * s);
      c.stroke();
    }

    TTT.b.forEach((v, i) => {
      const x = bx + (i % 3) * s + s / 2;
      const y = by + ((i / 3) | 0) * s + s / 2;
      if (v === 1) {
        c.strokeStyle = C(MAIN, 1);
        c.lineWidth = 7;
        c.beginPath();
        c.moveTo(x - 17, y - 17);
        c.lineTo(x + 17, y + 17);
        c.moveTo(x + 17, y - 17);
        c.lineTo(x - 17, y + 17);
        c.stroke();
      } else if (v === -1) {
        c.strokeStyle = C(ACC, 1);
        c.lineWidth = 7;
        c.beginPath();
        c.arc(x, y, 19, 0, 7);
        c.stroke();
      }
    });

    if (TTT.cur >= 0 && !TTT.over) {
      c.strokeStyle = C(MAIN, 0.3);
      c.lineWidth = 2;
      c.beginPath();
      c.roundRect(bx + (TTT.cur % 3) * s + 5, by + Math.floor(TTT.cur / 3) * s + 5, s - 10, s - 10, 8);
      c.stroke();
    }

    if (TTT.line) {
      const p1 = TTT.line[0];
      const p2 = TTT.line[2];
      c.strokeStyle = GOLD;
      c.lineWidth = 6;
      c.globalAlpha = 0.5 + 0.4 * Math.sin(now / 140);
      c.beginPath();
      c.moveTo(bx + (p1 % 3) * s + s / 2, by + ((p1 / 3) | 0) * s + s / 2);
      c.lineTo(bx + (p2 % 3) * s + s / 2, by + ((p2 / 3) | 0) * s + s / 2);
      c.stroke();
      c.globalAlpha = 1;
    }

    // the scoreline, which is the whole reason to play a fourth round
    c.textBaseline = 'middle';
    font(c, 700, 14);
    c.textAlign = 'left';
    c.fillStyle = C(MAIN, 0.6);
    label(c, t('scTtYou', { n: TTT.wins }), 20, 40);
    c.fillStyle = C(ACC, 0.75);
    label(c, t('scTtTomi', { n: TTT.losses }), 20, 62);
    c.textAlign = 'right';
    c.fillStyle = C(MAIN, 0.5);
    label(c, t(LEVELS[TTT.level]), 460, 40);

    caption(c, TTT.msg || t('scTtStart').split('|')[0], C(MAIN, 0.75), 254, 15);
  },
};

export const GAMES = [snake, tictactoe];
