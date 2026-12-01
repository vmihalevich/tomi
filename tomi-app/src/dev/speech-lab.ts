import { app } from '@/app/state';
import { mouth, MOUTH_KEYS, getEmotion } from '@/face/state';
import { MOUTH_BASE } from '@/face/params';
import { EMOTION_NAMES } from '@/face/emotions';
import { speechMouth, speechTrace, startSpeech } from '@/face/speech';
import {
  SPEECH_MOODS, SPEECH_SPEEDS, SPEEDS, clampSpeechMs, isSpeechMood, isSpeechSpeed,
  type SpeechMood, type SpeechSpeed,
} from '@/face/speech-shape';
import { speakMouth, stopMouth, speechOwner } from '@/behaviour/speech-channel';
import { claimFace, PRIORITY } from '@/behaviour';
import { setAutonomous } from '@/behaviour/autonomous';
import type { MouthAll } from '@/face/types';

/**
 * The speaking-mouth lab: `?speech`.
 *
 * Forty combinations — five speeds × eight moods — walked one at a time over a resting face,
 * because the only way anyone is going to judge eight moods is by eye and the only way to be
 * sure all forty *work* is to see all forty.
 *
 *   ?speech                    walk all 40, 3.2 s each
 *   ?speech=6000               … at a different duration per combination
 *   ?speech&hold=ANGRY         pin an emotion under the mouth: this is the mode that shows
 *                              **composition**, which is the whole claim of the mood table.
 *                              An angry face with a laughing mouth is the acceptance test,
 *                              not a curiosity
 *   ?speech&hold=HUMMING       one of the ten emotions whose mouth face/drive.ts already
 *                              drives — the collision that a spring-target implementation
 *                              would have had and this one does not
 *   ?speech&speed=vfast        pin one speed and walk only the moods
 *   ?speech&mood=laughing      pin one mood and walk only the speeds
 *   ?speech&speed=vslow&mood=laughing   pin both: one combination, repeating
 *
 * Space pauses. ←/→ step the *speech clock* by 40 ms, which is how one syllable gets taken
 * apart: the step restarts the engine with the same PRNG seed and an origin shifted so the
 * requested instant lands on this frame, then lets exactly one frame draw. Without the fixed
 * seed each press would show a different syllable and the step would be useless.
 *
 * `window.__speech()` publishes the whole state as plain numbers, including the composed
 * mouth. That is deliberate and not a convenience: the acceptance criteria are numeric — the
 * mouth returns to the emotion's own parameters to 1e-6, `vslow` holds a shape for ≥ 300 ms,
 * `vfast` holds none — and reading any of that off a screenshot of a HUD is not evidence. For
 * the same reason the exhaustive sweep is headless and lives in `src/dev/speech-probe.mjs`:
 * a background tab does not animate, and a timed measurement taken behind another window
 * records a resting mouth for everything and looks like a finished report.
 */

/** the seed the harness pins, so a stepped measurement is repeatable */
const LAB_SEED = 0x5eed;

/** scratch for the published mouth — the harness allocates once, like the renderer does */
const M: MouthAll = { ...MOUTH_BASE };

interface SpeechDebug {
  t: number;
  syllable: number;
  state: string;
  pause: boolean;
  mood: SpeechMood;
  speed: SpeechSpeed;
  emotion: string;
  owner: string;
  left: number;
  amp: number;
  strength: number;
  m: Record<string, number>;
  /** the springs' own mouth, so "did it come back exactly" is one subtraction away */
  carrier: Record<string, number>;
}

/**
 * The live mouth, composed exactly the way `face/face.ts` composes it.
 *
 * Copies the springs into the scratch and runs `speechMouth` over it — the shipped path, not
 * a reimplementation of it, because a harness that measures its own arithmetic measures
 * nothing.
 */
function trace(): SpeechDebug {
  const now = performance.now();
  const carrier: Record<string, number> = {};
  for (const k of MOUTH_KEYS) {
    M[k] = mouth[k].x;
    carrier[k] = mouth[k].x;
  }
  speechMouth(M, now);
  const t = speechTrace();
  const m: Record<string, number> = {};
  for (const k of MOUTH_KEYS) m[k] = M[k];
  return {
    t: +t.t.toFixed(1),
    syllable: t.syllable,
    state: t.path.join('→'),
    pause: t.pause,
    mood: t.mood,
    speed: t.speed,
    emotion: getEmotion(),
    owner: speechOwner(),
    left: +t.left.toFixed(1),
    amp: +t.amp.toFixed(4),
    strength: +t.strength.toFixed(4),
    m,
    carrier,
  };
}

export function startSpeechLab(): boolean {
  const p = new URLSearchParams(location.search);
  // One gate, checked before anything is touched: `setAutonomous(false)` in a shipped app
  // would switch off the entire local rule layer, silently and completely.
  if (!p.has('speech')) return false;

  setAutonomous(false);

  const w = window as unknown as { __speech?: () => SpeechDebug };
  w.__speech = trace;

  const dwell = clampSpeechMs(Number(p.get('speech')) || 3200);
  const pinSpeed = p.get('speed');
  const pinMood = p.get('mood');
  const speeds: readonly SpeechSpeed[] =
    pinSpeed && isSpeechSpeed(pinSpeed) ? [pinSpeed] : SPEECH_SPEEDS;
  const moods: readonly SpeechMood[] =
    pinMood && isSpeechMood(pinMood) ? [pinMood] : SPEECH_MOODS;
  const hold = (p.get('hold') ?? '').toUpperCase();
  const holdEmotion = EMOTION_NAMES.includes(hold) ? hold : '';
  if (hold && !holdEmotion) console.error(`[speech] no emotion ${hold}`);

  const hud = document.createElement('div');
  hud.style.cssText =
    'position:fixed;top:70px;left:50%;transform:translateX(-50%);z-index:99;'
    + 'font:700 12px/1.55 "JetBrains Mono",monospace;color:#fff;text-align:left;'
    + 'background:rgba(0,0,0,.72);padding:8px 14px;border:1px solid rgba(255,255,255,.25);'
    + 'pointer-events:none;white-space:pre';
  document.body.appendChild(hud);

  let si = 0;
  let mi = 0;
  let stepT = -1;

  function label(): string {
    return `${speeds[si]} · ${moods[mi]} · ${dwell}ms`;
  }

  function begin(): void {
    // The emotion is re-claimed on every combination rather than once, and that is a check
    // rather than housekeeping: an open-ended claim yields after OPEN_ENDED_MS, and the
    // criterion being demonstrated here is that speech never touches the emotion at all.
    if (holdEmotion) claimFace(holdEmotion, { priority: PRIORITY.ai });
    speakMouth({ ms: dwell, speed: speeds[si], mood: moods[mi], tag: 'lab' });
    stepT = -1;
  }

  function next(): void {
    mi++;
    if (mi >= moods.length) {
      mi = 0;
      si = (si + 1) % speeds.length;
    }
    begin();
  }

  /**
   * Show the speech at `t` ms after its start, and only that frame.
   *
   * The engine reads the wall clock, so the way to pin it is to move the *origin*: restart
   * with `at` in the past by exactly `t`. `seed` keeps the schedule identical across presses,
   * which is the difference between stepping through one syllable and being shown a new one
   * every time.
   */
  function step(delta: number): void {
    const t = speechTrace();
    if (stepT < 0) stepT = t.live ? t.t : 0;
    stepT = Math.max(0, Math.min(dwell - 1, stepT + delta));
    startSpeech({
      ms: dwell,
      speed: speeds[si],
      mood: moods[mi],
      at: performance.now() - stepT,
      seed: LAB_SEED,
    });
    // let exactly one frame through: the loop returns before drawing anything while paused,
    // so a step with the app paused would change the numbers and not the picture
    app.paused = false;
    requestAnimationFrame(() => requestAnimationFrame(() => { app.paused = true; }));
  }

  begin();
  const cycle = setInterval(() => {
    if (app.paused) return;
    next();
  }, dwell + 320);

  const tick = setInterval(() => {
    const d = trace();
    const sp = SPEEDS[d.speed];
    const num = (k: string): string => (d.m[k] ?? 0).toFixed(2).padStart(7);
    hud.textContent = [
      `${label()}${holdEmotion ? `  under ${holdEmotion}` : ''}`,
      `t ${d.t.toFixed(0).padStart(6)}  left ${d.left.toFixed(0).padStart(6)}`
      + `  syl ${String(d.syllable).padStart(4)}${d.pause ? ' PAUSE' : ''}`,
      `${sp.sps} syl/s · ${sp.paths[0].length} states · ${sp.env} · os ${sp.overshoot}`,
      `path ${d.state}`,
      `amp ${d.amp.toFixed(3)}  strength ${d.strength.toFixed(3)}  emotion ${d.emotion}`,
      `mOpen${num('mOpen')}  mW${num('mW')}  mCorner${num('mCorner')}`,
      `mLip ${num('mLip')}  mTeeth${num('mTeeth')}  mTongue${num('mTongue')}`,
      `mRound${num('mRound')}  mTaper${num('mTaper')}  mCurve${num('mCurve')}`,
      stepT >= 0
        ? `STEPPED to ${stepT.toFixed(0)} ms — ←/→ 40 ms`
        : 'space pause · ←/→ step 40 ms',
    ].join('\n');
  }, 100);

  addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      app.paused = !app.paused;
      e.preventDefault();
      return;
    }
    if (e.code === 'ArrowRight') step(40);
    if (e.code === 'ArrowLeft') step(-40);
    if (e.code === 'ArrowDown') next();
    if (e.code === 'KeyS') stopMouth();
  });

  addEventListener('beforeunload', () => {
    clearInterval(cycle);
    clearInterval(tick);
  });

  console.info(
    `[speech] ${speeds.length} × ${moods.length} = ${speeds.length * moods.length} combinations`
    + ` at ${dwell} ms${holdEmotion ? `, under ${holdEmotion}` : ''}`,
  );
  return true;
}
