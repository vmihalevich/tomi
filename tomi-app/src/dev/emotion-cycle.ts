import { EMOTION_NAMES, variantCount } from '@/face/emotions';
import { setEmotion, getEmotion } from '@/face/state';
import { OVERLAY_IDS, OVERLAYS } from '@/face/overlays';
import { overlayInst, overlayBias, faceView } from '@/face/overlay-state';
import { CHOREO, CHOREO_IDS, isChoreoId } from '@/face/choreography';
import {
  claimOverlays, playChoreo, stopChoreo, activeChoreo, heldOverlays, PRIORITY,
} from '@/behaviour';
import { setAutonomous } from '@/behaviour/autonomous';
import { isOverlayId } from '@/face/overlays';
import type { OverlayId } from '@/face/overlay-types';
import { app } from '@/app/state';
import { startOverlaySheet, stillFrame } from './overlay-sheet';
import { startVerifySheet } from './verify-sheet';
import { startOverlayProbe } from './overlay-probe';
import { startFaceTable } from './face-table';
import { COMBOS } from './overlay-combos';

/**
 * Visual regression harness. Walks every emotion on a fixed interval and prints the
 * name, so the port can be compared frame-for-frame against face-grid-prototype.html.
 * Enable with ?emocycle or ?emocycle=1200 (ms per emotion).
 *
 * Variant 0 is always shown — that's the canonical rendition the prototype has.
 * Add &variants to also step through every alternative rendition of each emotion
 * (those have no prototype reference; they're eyeballed on their own).
 *
 * &only=NAME,NAME narrows the walk to a few faces, which is what you want after adding
 * one: stepping past a hundred emotions to reach it is not a review, it's a wait.
 *
 * The surface overlay layer has modes of its own, because it cannot be reviewed the same
 * way — an overlay has no prototype to compare against, and half of what it does only
 * exists in combination with a face:
 *
 *   &overlays             every element on its own, over a resting face
 *   &combos               every element crossed with a short list of faces
 *   &pairs                the documented combination table, one entry at a time: the face
 *                         that opens each element's gate, next to the element
 *   &stack=a+b+c          one fixed composition against every face in the combo list —
 *                         this is the one that answers "what happens with four at once"
 *   &choreo=mull          play one scripted act; omit the value to walk all of them
 *   ?ovlsheet             a different thing entirely: every element at 1:1 on a ghost face,
 *                         see dev/overlay-sheet.ts
 *   ?ovlprobe             drives the interaction table itself and prints the numbers with a
 *                         verdict, see dev/overlay-probe.ts
 *   ?ovltable             measures what every emotion does to the four gate inputs, which is
 *                         the table an act is written against, see dev/face-table.ts
 *
 * Two of these have headless twins in the same directory, and for a full sweep the twins are
 * the ones to run — a background tab does not animate, so a timed measurement taken behind
 * another window records the resting face for everything and looks like a finished report:
 *
 *   node src/dev/gate-table.mjs --acts   every emotion's gate inputs, plus a verdict per act
 *                                        per gated prop on whether its beats actually move it
 *   node src/dev/probe.mjs               the interaction probe, deterministic, ~3 s
 *   node src/dev/probe.mjs --act <id>    one act's props, clock by clock, beat by beat
 *
 * In every mode the local rule layer is switched off (see setAutonomous): a harness that
 * the bot can interrupt with a spontaneous yawn is not a harness.
 *
 * All modes publish `window.__ovl` — the live view, the bias and every instance's gate and
 * phase, as plain numbers. The gate/phase pair is the only evidence that the layer's central
 * claim is true (a frozen clock resumes where it stopped instead of restarting), and reading
 * it off a screenshot of a HUD is not evidence.
 */

/**
 * Shout about an act that names something that does not exist.
 *
 * `setEmotion` returns silently on an unknown name and the overlay resolver drops an unknown
 * id, so a typo in a step is invisible: the act plays, one beat simply does nothing, and the
 * only symptom is a face that sits still for two seconds. There are no tests on any of this
 * and there will not be, so the harness is where the check belongs — it runs before the walk
 * and costs nothing anybody will ever notice.
 */
function validateActs(): void {
  const bad: string[] = [];
  for (const id of CHOREO_IDS) {
    CHOREO[id].steps.forEach((s, i) => {
      if (s.emotion && !EMOTION_NAMES.includes(s.emotion)) {
        bad.push(`${id}[${i}]: no emotion ${s.emotion}`);
      }
      for (const o of s.overlays ?? []) {
        if (!isOverlayId(o)) bad.push(`${id}[${i}]: no overlay ${o}`);
      }
    });
  }
  if (bad.length) console.error(`[emocycle] broken acts:\n  ${bad.join('\n  ')}`);
  else console.info(`[emocycle] ${CHOREO_IDS.length} acts, every name resolves`);
}

/** what a HUD line about one overlay says */
function line(id: OverlayId): string {
  const i = overlayInst(id);
  return `${id} a${i.intensity.toFixed(2)} g${i.gate.toFixed(2)} p${i.phase.toFixed(2)}`;
}

interface OvlTrace {
  t: number;
  emotion: string;
  choreo: string | null;
  held: readonly OverlayId[];
  view: Record<string, number | string>;
  bias: Record<string, number>;
  insts: Record<string, { a: number; gate: number; phase: number }>;
}

/** one sample of one instance's clock, for `__ovlWatch` */
interface PhaseSample {
  t: number;
  emotion: string;
  choreo: string | null;
  gate: number;
  phase: number;
  a: number;
}

function publishDebug(): void {
  const w = window as unknown as {
    __ovl?: () => OvlTrace;
    __ovlSet?: (ids: string, face?: string) => readonly OverlayId[];
    __ovlPlay?: (id: string) => boolean;
    __ovlWatch?: (id: string, ms?: number, every?: number) => Promise<PhaseSample[]>;
    __ovlStill?: (ids: string, face?: string, seconds?: number) => string;
  };

  /**
   * A still PNG of one composition, rendered synchronously: `__ovlStill('song', '5', 4)`.
   *
   * Published from here rather than only from the sheet page, because the whole point of it is
   * to be reachable when nothing is animating — see `stillFrame` in dev/overlay-sheet.ts. The
   * data URL is meant to be pulled out of the page and written to a file.
   */
  w.__ovlStill = (ids, face = '1', seconds = 4) =>
    stillFrame(
      ids.split('+').map((s) => s.trim()).filter((s): s is OverlayId => isOverlayId(s)),
      face,
      seconds,
    );

  /**
   * Record one element's clock over time: `await __ovlWatch('thoughts', 12000)`.
   *
   * The layer's central claim — a shut gate freezes the phase where it is and the animation
   * carries on from the same place, rather than restarting — is a statement about a number
   * over time, and a HUD showing that number now cannot evidence it. Neither can a
   * screenshot. This returns the series, so the proof for an act is a quotable trace rather
   * than a description of one.
   *
   * Samples on a timer, not per frame: the phase is advanced inside `stepOverlays`, so any
   * cadence slower than the frame sees every change, and 150 ms over twelve seconds is
   * eighty rows — short enough to read and dense enough that a step boundary lands inside it.
   */
  w.__ovlWatch = async (id, ms = 12_000, every = 150) => {
    const out: PhaseSample[] = [];
    if (!isOverlayId(id)) return out;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      await new Promise((r) => setTimeout(r, every));
      const i = overlayInst(id);
      out.push({
        t: +(performance.now() / 1000).toFixed(2),
        emotion: getEmotion(),
        choreo: activeChoreo(),
        gate: +i.gate.toFixed(3),
        phase: +i.phase.toFixed(3),
        a: +i.intensity.toFixed(2),
      });
    }
    return out;
  };

  /**
   * Put an arbitrary composition on screen: `__ovlSet('sun+sunglasses', 'SMUG')`.
   *
   * The URL modes walk; this one holds. Checking a claim like "tinted glass cancels the
   * sun's squint" means reading one number with one thing on and then with two, and doing
   * that by waiting for a walk to come round again is how a check gets skipped. Goes through
   * the arbiter like everything else, so it is the same road the model uses.
   */
  w.__ovlSet = (ids, face) => {
    const list = ids.split('+').map((s) => s.trim()).filter((s): s is OverlayId => isOverlayId(s));
    if (face) setEmotion(face, 0);
    claimOverlays(list, { priority: PRIORITY.ai, holdMs: 600_000 });
    return heldOverlays();
  };
  w.__ovlPlay = (id) => {
    stopChoreo();
    return playChoreo(id, { priority: PRIORITY.ai });
  };

  w.__ovl = (): OvlTrace => {
    const now = performance.now();
    const v = faceView(now);
    const insts: OvlTrace['insts'] = {};
    for (const id of OVERLAY_IDS) {
      const i = overlayInst(id);
      if (i.intensity < 0.004) continue;
      insts[id] = {
        a: +i.intensity.toFixed(3),
        gate: +i.gate.toFixed(3),
        phase: +i.phase.toFixed(3),
      };
    }
    const b = overlayBias();
    return {
      t: +now.toFixed(1),
      emotion: getEmotion(),
      choreo: activeChoreo(),
      held: heldOverlays(),
      view: {
        lookUp: +v.lookUp.toFixed(3), gazeUp: +v.gazeUp.toFixed(3), lookX: +v.lookX.toFixed(3),
        closed: +v.closed.toFixed(3), lidT: +v.lidT.toFixed(3),
        mouthOpen: +v.mouthOpen.toFixed(2), mouthCurve: +v.mouthCurve.toFixed(2),
        shake: +v.shake.toFixed(3), emotion: v.emotion,
      },
      bias: {
        lidT: +b.lidT.toFixed(3), lidB: +b.lidB.toFixed(3), blush: +b.blush.toFixed(3),
        browY: +b.browY.toFixed(2), headY: +b.headY.toFixed(2), headRot: +b.headRot.toFixed(4),
        eyeHide: +b.eyeHide.toFixed(3),
      },
      insts,
    };
  };
}

export function startEmotionCycle(): boolean {
  /*
   * The grid-truth sheet goes first, and it pauses the loop itself.
   *
   * It steps the springs and paints its frames synchronously, so the app's own loop stepping
   * the same springs behind it would put a second writer on every measurement — the exact
   * contamination `?ovltable` had to grow a STOLEN column for.
   */
  if (startVerifySheet()) {
    setAutonomous(false);
    publishDebug();
    return true;
  }

  // the contact sheet is its own renderer and does not want the app's loop running behind it
  if (startOverlaySheet()) {
    app.paused = true;
    setAutonomous(false);
    publishDebug();
    return true;
  }

  const p = new URLSearchParams(location.search);
  // Nothing below here may run for a normal visitor: `setAutonomous(false)` would leave the
  // shipped app with its whole local rule layer switched off, which is a silent and total
  // regression. One gate, checked before anything is touched.
  if (!p.has('emocycle') && !p.has('ovlprobe') && !p.has('ovltable')) return false;

  setAutonomous(false);
  publishDebug();
  validateActs();

  // both of these drive the real layer through the real arbiter, so the loop keeps running
  if (startOverlayProbe()) return true;
  if (startFaceTable()) return true;

  const ms = Number(p.get('emocycle')) || 1500;
  const withVariants = p.has('variants');
  const only = (p.get('only') ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  const hud = document.createElement('div');
  hud.style.cssText =
    'position:fixed;top:70px;left:50%;transform:translateX(-50%);z-index:99;' +
    'font:700 13px/1.6 "JetBrains Mono",monospace;color:#fff;text-align:center;' +
    'background:rgba(0,0,0,.7);padding:8px 14px;border:1px solid rgba(255,255,255,.25);' +
    'pointer-events:none;white-space:pre';
  document.body.appendChild(hud);

  // ---- the acts: their own loop, because a script owns its own timing ----
  if (p.has('choreo')) {
    const want = p.get('choreo') ?? '';
    const acts = isChoreoId(want) ? [want] : CHOREO_IDS;
    let ai = 0;
    const start = (): void => {
      stopChoreo();
      playChoreo(acts[ai % acts.length], { priority: PRIORITY.ai });
      ai++;
    };
    start();
    // long enough for a looping act to go round twice; ArrowRight jumps to the next one
    const id = setInterval(start, Math.max(8000, ms * 8));
    const tick = setInterval(() => {
      const live = heldOverlays();
      hud.textContent =
        `${activeChoreo() ?? '—'}  ${getEmotion()}\n` +
        // the acceptance criterion, in numbers: the gate goes to 0 and the phase stops
        (live.length ? live.map(line).join('\n') : 'overlays: —');
    }, 100);
    addEventListener('keydown', (e) => {
      if (e.code === 'Space') {
        app.paused = !app.paused;
        e.preventDefault();
      }
      if (e.code === 'ArrowRight') start();
    });
    addEventListener('beforeunload', () => {
      clearInterval(id);
      clearInterval(tick);
    });
    console.info(`[emocycle] acts: ${acts.join(', ')}`);
    return true;
  }

  // ---- overlays, alone, crossed with faces, or stacked ----
  const stack = (p.get('stack') ?? '')
    .split('+')
    .map((s) => s.trim())
    .filter((s): s is OverlayId => isOverlayId(s));
  const overlayMode = p.has('overlays') || p.has('combos') || p.has('pairs') || stack.length > 0;
  const COMBO_FACES = [
    'NEUTRAL', 'HAPPY', 'LAUGHING', 'SAD', 'ANGRY', 'THINKING', 'WRITING', 'SLEEPING',
    'SHY', 'SMUG', 'WORRIED', 'SURPRISED',
  ];

  interface Step {
    name: string;
    variant: number;
    overlays: readonly OverlayId[];
    note?: string;
  }
  const steps: Step[] = [];

  if (p.has('pairs')) {
    // the combination table, as steps: each entry is the face that opens the gate
    for (const cb of COMBOS) {
      if (only.length && !cb.ids.some((id) => only.includes(id.toUpperCase()))) continue;
      for (const face of cb.faces) steps.push({ name: face, variant: 0, overlays: cb.ids, note: cb.expect });
    }
  } else if (stack.length) {
    for (const f of COMBO_FACES) steps.push({ name: f, variant: 0, overlays: stack });
  } else if (overlayMode) {
    const ids = only.length
      ? OVERLAY_IDS.filter((id) => only.includes(id.toUpperCase()))
      : OVERLAY_IDS;
    const faces = p.has('combos') ? COMBO_FACES : ['NEUTRAL'];
    for (const id of ids) {
      for (const f of faces) steps.push({ name: f, variant: 0, overlays: [id] });
    }
  } else {
    const names = only.length ? EMOTION_NAMES.filter((n) => only.includes(n)) : EMOTION_NAMES;
    for (const name of names) {
      const n = withVariants ? variantCount(name) : 1;
      for (let v = 0; v < n; v++) steps.push({ name, variant: v, overlays: [] });
    }
  }

  let i = 0;
  let head = '';
  const show = (): void => {
    const s = steps[i % steps.length];
    setEmotion(s.name, s.variant);
    // through the arbiter, not through setOverlays: the harness should exercise the same
    // road the model and the rule layer use, or it is testing something else
    claimOverlays(s.overlays, { priority: PRIORITY.ai, holdMs: ms + 600 });
    const v = s.variant ? ` · v${s.variant}` : '';
    const o = s.overlays.length ? `  +${s.overlays.join('+')}` : '';
    const z = s.overlays.length ? ` [${OVERLAYS[s.overlays[0]].z}]` : '';
    head = `${(i % steps.length) + 1}/${steps.length}  ${s.name}${v}${o}${z}` +
      (s.note ? `\n${s.note}` : '');
    i++;
  };

  show();
  const id = setInterval(show, ms);
  // the gate and phase readout runs faster than the walk: a frozen clock is only visible as
  // a number that has stopped moving while everything around it has not
  const tick = setInterval(() => {
    const live = heldOverlays();
    hud.textContent = head + (live.length ? `\n${live.map(line).join('\n')}` : '');
  }, 100);

  // space pauses the walk, arrows step by hand
  addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      app.paused = !app.paused;
      e.preventDefault();
    }
    if (e.code === 'ArrowRight') show();
    if (e.code === 'ArrowLeft') {
      i = (i - 2 + steps.length) % steps.length;
      show();
    }
  });

  addEventListener('beforeunload', () => {
    clearInterval(id);
    clearInterval(tick);
  });
  console.info(`[emocycle] ${steps.length} steps, ${ms}ms each; current: ${getEmotion()}`);
  return true;
}
