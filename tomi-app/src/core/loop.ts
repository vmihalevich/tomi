import { view, src, txtL, viewT } from './canvas';
import { composite, setTxtOn } from './effects';
import { stepColors } from './grid';
import { stepLayout, faceV, contV, MINI_FACE } from './layout';
import { S } from '@/settings/store';
import { app } from '@/app/state';
import { ttsAvailable } from '@/audio/tts';
import { drawFace } from '@/face/face';
import {
  stepFace, setEmotion, getEmotion, getEmotionStart, mouth, GB, timing,
  randNeutral, isTransient, transientMs,
} from '@/face/state';
import { currentScene } from '@/scenes/registry';
import { beginSceneText, endSceneText, drawCloseChip } from '@/scenes/draw';
import { EMOTIONS, pinVariant } from '@/face/emotions';
import { resolveEmotion } from '@/face/emotion-families';
import { LIPSYNC, GAZE_OSC, type LipsyncMode, type GazeOsc } from './loop-model';
import {
  tickBehaviour, noteActivity, initPresence, claimFace, releaseFace, settleAfterSequence, PRIORITY,
} from '@/behaviour';
// imported from the module rather than the barrel: `behaviour/index.ts` belongs to another
// change in flight, and one integration step is better than two
import { tickSpeech } from '@/behaviour/speech-channel';

/** `amplitude * wave(now / divisorMs)` — the one shape every non-arc gaze oscillator takes. */
const oscAt = (
  o: { readonly wave: 'sin' | 'cos'; readonly divisorMs: number; readonly amplitude: number },
  now: number,
): number => (o.wave === 'cos' ? Math.cos(now / o.divisorMs) : Math.sin(now / o.divisorMs)) * o.amplitude;

/** c is null when the reply is hidden (voice-only) — phases still advance, nothing is drawn */
type ContentDraw = (c: CanvasRenderingContext2D | null, now: number, mode: 0 | 1 | 2 | 3) => void;

/** the text renderer is injected by the UI layer so the loop doesn't depend on chat */
let drawText: ContentDraw | null = null;
export function setTextRenderer(fn: ContentDraw): void {
  drawText = fn;
}

// ---- emotion sequencing (AI can queue several emotions) ----
let emoSeq: { name: string; sec: number }[] = [];
let emoSeqUntil = 0;

/** Play a sequence; sec 0 holds until something else changes the face. */
export function queueEmotions(list: { name: string; sec: number }[]): void {
  const known = list.filter((e) => e.name in EMOTIONS);
  // sec 0 holds forever, so nothing queued behind it could ever play — cut the dead tail
  const hold = known.findIndex((e) => e.sec <= 0);
  emoSeq = hold < 0 ? known : known.slice(0, hold + 1);
  if (!emoSeq.length) emoSeq = [{ name: randNeutral(), sec: 0 }];
  emoSeqUntil = 0;
  advanceSeq(performance.now());
}

/** A sequence is still stepping: steps queued, or the current one has a deadline. */
export const sequenceQueued = (): boolean => emoSeq.length > 0 || emoSeqUntil > 0;

function advanceSeq(now: number): void {
  const next = emoSeq.shift();
  if (!next) return;
  // A one-shot is held no longer than it plays: past its own length its motion has ended
  // and the face would sit frozen in the gesture's pose until the deadline.
  const holdMs = next.sec > 0
    ? Math.min(Math.min(999, next.sec) * 1000, transientMs(next.name) ?? Infinity)
    : 0;
  // set the deadline before selecting: an active sequence must own the timing,
  // otherwise a transient's auto-revert fires mid-sequence and flashes a stale face
  emoSeqUntil = holdMs ? now + holdMs : 0;
  // through the arbiter, at the top priority: what the model asked for outranks idle
  // behaviour and the drift, and — for a while — auto-sleep too
  claimFace(next.name, { priority: PRIORITY.ai, holdMs: holdMs || undefined });
}

// transient states (yawn, cough, hit) play once and hand the face back to whatever it was doing
let transTimer: ReturnType<typeof setTimeout> | null = null;
let prevEmotion = 'NEUTRAL';

const emotionHooks: (() => void)[] = [];
export function onEmotion(fn: () => void): void {
  emotionHooks.push(fn);
}

/** `revertTo` overrides where a transient hands the face back — the current emotion by default. */
export function selectEmotion(asked: string, revertTo?: string): void {
  // aliases resolve here, so the face state and every name-keyed table see canonical names
  const r = resolveEmotion(asked);
  if (r?.variant !== undefined) pinVariant(r.name, r.variant);
  const name = r?.name ?? asked;
  const ms = transientMs(name);
  // a repeat of the transient on screen restarts its hold; the face it hands back to stays,
  // since the current face is the transient itself and is never recorded as `prevEmotion`
  if (ms && !emoSeqUntil) {
    if (revertTo) prevEmotion = revertTo;
    else if (!isTransient(getEmotion())) prevEmotion = getEmotion();
    if (transTimer) clearTimeout(transTimer);
    transTimer = setTimeout(() => {
      if (getEmotion() === name) selectEmotion(prevEmotion);
    }, ms);
  }
  setEmotion(name);
  for (const fn of emotionHooks) fn();
}

// ---- the loop ----
/** whether anything painted into the text overlay, so the next frame knows to clear it */
let txtDirty = false;
let lastT = performance.now();
let frames = 0;
let fpsT = lastT;

/** when the next drawn frame is due, and the measured interval between display ticks */
let dueAt = 0;
let refresh = 1000 / 60;
let lastTick = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  if (app.paused) return;
  /*
   * A companion app gets left open in a background tab for hours.
   *
   * Chrome stops serving rAF to a hidden tab on its own, so on Chrome this costs nothing and
   * saves nothing. It is here for the engines that keep serving it, and for the case Chrome
   * does *not* cover: a window that is fully occluded by another one is still "visible" to
   * some builds, and burning a core to redraw a face nobody can see is the one failure mode
   * of this app that a user would feel as heat rather than see on screen.
   */
  if (document.hidden) return;

  // a sleeping face barely moves — halve the frame rate and save the battery
  const asleep = getEmotion() === 'SLEEPING' && app.scene === 'face' && !app.chatActive && !app.speaking;
  const cap = asleep ? Math.min(S.fpsCap || 30, 30) : S.fpsCap;

  // Track the display's own tick so the cap can be honoured on panels faster than 60 Hz.
  if (lastTick) {
    const gap = now - lastTick;
    if (gap > 1 && gap < 100) refresh += (gap - refresh) * 0.1;
  }
  lastTick = now;

  if (cap) {
    const iv = 1000 / cap;
    /*
     * Draw on the tick *nearest* the deadline, not the first one past it.
     *
     * The old test was "has 1000/cap - 2 ms passed", which on a 144 Hz panel is satisfied
     * only by the third tick (20.8 ms): a 60 fps cap delivered 48 fps, and a 30 fps cap
     * delivered 24. Allowing a frame that is up to half a display tick early picks the
     * second tick instead, so the cap lands within a few percent of the number asked for
     * on 60, 120 and 144 Hz alike.
     */
    if (now < dueAt - refresh * 0.5) return;
    // ride the ideal cadence rather than the drawn timestamps, so the rate does not sag by
    // a tick per frame — but give up on catching up if the gap grew past a whole interval
    dueAt = (dueAt && now - dueAt < iv ? dueAt : now) + iv;
  } else dueAt = 0;

  let dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  if (app.slowMo) dt *= 0.25;

  const sc = src.ctx;
  sc.setTransform(1, 0, 0, 1, 0, 0);
  sc.clearRect(0, 0, view.CWD, view.CHD);
  const tctx = txtL.ctx;
  // The overlay is only written when a reply is on screen with `textOverlay` on, and only
  // read back when `txtOn`. Clearing it unconditionally cost a full-screen pass on every
  // frame of the common face-only case, so it is cleared only when something actually
  // painted into it — which is what `txtDirty` records. The transform reset belongs to the
  // clear: every other write to this layer sets its own.
  if (txtDirty) {
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.clearRect(0, 0, view.CWD, view.CHD);
    txtDirty = false;
  }
  setTxtOn(false);

  // voice-only mode can suppress the on-screen reply entirely
  const hideTxt = S.hideText && S.voiceOn && ttsAvailable();
  const showingText = (app.chatActive && !hideTxt) || app.scene === 'text';
  const hasContent = (app.chatActive && !hideTxt) || app.scene !== 'face';
  const L = stepLayout(dt, hasContent, showingText);

  tickBehaviour(now);
  // reaps an expired mouth and kills speech the moment the face falls asleep
  tickSpeech(now);

  // ---- face physics ----
  if (L.fullFace || L.miniMode) {
    const emo = getEmotion();
    const still = emo === 'SLEEPING' || emo === 'SNOOZY';
    // 2-4x rarer than a human blink so it reads alive without being busy;
    // an occasional quick double-blink keeps it from feeling metronomic
    if (app.idleBlink && !still && now > timing.nextBlink) {
      timing.blinkStart = now;
      timing.nextBlink = now + (Math.random() < 0.14 ? 350 : 6500 + Math.random() * 6500);
    }
    /*
     * The random saccade used to be here. **`behaviour/gaze.ts` is now the only writer of
     * `gz` and of `timing.nextSac` in the application** — do not add a second one.
     *
     * There were three: this block, `followPointer` and `wander`, all writing the same pair of
     * springs on three independent clocks. The visible symptom was that following the cursor
     * only ever lasted about a second and a half before the eyes jumped somewhere random,
     * because nothing here ever consulted the other two. That is the same failure the face
     * itself lived through with six writers, and the same fix: one owner, ranked internally
     * (pointer > wander > saccade > still).
     *
     * The blink schedule above stays: `timing.blinkStart`/`nextBlink` have one author already
     * (`face/life.ts` composes the cluster, this is only its clock — see the note on `timing`).
     */
    /*
     * The speaking mouth used to be the first branch of this chain:
     * `if (app.speaking) mouth.mOpen.t = 13 + 9 * Math.sin(now / 70)`.
     *
     * It is now a draw-time modulation in `face/speech.ts` and writes no spring at all — one
     * sine on one target could not express five speeds or eight moods, and a spring settling
     * in ~120 ms cannot follow a mouth whose fastest setting opens and shuts in 110–160 ms.
     * Deleting it also removed the two `setEmotion(getEmotion())` calls in the audio layer
     * that existed solely to re-aim the springs this line had hijacked.
     *
     * The three emotion mouths below are unaffected: they still own their own targets, and
     * speech now composes on top of them instead of replacing them.
     */
    // the chewing/coughing/singing mouths and the gaze oscillators: tables in core/loop-model.ts
    const lip = (LIPSYNC as Record<string, LipsyncMode | undefined>)[emo];
    if (lip) {
      mouth.mOpen.t =
        lip.wave === 'gate'
          ? lip.base + (Math.sin(now / lip.divisorMs) > lip.threshold ? lip.addWhenAbove : 0)
          : lip.base + lip.amplitude * Math.sin(now / lip.divisorMs);
    }

    const go = (GAZE_OSC as Record<string, GazeOsc | undefined>)[emo];
    if (go?.kind === 'arc') {
      // one slow arc across the top of the eye, driven by progress through the transient
      const p = Math.min(1, (now - getEmotionStart()) / (transientMs(emo) ?? go.fallbackMs));
      GB.gbx.t = go.x.amplitude * Math.cos(Math.PI * p);
      GB.gby.t = go.y.amplitude * Math.sin(Math.PI * p) + go.y.bias;
    } else if (go) {
      GB.gbx.t = oscAt(go.x, now);
      if ('y' in go) GB.gby.t = oscAt(go.y, now);
    }

    stepFace(dt);
  }

  // ---- content pass ----
  if (hasContent || L.echo) {
    if (showingText || L.echo) {
      const cc = S.textOverlay ? tctx : sc;
      viewT(cc, contV);
      if (L.miniMode) {
        viewT(sc, contV);
        // one definition, because `zoneAt` hit-tests this same rect: see MINI_FACE
        drawFace(now, dt, MINI_FACE.k, MINI_FACE.ox, MINI_FACE.oy);
      }
      drawText?.(cc, now, L.textMode);
      if (cc === tctx) txtDirty = true;
      setTxtOn(S.textOverlay);
    } else if (L.sceneOn) {
      viewT(sc, contV);
      const scene = currentScene();
      beginSceneText();
      scene?.draw({ c: sc, now, dt });
      if (scene && !scene.ownExit && !app.voiceMode) drawCloseChip(sc);
      if (endSceneText()) txtDirty = true;
    }
  }

  // voice-only: advance the reply's phases without drawing it
  if (app.chatActive && hideTxt) drawText?.(null, now, 0);

  // ---- face pass ----
  if (L.fullFace) {
    viewT(sc, faceV);
    drawFace(now, dt);
  }

  // ---- emotion sequence ----
  if (emoSeqUntil && now > emoSeqUntil) {
    emoSeqUntil = 0;
    // transients suppress their auto-revert while a sequence runs, so the deadline
    // is the only thing that hands the face back — revert unconditionally
    if (emoSeq.length) advanceSeq(now);
    else {
      // the model's hold is over: the face settles down through its own family
      // (behaviour/mood-hold.ts) rather than snapping to an unrelated calm face
      releaseFace(PRIORITY.ai);
      settleAfterSequence();
    }
  }

  stepColors(dt);
  composite();

  frames++;
  if (now - fpsT > 500) {
    app.fps = Math.round((frames * 1000) / (now - fpsT));
    frames = 0;
    fpsT = now;
  }
}

export function startLoop(): void {
  addEventListener('pointerdown', noteActivity);
  addEventListener('keydown', noteActivity);
  initPresence();
  requestAnimationFrame(frame);
}
