import { MAIN, ACC } from '@/settings/store';
import { C, GOLD, DROP } from '@/config/themes';
import { playSnd } from '@/audio/sounds';
import { MONO, caption, fitLines, fitText, font, rnd, rndInt, smooth, label } from './draw';
import { t } from '@/i18n';
import { sceneFace, sceneExpression, sceneChoreo } from './face-link';
import { noteSceneMoment } from './signals';
import type { Scene } from './registry';

/**
 * Two games that exist because the scene list had a gap, not because it needed a bigger
 * number.
 *
 * Between them the list had one game you could play (tic-tac-toe) and one you could watch
 * (snake, now playable too). Both of those are turn-based and think-y. What was missing was
 * anything asking for a *skill*: something with a score that goes up, that gets harder on its
 * own, and that you lose by being too slow rather than by being outplayed. `simon` is memory,
 * `reflex` is reaction, and both are the kind of thing you play three rounds of rather than
 * one — which is the entire brief.
 *
 * Neither costs a credit, a network call or a frame allocation, and both put the face through
 * something: Tomi performs the sequence, and it has an opinion about your reaction time.
 */

// ---- storage ---------------------------------------------------------------------------

function best(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function setBest(key: string, n: number): void {
  try {
    localStorage.setItem(key, String(n));
  } catch {
    /* private mode: the score still shows, it just will not outlive the tab */
  }
}

// ========================================================================================
// simon — repeat the sequence
// ========================================================================================

const SIMON_BEST = 'tomi.simon.best';

/** Four pads, two of them following the theme so the game belongs to whatever palette is on. */
const PADS: readonly { x: number; y: number; col: () => string }[] = [
  { x: 64, y: 30, col: () => C(MAIN, 1) },
  { x: 248, y: 30, col: () => GOLD },
  { x: 64, y: 138, col: () => C(ACC, 1) },
  { x: 248, y: 138, col: () => DROP },
];
const PAD_W = 168;
const PAD_H = 100;

type SimonPhase = 'idle' | 'show' | 'input' | 'good' | 'bad';

const SIM = {
  seq: [] as number[],
  /** how far through `seq` the playback or the answer has got */
  at: 0,
  phase: 'idle' as SimonPhase,
  /** when the current phase step began */
  since: 0,
  /** pad currently lit, −1 for none */
  lit: -1,
  best: 0,
  level: 0,
};

const SHOW_ON = 400;
const SHOW_OFF = 170;

function simonExtend(): void {
  // never the same pad three times running: a run of identical pads is not a memory test,
  // it is a counting test, and it is the one thing that makes the sequence feel unfair
  let n = rndInt(4);
  const L = SIM.seq.length;
  if (L >= 2 && SIM.seq[L - 1] === SIM.seq[L - 2] && SIM.seq[L - 1] === n) n = (n + 1 + rndInt(3)) % 4;
  SIM.seq.push(n);
  SIM.at = 0;
  SIM.phase = 'show';
  SIM.since = performance.now();
  SIM.lit = -1;
}

function simonReset(): void {
  SIM.seq.length = 0;
  SIM.level = 0;
  SIM.best = best(SIMON_BEST);
  SIM.phase = 'idle';
  SIM.lit = -1;
  SIM.at = 0;
}

function simonFail(): void {
  SIM.phase = 'bad';
  SIM.since = performance.now();
  SIM.lit = -1;
  playSnd('glitch');
  noteSceneMoment('loss');
  sceneExpression(['fail', 'bother'], { holdMs: 2200, overlays: ['sweatdrop'] });
}

function simonRound(): void {
  SIM.level = SIM.seq.length;
  if (SIM.level > SIM.best) {
    SIM.best = SIM.level;
    setBest(SIMON_BEST, SIM.best);
    noteSceneMoment('level_up');
  } else {
    noteSceneMoment('win');
  }
  SIM.phase = 'good';
  SIM.since = performance.now();
  playSnd('yay');
  // a whole act at five and every fifth after: a celebration that fires every round is not
  // one, and this is exactly what the choreo player is for
  if (SIM.level >= 5 && SIM.level % 5 === 0) {
    if (!sceneChoreo('rejoice')) sceneExpression(['up', 'play'], { holdMs: 2200 });
  } else {
    sceneExpression(['up', 'play'], { holdMs: 1600 });
  }
}

function simonTick(now: number): void {
  if (SIM.phase === 'show') {
    const step = SHOW_ON + SHOW_OFF;
    const t = now - SIM.since;
    const i = (t / step) | 0;
    if (i >= SIM.seq.length) {
      SIM.phase = 'input';
      SIM.at = 0;
      SIM.lit = -1;
      SIM.since = now;
      // ALERT, not LISTENING: LISTENING is a 3.2-second transient and would hand the face
      // back halfway through a long answer
      sceneFace('CURIOUS', { holdMs: 6000, keep: true });
      return;
    }
    SIM.lit = t % step < SHOW_ON ? SIM.seq[i] : -1;
    return;
  }
  if (SIM.phase === 'good' && now - SIM.since > 900) {
    simonExtend();
    sceneFace('CURIOUS', { holdMs: 4000, keep: true });
    return;
  }
  if (SIM.phase === 'bad' && now - SIM.since > 1600) {
    SIM.seq.length = 0;
    SIM.phase = 'idle';
    return;
  }
  if (SIM.phase === 'input') {
    // a hesitation limit, so an abandoned game does not sit "your turn" forever
    const grace = 3200 + SIM.seq.length * 900;
    if (now - SIM.since > grace) simonFail();
  }
}

function padAt(x: number, y: number): number {
  for (let i = 0; i < 4; i++) {
    const p = PADS[i];
    if (x >= p.x && x <= p.x + PAD_W && y >= p.y && y <= p.y + PAD_H) return i;
  }
  return -1;
}

const simon: Scene = {
  id: 'simon',
  kind: 'game',
  enter() {
    simonReset();
    sceneFace('CURIOUS', { holdMs: 2200 });
  },
  exit() {
    SIM.phase = 'idle';
    SIM.lit = -1;
  },
  hold: () => SIM.phase === 'show' || SIM.phase === 'input',
  key(e) {
    // 1–4 in reading order, or the 2x2 block under the left hand
    const pad = '1234'.indexOf(e.key) >= 0 ? '1234'.indexOf(e.key) : 'qwas'.indexOf(e.key.toLowerCase());
    if (pad >= 0 && SIM.phase === 'input') {
      const p = PADS[pad];
      simon.tap!(p.x + PAD_W / 2, p.y + PAD_H / 2);
      return true;
    }
    if (SIM.phase === 'idle' && (e.key === ' ' || e.key === 'Enter' || pad >= 0)) {
      simon.tap!(240, 135);
      return true;
    }
    return false;
  },
  tap(x, y) {
    if (SIM.phase === 'idle') {
      simonExtend();
      sceneFace('CURIOUS', { holdMs: 4000, keep: true });
      return;
    }
    if (SIM.phase !== 'input') return;
    const p = padAt(x, y);
    if (p < 0) return;
    SIM.lit = p;
    SIM.since = performance.now();
    if (SIM.seq[SIM.at] !== p) {
      simonFail();
      return;
    }
    SIM.at++;
    if (SIM.at >= SIM.seq.length) simonRound();
  },
  draw({ c, now }) {
    simonTick(now);

    for (let i = 0; i < 4; i++) {
      const p = PADS[i];
      const lit = SIM.lit === i;
      // the fade-out is what makes a lit pad read as a beat rather than a toggle
      const age = lit ? 0 : Math.min(1, (now - SIM.since) / 260);
      const a = lit ? 1 : 0.22 * (1 - age * 0.4) + 0.1;
      c.globalAlpha = SIM.phase === 'bad' ? a * (0.4 + 0.6 * Math.abs(Math.sin(now / 80))) : a;
      c.fillStyle = p.col();
      c.beginPath();
      c.roundRect(p.x, p.y, PAD_W, PAD_H, 14);
      c.fill();
      c.globalAlpha = 1;
      c.strokeStyle = p.col();
      c.lineWidth = lit ? 4 : 2;
      c.beginPath();
      c.roundRect(p.x, p.y, PAD_W, PAD_H, 14);
      c.stroke();
    }

    // The level goes at the top, not in the middle.
    //
    // The four pads leave a 16x8 hole at the centre of the board and a 34px numeral does not
    // fit in it — it was drawn half-under two pads. At 26px on the top edge it read as
    // clipped instead, so it sits on the same baseline as the two side readouts at a size
    // that fits between them.
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 21px ${MONO}`;
    c.fillStyle = C(MAIN, SIM.phase === 'input' ? 0.9 : 0.5);
    c.fillText(String(SIM.level), 240, 18);

    font(c, 600, 13);
    c.textAlign = 'left';
    c.fillStyle = C(MAIN, 0.55);
    label(c, t('scBest', { n: SIM.best }), 20, 18);
    c.textAlign = 'right';
    c.fillStyle = C(MAIN, 0.55);
    // how far into the answer you are, which is the one number a memory game must show
    label(c, SIM.phase === 'input' ? `${SIM.at}/${SIM.seq.length}` : '', 440, 18);

    const msg =
      SIM.phase === 'idle' ? t('scSmIdle')
        : SIM.phase === 'show' ? t('scSmShow')
          : SIM.phase === 'input' ? t('scSmTurn')
            : SIM.phase === 'good' ? t('scSmGood') : t('scSmBad');
    caption(c, msg, C(SIM.phase === 'bad' ? ACC : MAIN, 0.7), 258, 14);
  },
};

// ========================================================================================
// reflex — wait for the light
// ========================================================================================

const REFLEX_BEST = 'tomi.reflex.best';

type ReflexPhase = 'idle' | 'arm' | 'go' | 'done' | 'early';

const RFX = {
  phase: 'idle' as ReflexPhase,
  since: 0,
  /** when the light actually came on */
  goAt: 0,
  /** the wait this round, so the bar can show it filling */
  wait: 0,
  ms: 0,
  best: 0,
  /** the last five, for an average that means something */
  runs: [0, 0, 0, 0, 0],
  count: 0,
};

function rfxArm(): void {
  RFX.phase = 'arm';
  RFX.since = performance.now();
  // 1.2 to 4.2 seconds. The spread is the game: a fixed delay is a metronome, and a
  // metronome is answered by rhythm rather than by reaction
  RFX.wait = rnd(1200, 4200);
  sceneFace('CURIOUS', { holdMs: 5000, keep: true });
}

function rfxGo(now: number): void {
  RFX.phase = 'go';
  RFX.goAt = now;
  playSnd('think');
  sceneFace('SURPRISED', { holdMs: 1400 });
}

function rfxLand(now: number): void {
  RFX.ms = now - RFX.goAt;
  RFX.phase = 'done';
  RFX.since = now;
  RFX.runs[RFX.count % RFX.runs.length] = RFX.ms;
  RFX.count++;

  const first = RFX.best === 0;
  if (first || RFX.ms < RFX.best) {
    RFX.best = Math.round(RFX.ms);
    setBest(REFLEX_BEST, RFX.best);
    noteSceneMoment(RFX.ms < 200 ? 'jackpot' : 'level_up');
    playSnd('yay');
    sceneExpression(['up', 'play'], { holdMs: 2200 });
  } else if (RFX.ms > 500) {
    noteSceneMoment('mistake');
    sceneExpression(['tired', 'down'], { holdMs: 2000 });
  } else {
    noteSceneMoment('win');
    sceneExpression(['up', 'social'], { holdMs: 1800 });
  }
}

function rfxEarly(): void {
  RFX.phase = 'early';
  RFX.since = performance.now();
  playSnd('glitch');
  noteSceneMoment('mistake');
  sceneExpression(['bother', 'fail'], { holdMs: 2000 });
}

const rfxAverage = (): number => {
  let n = 0;
  let sum = 0;
  for (const v of RFX.runs) {
    if (v) {
      sum += v;
      n++;
    }
  }
  return n ? sum / n : 0;
};

const reflex: Scene = {
  id: 'reflex',
  kind: 'game',
  enter() {
    RFX.phase = 'idle';
    RFX.best = best(REFLEX_BEST);
    RFX.runs.fill(0);
    RFX.count = 0;
    sceneFace('CURIOUS', { holdMs: 2000 });
  },
  exit() {
    RFX.phase = 'idle';
  },
  hold: () => RFX.phase === 'arm' || RFX.phase === 'go',
  key(e) {
    if (e.key !== ' ' && e.key !== 'Enter') return false;
    // a held key repeats, and a repeat must not count as the reaction
    if (!e.repeat) reflex.tap!(240, 135);
    return true;
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    const now = performance.now();
    switch (RFX.phase) {
      case 'idle':
      case 'done':
      case 'early':
        rfxArm();
        return;
      case 'arm':
        rfxEarly();
        return;
      case 'go':
        rfxLand(now);
        return;
    }
  },
  draw({ c, now }) {
    if (RFX.phase === 'arm' && now - RFX.since >= RFX.wait) rfxGo(now);
    // an unanswered light gives up rather than counting forever
    if (RFX.phase === 'go' && now - RFX.goAt > 3000) {
      RFX.phase = 'idle';
      sceneExpression(['tired', 'quiet'], { holdMs: 1800 });
    }

    const lit = RFX.phase === 'go';
    const bad = RFX.phase === 'early';

    // the ring is the light: big, central, and the only thing on screen that changes
    const R = 84;
    c.strokeStyle = C(MAIN, 0.16);
    c.lineWidth = 12;
    c.beginPath();
    c.arc(240, 124, R, 0, 7);
    c.stroke();

    if (RFX.phase === 'arm') {
      // the charge bar runs *inside* the ring and deliberately does not predict the moment:
      // it fills to a random fraction, so watching it is no help
      const f = Math.min(0.82, (now - RFX.since) / RFX.wait * 0.82);
      c.strokeStyle = C(MAIN, 0.5);
      c.lineWidth = 12;
      c.lineCap = 'round';
      c.beginPath();
      c.arc(240, 124, R, -Math.PI / 2, -Math.PI / 2 + f * 2 * Math.PI);
      c.stroke();
    }

    if (lit) {
      const pulse = 1 + 0.06 * Math.sin(now / 70);
      c.fillStyle = C(ACC, 1);
      c.beginPath();
      c.arc(240, 124, R * pulse, 0, 7);
      c.fill();
    } else if (bad) {
      c.fillStyle = '#ff4d4d';
      c.globalAlpha = 0.35 + 0.35 * Math.abs(Math.sin(now / 90));
      c.beginPath();
      c.arc(240, 124, R, 0, 7);
      c.fill();
      c.globalAlpha = 1;
    }

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (RFX.phase === 'done') {
      c.fillStyle = C(MAIN, 1);
      fitText(c, `${Math.round(RFX.ms)}`, 240, 118, 160, 700, 54);
      c.fillStyle = C(MAIN, 0.5);
      font(c, 600, 15);
      label(c, t('scMs'), 240, 158);
    } else if (lit) {
      c.fillStyle = '#04211c';
      fitText(c, t('scRxTap'), 240, 124, 150, 700, 40);
    } else if (bad) {
      c.fillStyle = C(MAIN, 0.9);
      fitLines(c, t('scRxSoon'), 240, 124, 150, 700, 22);
    } else {
      c.fillStyle = C(MAIN, 0.55);
      fitLines(c, t(RFX.phase === 'arm' ? 'scRxWait' : 'scRxArm'), 240, 124, 150, 700, 20);
    }

    const avg = rfxAverage();
    font(c, 600, 13);
    c.textAlign = 'left';
    c.fillStyle = C(MAIN, 0.55);
    if (RFX.best) label(c, t('scRxBest', { n: RFX.best }), 20, 30);
    c.textAlign = 'right';
    if (avg) label(c, t('scRxAvg', { n: Math.round(avg), k: RFX.count }), 440, 30);

    // the last five as a row of bars, shortest is best — a shape you can read at a glance
    const span = Math.max(400, ...RFX.runs);
    for (let i = 0; i < RFX.runs.length; i++) {
      const v = RFX.runs[i];
      if (!v) continue;
      const h = 8 + smooth(v / span) * 34;
      c.fillStyle = C(v <= RFX.best + 12 ? ACC : MAIN, 0.55);
      c.beginPath();
      c.roundRect(180 + i * 26, 232 - h, 16, h, 3);
      c.fill();
    }

    caption(
      c,
      t(RFX.phase === 'arm' ? 'scRxHintArm' : 'scRxHint'),
      C(MAIN, 0.55),
      258,
      12,
    );
  },
};

export const GAMES_EXTRA = [simon, reflex];
