import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { playSnd } from '@/audio/sounds';
import { scheduleAt, type Scheduled } from '@/core/schedule';
import { MONO, pad2, fitText, caption, ease, font, label } from './draw';
import { t } from '@/i18n';
import { sceneFace, sceneExpression, sceneOverlays } from './face-link';
import {
  noteSceneMoment, noteSceneDone, setSceneProgress, publishSceneAudio, clearSceneAudio,
} from './signals';
import type { Scene } from './registry';

/**
 * The four apps, and the reason none of them calls `selectEmotion` any more.
 *
 * Every emotion in this file used to be written straight into the face from a scene, at no
 * priority, past the arbiter that exists precisely to stop that: the pomodoro could overwrite
 * a face the model was holding, and a finished countdown could be overwritten by the neutral
 * drift a fraction of a second later. They go through `scenes/face-link.ts` now, at
 * `PRIORITY.scene`, and they let go when the scene does.
 */

// ---- timer: tap left −1 min, centre start/pause, right +1 min ----
/** `left` is the remainder while paused; while running the deadline `endAt` owns the truth */
const TMR = { dur: 300, left: 300, running: false, endAt: 0, done: 0 };
let tmrTask: Scheduled | null = null;

const tmrLeft = (): number =>
  TMR.running ? Math.max(0, (TMR.endAt - performance.now()) / 1000) : TMR.left;

function tmrStop(): void {
  tmrTask?.cancel();
  tmrTask = null;
}

/** fires off a timeout, so it still rings from another scene or a hidden tab */
function tmrStart(): void {
  tmrStop();
  TMR.running = true;
  TMR.endAt = performance.now() + TMR.left * 1000;
  tmrTask = scheduleAt(TMR.endAt, () => {
    tmrTask = null;
    TMR.left = 0;
    TMR.running = false;
    TMR.done = performance.now();
    playSnd('yay');
    noteSceneMoment('alarm');
    // a countdown that rang got to the end of its own arc, and that is a different fact from
    // a countdown you closed at 04:12 — `lastExit` tells them apart for anything that cares
    noteSceneDone();
    // a face drawn from the catalogue rather than the same EXCITED every single time: the
    // fifth countdown of the afternoon should not land identically to the first
    sceneExpression(['up', 'play'], { holdMs: 3200 });
  });
}

function tmrPause(): void {
  TMR.left = tmrLeft();
  TMR.running = false;
  tmrStop();
}

function tmrReset(): void {
  tmrStop();
  TMR.dur = 300;
  TMR.left = 300;
  TMR.running = false;
  TMR.done = 0;
}

/**
 * A spoken or typed length: "10" is minutes, "90s", "5m", "1h", "1:30" is minutes and seconds.
 * Null when it is not a length; clamped to what the dial can show.
 */
function parseDuration(s: string): number | null {
  const v = s.trim().toLowerCase().replace(',', '.');
  const ms = /^(\d{1,2}):(\d{1,2})$/.exec(v);
  let sec: number;
  if (ms) sec = Number(ms[1]) * 60 + Number(ms[2]);
  else {
    const m = /^(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hr|с|сек|м|мин|ч)?$/.exec(v);
    if (!m) return null;
    const unit = m[2]?.[0] ?? 'm';
    sec = Number(m[1]) * (unit === 's' || unit === 'с' ? 1 : unit === 'h' || unit === 'ч' ? 3600 : 60);
  }
  return sec > 0 ? Math.min(5940, Math.round(sec)) : null;
}

/** the last whole minute is drawn as the ten-second sweep instead — a visible last stretch */
const timer: Scene = {
  id: 'timer',
  kind: 'app',
  enter: tmrReset,
  // a countdown the person set and is waiting on must not have its screen taken away.
  // Only while it runs: once it has rung, holding the screen buys nothing and the auto-return
  // would never fire again on a countdown nobody came back to
  hold: () => TMR.running,
  arg(param) {
    const sec = parseDuration(param);
    if (sec === null) return;
    tmrReset();
    TMR.dur = TMR.left = sec;
    tmrStart();
    sceneFace('FOCUSED', { holdMs: 2000 });
  },
  key(e) {
    const x = { ' ': 240, Enter: 240, ArrowUp: 400, '+': 400, ArrowRight: 400, ArrowDown: 80, '-': 80, ArrowLeft: 80 }[e.key];
    if (x === undefined) return false;
    timer.tap!(x, 135);
    return true;
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    if (TMR.done) {
      tmrReset();
      return;
    }
    if (x < 150) {
      TMR.dur = Math.max(60, TMR.dur - 60);
      if (!TMR.running) TMR.left = TMR.dur;
      else if (tmrLeft() > TMR.dur) {
        TMR.left = TMR.dur;
        tmrStart();
      }
    } else if (x > 330) {
      TMR.dur = Math.min(5940, TMR.dur + 60);
      if (!TMR.running) TMR.left = TMR.dur;
    } else if (TMR.running) {
      tmrPause();
      sceneFace('THINKING', { holdMs: 1600 });
    } else {
      tmrStart();
      sceneFace('FOCUSED', { holdMs: 2000 });
    }
  },
  draw({ c, now }) {
    const left = tmrLeft();
    const fr = TMR.dur ? left / TMR.dur : 0;
    // published the way round a reader expects: 1 is finished, not 1 is full
    setSceneProgress(1 - fr);
    const last10 = left < 10 && TMR.running;
    const col = TMR.done || last10 ? C(ACC, 1) : C(MAIN, 1);

    c.strokeStyle = C(MAIN, 0.16);
    c.lineWidth = 10;
    c.beginPath();
    c.arc(240, 124, 88, 0, 7);
    c.stroke();
    c.strokeStyle = col;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(240, 124, 88, -Math.PI / 2, -Math.PI / 2 + fr * 2 * Math.PI);
    c.stroke();

    // a second, finer ring for the seconds inside the current minute: the outer ring on a
    // fifty-minute countdown is visually motionless, which is the one thing a countdown
    // must never be
    if (TMR.running && TMR.dur > 120) {
      const sub = (left % 60) / 60;
      c.strokeStyle = C(ACC, 0.55);
      c.lineWidth = 3;
      c.beginPath();
      c.arc(240, 124, 74, -Math.PI / 2, -Math.PI / 2 + sub * 2 * Math.PI);
      c.stroke();
    }

    c.fillStyle = col;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const scale = last10 || TMR.done ? 1 + 0.05 * Math.sin(now / 90) : 1;
    c.save();
    c.translate(240, 124);
    c.scale(scale, scale);
    c.font = `700 52px ${MONO}`;
    c.fillText(`${(left / 60) | 0}:${pad2(left % 60 | 0)}`, 0, 0);
    c.restore();

    c.font = `700 30px ${MONO}`;
    c.fillStyle = C(MAIN, 0.5);
    c.fillText('−', 96, 124);
    c.fillText('+', 384, 124);
    caption(
      c,
      t(TMR.done ? 'scTmReset' : TMR.running ? 'scTmPause' : 'scTmStart'),
      C(MAIN, 0.6),
      242,
    );
  },
};

// ---- pomodoro ----
const POM = {
  phase: 'WORK' as 'WORK' | 'BREAK',
  end: 0,
  count: 0,
  running: true,
  /** remainder while paused */
  left: 0,
};
const POM_MIN = { WORK: 25, BREAK: 5 };
let pomTask: Scheduled | null = null;

/** phases chain off timeouts: a pomodoro that only advances while you watch it is useless */
function pomPhase(next: 'WORK' | 'BREAK'): void {
  pomTask?.cancel();
  POM.phase = next;
  POM.running = true;
  POM.end = performance.now() + POM_MIN[next] * 60000;
  noteSceneMoment('alarm');
  // WORK gets a working face; BREAK gets whatever "calm" happens to draw today
  if (next === 'WORK') sceneFace('FOCUSED', { holdMs: 2600 });
  else sceneExpression(['calm', 'up'], { holdMs: 2600 });
  pomTask = scheduleAt(POM.end, () => {
    pomTask = null;
    if (POM.phase === 'WORK') POM.count++;
    pomPhase(POM.phase === 'WORK' ? 'BREAK' : 'WORK');
  });
}

function pomPause(): void {
  if (!POM.running) return;
  POM.left = Math.max(0, POM.end - performance.now());
  POM.running = false;
  pomTask?.cancel();
  pomTask = null;
}

function pomResume(): void {
  if (POM.running) return;
  POM.running = true;
  POM.end = performance.now() + POM.left;
  pomTask = scheduleAt(POM.end, () => {
    pomTask = null;
    if (POM.phase === 'WORK') POM.count++;
    pomPhase(POM.phase === 'WORK' ? 'BREAK' : 'WORK');
  });
}

const pomodoro: Scene = {
  id: 'pomodoro',
  kind: 'app',
  enter() {
    POM.count = 0;
    pomPhase('WORK');
  },
  /**
   * Without this the phase chain re-arms itself forever: visiting the app once left a timer
   * that claimed the face every 25 minutes for the rest of the session, from a scene nobody
   * was looking at, and via `selectEmotion` rather than the arbiter — so no priority could
   * outrank it. `timer` deliberately keeps running when you leave it; a pomodoro you are no
   * longer watching is just an ambush.
   */
  exit() {
    pomTask?.cancel();
    pomTask = null;
    POM.running = false;
  },
  // a running pomodoro keeps its screen: not tapping it for twenty-five minutes is the
  // entire point of the technique
  hold: () => POM.running,
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    if (x > 330) {
      // skip to the other phase — the escape hatch a fixed 25 minutes badly needs
      if (POM.phase === 'WORK') POM.count++;
      pomPhase(POM.phase === 'WORK' ? 'BREAK' : 'WORK');
      return;
    }
    if (POM.running) {
      pomPause();
      sceneFace('SIGHING', { holdMs: 1800 });
    } else {
      pomResume();
      sceneFace('FOCUSED', { holdMs: 1800 });
    }
  },
  draw({ c, now }) {
    // derived, not repeated: the clock above runs on POM_MIN, and a second copy here meant
    // changing a phase length left the progress ring completing at the old one and wrapping
    const total = POM_MIN[POM.phase] * 60;
    const rem = Math.max(0, (POM.running ? POM.end - now : POM.left) / 1000);
    const fr = rem / total;
    setSceneProgress(1 - fr);
    const col = POM.phase === 'WORK' ? C(MAIN, 1) : GOLD;

    c.strokeStyle = C(MAIN, 0.16);
    c.lineWidth = 10;
    c.beginPath();
    c.arc(240, 124, 88, 0, 7);
    c.stroke();
    c.strokeStyle = col;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(240, 124, 88, -Math.PI / 2, -Math.PI / 2 + fr * 2 * Math.PI);
    c.stroke();

    c.fillStyle = col;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 50px ${MONO}`;
    c.fillText(`${(rem / 60) | 0}:${pad2(rem % 60 | 0)}`, 240, 118);
    font(c, 700, 16);
    c.fillStyle = C(MAIN, POM.running ? 0.65 : 0.5);
    const ph = t(POM.phase === 'WORK' ? 'scPmWork' : 'scPmBreak');
    label(c, POM.running ? ph : `${ph} · ${t('scPaused')}`, 240, 155);

    for (let i = 0; i < 4; i++) {
      c.beginPath();
      c.arc(198 + i * 28, 232, 7, 0, 7);
      if (i < POM.count % 5) {
        c.fillStyle = C(ACC, 1);
        c.fill();
      } else {
        c.strokeStyle = C(MAIN, 0.4);
        c.lineWidth = 2;
        c.stroke();
      }
    }
    caption(c, t('scPmHint'), C(MAIN, 0.55), 258, 12);
  },
};

// ---- stopwatch ----
/**
 * It used to start on entry and offer nothing else: no stop, no reset, no lap. A stopwatch
 * you cannot stop is a clock, and there are two of those in the widget list already.
 */
const SW = {
  start: 0,
  /**
   * Starts stopped.
   *
   * It used to start counting on entry, which also meant a stopwatch opened by the model and
   * never touched would `hold()` its screen for the rest of the session. A stopwatch that
   * starts itself is the wrong instrument anyway.
   */
  running: false,
  /** accumulated while stopped */
  held: 0,
  laps: [0, 0, 0],
  lapCount: 0,
  lastLap: 0,
};

const swElapsed = (now: number): number =>
  (SW.running ? SW.held + (now - SW.start) : SW.held) / 1000;

function swReset(): void {
  SW.start = performance.now();
  SW.held = 0;
  SW.running = false;
  SW.laps[0] = SW.laps[1] = SW.laps[2] = 0;
  SW.lapCount = 0;
  SW.lastLap = 0;
}

const swFmt = (s: number): string =>
  `${pad2((s / 60) | 0)}:${pad2(s % 60 | 0)}.${pad2((s * 100) % 100 | 0)}`;

const stopwatch: Scene = {
  id: 'stopwatch',
  kind: 'app',
  enter: swReset,
  hold: () => SW.running,
  key(e) {
    const x = e.key === ' ' || e.key === 'Enter' ? 240 : e.key === 'l' ? 400 : e.key === 'r' || e.key === 'Backspace' ? 80 : 0;
    if (!x) return false;
    stopwatch.tap!(x, 135);
    return true;
  },
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    const el = swElapsed(performance.now());
    if (x < 150) {
      swReset();
      sceneFace('THINKING', { holdMs: 1400 });
      return;
    }
    if (x > 330) {
      if (!SW.running) return;
      // the lap list keeps the newest three, newest first
      SW.laps[2] = SW.laps[1];
      SW.laps[1] = SW.laps[0];
      SW.laps[0] = el - SW.lastLap;
      SW.lastLap = el;
      SW.lapCount++;
      noteSceneMoment('level_up');
      sceneExpression(['work', 'up'], { holdMs: 1600 });
      return;
    }
    if (SW.running) {
      SW.held += performance.now() - SW.start;
      SW.running = false;
      sceneFace('CURIOUS', { holdMs: 1600 });
    } else {
      SW.start = performance.now();
      SW.running = true;
      sceneFace('FOCUSED', { holdMs: 1600 });
    }
  },
  draw({ c, now }) {
    const el = swElapsed(now);
    const a = ((el % 60) / 60) * 2 * Math.PI - Math.PI / 2;

    c.strokeStyle = C(MAIN, 0.25);
    c.lineWidth = 4;
    c.beginPath();
    c.arc(240, 120, 92, 0, 7);
    c.stroke();
    for (let i = 0; i < 12; i++) {
      const t = (i * Math.PI) / 6;
      c.strokeStyle = C(MAIN, 0.5);
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(240 + Math.cos(t) * 84, 120 + Math.sin(t) * 84);
      c.lineTo(240 + Math.cos(t) * 92, 120 + Math.sin(t) * 92);
      c.stroke();
    }
    c.fillStyle = C(ACC, SW.running ? 1 : 0.4);
    c.beginPath();
    c.arc(240 + Math.cos(a) * 92, 120 + Math.sin(a) * 92, 6, 0, 7);
    c.fill();

    c.fillStyle = C(MAIN, 1);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 46px ${MONO}`;
    c.fillText(swFmt(el), 240, 116);

    // the laps, newest first, faded back
    font(c, 500, 14);
    for (let i = 0; i < 3; i++) {
      if (!SW.laps[i]) continue;
      c.fillStyle = C(MAIN, 0.62 - i * 0.16);
      label(c, `${pad2(SW.lapCount - i)}  ${swFmt(SW.laps[i])}`, 240, 156 + i * 20);
    }

    caption(c, t(SW.running ? 'scSwRun' : 'scSwIdle'), C(MAIN, 0.55), 244);
  },
};

// ---- player: local files; server-fed audio waits on the backend proxy ----
interface PlayerState {
  audio: HTMLAudioElement | null;
  actx: AudioContext | null;
  an: AnalyserNode | null;
  data: Uint8Array<ArrayBuffer> | null;
  /** object URL of the track currently in `audio.src` — revoked when it is replaced */
  url: string | null;
  name: string;
  playing: boolean;
  list: File[];
  idx: number;
}
const PL: PlayerState = {
  audio: null, actx: null, an: null, data: null, url: null,
  name: '', playing: false, list: [], idx: 0,
};

const PL_BARS = 18;
const plVals = new Float32Array(PL_BARS);

let picker: HTMLInputElement | null = null;

function filePicker(): HTMLInputElement {
  if (picker) return picker;
  const el = document.createElement('input');
  el.type = 'file';
  el.accept = 'audio/*';
  el.multiple = true;
  el.style.display = 'none';
  el.onchange = () => {
    if (!el.files?.length) return;
    PL.list = [...el.files];
    PL.idx = 0;
    plLoad();
  };
  document.body.appendChild(el);
  picker = el;
  return el;
}

function plLoad(): void {
  const f = PL.list[PL.idx];
  if (!f) return;
  if (!PL.audio) {
    const audio = new Audio();
    const actx = new AudioContext();
    const an = actx.createAnalyser();
    an.fftSize = 64;
    actx.createMediaElementSource(audio).connect(an);
    an.connect(actx.destination);
    audio.onended = () => plNext(1); // playlist: auto-next, wraps around
    PL.audio = audio;
    PL.actx = actx;
    PL.an = an;
    PL.data = new Uint8Array(an.frequencyBinCount);
  }
  if (PL.url) URL.revokeObjectURL(PL.url);
  PL.url = URL.createObjectURL(f);
  PL.audio.src = PL.url;
  PL.name = f.name.toUpperCase();
  void PL.actx?.resume();
  void PL.audio.play();
  PL.playing = true;
  noteSceneMoment('track');
  // headphones and notes, not just a face: the scene is the reason the bot is listening, and
  // the overlay layer is what lets it look like it
  sceneFace('VIBING', { holdMs: 4000, overlays: ['headphones', 'notes'], keep: true });
}

function plNext(d: number): void {
  if (!PL.list.length) return;
  PL.idx = (PL.idx + d + PL.list.length) % PL.list.length;
  plLoad();
}

function plToggle(): void {
  if (!PL.audio?.src) {
    filePicker().click();
    return;
  }
  if (PL.audio.paused) {
    void PL.actx?.resume();
    void PL.audio.play();
    PL.playing = true;
    sceneOverlays(['headphones', 'notes'], 4000);
  } else {
    PL.audio.pause();
    PL.playing = false;
    clearSceneAudio();
    // the vibing face was kept alive by the music; with the music stopped it has to go
    sceneFace('THINKING', { holdMs: 1600 });
  }
}

function plSeek(d: number): void {
  if (PL.audio?.duration) {
    PL.audio.currentTime = Math.max(0, Math.min(PL.audio.duration, PL.audio.currentTime + d));
  }
}

const player: Scene = {
  id: 'player',
  kind: 'app',
  /**
   * The only scene holding a decoder, an AudioContext and a blob URL, and it had no teardown
   * at all — so leaving it left music playing from a screen with no visible controls, the
   * audio thread awake for the rest of the day, and the last track's URL plus every file the
   * user ever picked pinned in memory. `plLoad`'s `if (!PL.audio)` guard rebuilds the graph
   * cleanly on re-entry, so releasing everything here is safe.
   */
  exit() {
    PL.audio?.pause();
    PL.playing = false;
    if (PL.url) {
      URL.revokeObjectURL(PL.url);
      PL.url = null;
    }
    if (PL.audio) {
      PL.audio.removeAttribute('src');
      PL.audio.load(); // drops the decoded buffer; removeAttribute alone does not
      PL.audio = null;
    }
    PL.an?.disconnect();
    void PL.actx?.close().catch(() => {
      /* already closed */
    });
    PL.actx = null;
    PL.an = null;
    PL.data = null;
    PL.list = [];
    PL.idx = 0;
    PL.name = '';
    clearSceneAudio();
  },
  hold: () => PL.playing,
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    if (y < 82 && PL.list.length) plNext(x < 240 ? -1 : 1);
    else if (x < 150) plSeek(-10);
    else if (x > 330) plSeek(10);
    else plToggle();
  },
  draw({ c, now, dt }) {
    const x0 = 70;
    const bw = 340 / PL_BARS;
    const live = Boolean(PL.an && PL.data && PL.playing && PL.audio && !PL.audio.paused);

    if (live && PL.an && PL.data) {
      PL.an.getByteFrequencyData(PL.data);
      const d = PL.data;
      let loud = 0;
      for (let i = 0; i < PL_BARS; i++) {
        plVals[i] = d[Math.floor((i * d.length) / PL_BARS)] / 255;
        if (plVals[i] > loud) loud = plVals[i];
      }
      // the track's own level, on the same channel the equaliser uses — so one rule about
      // "music is playing" covers both, and neither has to know the other exists
      publishSceneAudio(loud, dt);
    } else {
      const k = ease(dt, 6);
      for (let i = 0; i < PL_BARS; i++) {
        const idle = 0.08 + 0.05 * Math.sin(now / 600 + i);
        plVals[i] += (idle - plVals[i]) * k;
      }
    }
    for (let i = 0; i < PL_BARS; i++) {
      const b = plVals[i];
      const h = 8 + b * 118;
      c.fillStyle = C(MAIN, 0.35 + b * 0.65);
      c.beginPath();
      c.roundRect(x0 + i * bw, 196 - h, bw * 0.62, h, 3);
      c.fill();
    }

    const cur = PL.audio?.currentTime ?? 0;
    const dur = PL.audio?.duration || 0;
    if (dur) setSceneProgress(cur / dur);
    c.fillStyle = C(MAIN, 0.2);
    c.fillRect(70, 212, 340, 5);
    if (dur) {
      c.fillStyle = C(ACC, 1);
      c.fillRect(70, 212, 340 * (cur / dur), 5);
    }

    c.fillStyle = C(MAIN, 1);
    if (live) {
      c.fillRect(226, 38, 10, 28);
      c.fillRect(246, 38, 10, 28);
    } else {
      c.beginPath();
      c.moveTo(228, 36);
      c.lineTo(258, 52);
      c.lineTo(228, 68);
      c.closePath();
      c.fill();
    }

    const fmt = (s: number) => `${pad2((s / 60) | 0)}:${pad2(s % 60 | 0)}`;
    font(c, 500, 13);
    c.textBaseline = 'middle';
    c.fillStyle = C(MAIN, 0.55);
    // the times flank the track rather than sit under it: on a narrow phone the legible sizes
    // leave no room for a separate row between the track, the title and the hint
    c.textAlign = 'right';
    label(c, fmt(cur), 62, 215);
    c.textAlign = 'left';
    label(c, dur ? fmt(dur) : '--:--', 418, 215);

    c.textAlign = 'center';
    c.fillStyle = C(MAIN, 0.65);
    const pos = PL.list.length > 1 ? `[${PL.idx + 1}/${PL.list.length}] ` : '';
    fitText(c, PL.name ? pos + PL.name.slice(0, 40) : t('scPlLoad'), 240, 238, 440, 600, 15);
    caption(c, t('scPlHint'), C(MAIN, 0.55), 260, 11);
  },
};

export const APPS = [timer, pomodoro, stopwatch, player];
