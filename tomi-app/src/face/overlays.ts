import { C } from '@/config/themes';
import { EYE_DX } from './emotion-data';
import { drawDrop, dropPath, DROP_FILL, DROP_HI } from './overlay-art';
import {
  EYEWEAR, EARWEAR, HATS, drawEyewear, drawEarband, drawEarCups, drawHat, drawHalo, drawBulb,
  drawUmbrella, drawPlaster, drawBlanket, type EyewearSpec, type EarwearSpec, type HatSpec,
} from './overlay-worn';
import { drawThermo, drawSpaghetti, drawCloth, drawWheel, drawSpeedo } from './overlay-props';
import {
  drawRain, drawSnow, drawSun, drawNight, drawSpotlight, drawLightning,
  drawConfetti, drawLeaves, drawNotes, drawThoughts, drawDream, drawSnooze,
  drawBubbles, resetBubbles, drawSong, resetSong, drawFlash, drawFever,
  drawDisco, drawGloom, drawQuestion, drawRoad, drawFrost, drawMelt, drawWind, drawGlass,
} from './overlay-sky';
import {
  ART, BIAS, GATE, GLASS, MAX_ACTIVE, EYE_KEEPOUT,
  compileBias, compileGate, gustOf, heatOf, namedGate,
} from './overlay-model';
import {
  drawBlast, drawHorns, drawPoop,
  drawBattery, drawPartyHorn, drawWord, type RoboWord,
} from './overlay-robo';
import { DRIVE_ONSET, DRIVE_SCRIPT, driveSpeedAt } from './choreography';
import type {
  OverlayDef, OverlayId, OverlayDrawCtx, OverlayInst, FaceView, OverlaySlot,
} from './overlay-types';

export { MAX_ACTIVE, EYE_KEEPOUT };

/**
 * The overlay catalogue.
 *
 * Each entry is one separately addressable element: a slot, a z-band, a hint and a draw —
 * plus a gate on the live face and a render-time bias back onto it, which are **not written
 * here**. They are rows of `GATE` and `BIAS` in face/overlay-model.ts and are attached to
 * these definitions at module load (see the pass under `DEFS`). Nothing here knows
 * about emotions, and no emotion knows about any of this — that independence is what lets
 * any element combine with any of the two-hundred-odd faces and produce
 * something neither could produce alone.
 *
 * Families, not entries, are the unit of work, and the counts are taken from `ART` rather than
 * from prose: five words out of `word()`; five pairs of eyewear, two sets of ear cups and eight
 * hats out of three tables in overlay-worn.ts. Adding a hat is a row of HATS. Adding a *kind* of
 * thing is a family, and if the second member of a kind is written as a second drawing function
 * the two will drift apart in line weight inside a week.
 *
 * `hint` is the line that reaches the model. It is one short clause on purpose: the id list
 * is concatenated into every single system prompt, so the layer's size is a permanent
 * per-call tax and a sentence per element would be paid for on every call for the rest of
 * the project's life.
 */

const TAU = Math.PI * 2;

/**
 * The anchors, the keep-out box, the cap, the fade default, and every gate and bias of this
 * catalogue live in `face/overlay-model.ts`; the gates and biases are attached by the
 * load-time pass under `DEFS`.
 */

/**
 * One word across the whole frame — the reference pack's bottom row.
 *
 * A family rather than five entries, for the reason the file gives everywhere else: five
 * separately written captions drift apart in size and weight inside a week, and the *only*
 * thing that differs between these rows is which word it is. Everything that decides whether a
 * caption reads — where it sits, how tall a letter is, how it arrives — is decided once, here.
 *
 * **`fillText` is not an option and this is the row that would have used it.** A glyph at this
 * size draws strokes of 3–8 px, and a stroke under 7.5 px does not exist on the grid — see the
 * note at `overlay-sky.ts`'s question mark, which is the same lesson learned the expensive way.
 * So `drawWord` builds each letter out of thick vector strokes; this row's job is to hand it a
 * letter height (104 px, about fourteen cells) that makes those strokes wide enough to survive.
 *
 * It slams in rather than fading up: 18 % oversize on the first frame, settled by 180 ms. A
 * caption that arrives politely is a caption nobody reads as a shout.
 */
function word(id: OverlayId, w: RoboWord, hint: string): OverlayDef {
  return {
    id,
    z: 'front',
    slot: 'word',
    fade: 0.15,
    hint,
    draw(d) {
      const enter = Math.min(1, d.inst.age / 180);
      drawWord(
        d.c, w, 240, 140, 104 * (1.18 - 0.18 * enter), d.phase,
        C(d.main, 0.95), d.a, C(d.acc, 0.95),
      );
    },
  };
}

/** One row of the EYEWEAR table as a catalogue entry. */
function eyewear(id: OverlayId, spec: EyewearSpec, hint: string): OverlayDef {
  return {
    id,
    z: 'face',
    slot: 'eyewear',
    fade: 0.28,
    hint,
    draw(d) {
      // they drop onto the nose rather than materialising on it
      const drop = (1 - Math.min(1, d.inst.age / 320)) * -34;
      drawEyewear(d.c, spec, EYE_DX, 106 + drop, d.main, d.a);
    },
  };
}

/**
 * One row of the EARWEAR table as a catalogue entry.
 *
 * The band is behind the head and the cups are in front of it — two z-bands, one element.
 * Splitting that into two catalogue entries would let one be worn without the other.
 *
 * The head bobs on the beat — see the `headphones` and `earmuffs` rows of `BIAS`, which are
 * the two biases in the catalogue deliberately immune to their own gate, because a beat that
 * stopped whenever the face did something else would not be a beat.
 */
function earwear(id: OverlayId, spec: EarwearSpec, hint: string): OverlayDef {
  return {
    id,
    z: 'face',
    slot: 'ears',
    fade: 0.35,
    hint,
    drawBack(d) {
      drawEarband(d.c, spec, d.main, d.a);
    },
    draw(d) {
      drawEarCups(d.c, spec, d.main, d.a, 0);
    },
  };
}

/**
 * One row of the HATS table as a catalogue entry.
 *
 * `sway` is the single animation input every hat shares, and a row may hand it something
 * read off the face instead of the clock — which is how the crown ends up slipping on a
 * face that has stopped believing in itself.
 */
function hat(
  id: OverlayId,
  spec: HatSpec,
  hint: string,
  opts: {
    sway?: (phase: number, v: FaceView) => number;
    /** drawn after the hat — the Zs over a nightcap */
    extra?: (d: OverlayDrawCtx) => void;
  } = {},
): OverlayDef {
  return {
    id,
    z: 'face',
    slot: 'hat',
    fade: 0.4,
    hint,
    draw(d) {
      const enter = Math.min(1, d.inst.age / 300);
      const sway = opts.sway ? opts.sway(d.phase, d.view) : Math.sin(d.phase * 0.7);
      d.c.save();
      // it lands on the head from above rather than appearing on it
      d.c.translate(0, (1 - enter) * -46);
      drawHat(d.c, spec, d.main, d.acc, d.a * enter, sway);
      d.c.restore();
      opts.extra?.(d);
    },
  };
}

/**
 * Where the needle is asked to go this frame: the act's own script. `drive`'s five beats carry
 * a target speed each (`ChoreoStep.drive`), sampled on the element's ungated `age` with a small
 * ripple so a cruise is not a constant. The easing in `drawBack` makes the needle travel to it
 * rather than jump.
 */
function driveTarget(inst: OverlayInst): number {
  return driveSpeedAt(DRIVE_SCRIPT, inst.age + DRIVE_ONSET);
}

// ---- the combination table ------------------------------------------------------------
/*
 * Every combination the layer is *designed* to produce, in one place, because a behaviour
 * that emerges from two independent things is exactly the behaviour nobody can find by
 * reading either of them.
 *
 * ── gated on the deliberate gaze ──────────────────────────────────────────────────────
 * thoughts, idea  + PONDERING/INSPIRED  the dots and the bulb only work while the eyes are
 *                                       up (`eureka`, `stargazing`)
 *
 * ── gated on the lids ─────────────────────────────────────────────────────────────────
 * tear            + SAD/CRYING          the drop only rolls out of a lowered lid; wide eyes
 *                                       hold it at the rim
 * sobbing         + SOBBING/DESPAIR     two streams, same rule, heavier
 * dream           + SLEEPY→SLEEPING     the dream drifts only behind shut eyes and freezes
 *                                       where it was when they open (`dream_sequence`)
 *
 * ── gated on the mouth ────────────────────────────────────────────────────────────────
 * notes           + SINGING/VIBING      a wider mouth pushes out a thicker stream of notes
 * song            + SINGING vs shut     *nothing* through a closed mouth — `notes` is music
 *                                       in the room, `song` is music being made
 * song            + downcast mouth      the sharps become flats and the arc goes downward:
 *                                       the same element is a song or a lament
 * bubbles         + any open mouth      bubbles are blown, not emitted: closed mouth, none
 * confetti        + ECSTATIC            falls faster the wider the grin (`birthday`)
 * crown           + downcast mouth      slips askew: majesty is not a hat, it is a posture
 *
 * ── gated on the jitter ───────────────────────────────────────────────────────────────
 * sweatdrop       + NERVOUS/SHAKING     beads run faster the more the face trembles
 * headband        + STRAINING           shifts on a working head, still on a calm one
 * disco           + PARTY               the lights speed up on a face already moving
 *
 * ── gated on the lids, as effort ──────────────────────────────────────────────────────
 * blanket         + SLEEPY→SLEEPING     pulled up to the chin as the eyes close, loose round
 *                                       the shoulders while they are open
 *
 * ── gated on the sideways gaze ────────────────────────────────────────────────────────
 * question        + SEARCHING/SCANNING  it bobs only while the eyes sweep across, so a face
 *                                       staring straight ahead holds the question still
 * halo            + SCHEMING/SMUG       tilts and drops when the eyes slide sideways, which
 *                                       is the difference between innocent and pretending
 *
 * ── driven by how long the mood has lasted ────────────────────────────────────────────
 * question        + emotionMs           the mark grows for four and a half seconds and then
 *                                       brings a second one: the only element in the layer
 *                                       whose picture is the *duration* of a mood
 *
 * ── driven by the blush ───────────────────────────────────────────────────────────────
 * thermometer     + a flushed face      the mercury climbs faster the redder the face
 * fever           + a flushed face      more heat, off the same number — two elements
 *                                       agreeing with no link between them (`sick_day`)
 *
 * ── one overlay reading another ───────────────────────────────────────────────────────
 * sun    × sunglasses/visor  the squint the sun causes is cancelled by tinted glass — the
 *                            payoff of `sun_glare` is a bias going away, not a new picture
 * rain   × umbrella          drops that would land inside the canopy are recycled at the top
 *                            instead of drawn under it, and the rain's downcast bias lifts
 * lightning × rain           strikes twice as often while it is actually raining, and each
 *                            flash squints the eyes through the bias (`thunderstorm`)
 * notes  × headphones        the stream pulls in to the ear cups and starts at ear height:
 *                            "music in the air" becomes "music out of these headphones"
 * thermometer × blanket      reads higher under the covers, and climbs almost three times
 *                            as fast. Neither element knows what the other is for (`sick_day`)
 * fever  × blanket           more heat under a blanket, off a second reading of the same
 *                            intensity — so three elements make one picture of being ill
 * flash  × gloom             a bang in the dark is brighter and comes round twice as often;
 *                            `dread` and `thunderclap` are the same two elements, one order
 * flash  × rain              and more often in the rain, like the lightning
 * disco  × song              the beams pulse harder once notes are actually coming out of
 *                            the mouth: a beat neither element owns (`dance`)
 */

// ---- the catalogue --------------------------------------------------------------------

const DEFS: OverlayDef[] = [
  // ---- a meal ----
  /**
   * Spaghetti: a bowl, a fork, and four strands between them.
   *
   * The one new element whose animation is genuinely two-input, and both inputs are already
   * on screen. The twirl is the gated phase, so the fork turns; the *lift* is the mouth's own
   * opening, so the forkful travels up when the face opens to take it. EATING opens to 12 and
   * a resting face to 7, which is the difference between a bite and a pause — and nothing in
   * an act has to script either one.
   *
   * The bowl sits on the frame's bottom edge, so the strands hang down the right-hand column
   * and the fork's own travel stops 14 px short of the mouth box's floor at the top of a
   * bite: a forkful you cannot see arrive is not worth animating.
   */
  {
    id: 'spaghetti',
    z: 'front',
    slot: 'body',
    fade: 0.32,
    hint: 'a bowl of spaghetti — the forkful rises when its mouth opens',
    draw(d) {
      const enter = Math.min(1, d.inst.age / 340);
      const lift = Math.min(1, Math.max(0, (d.view.mouthOpen - 5) / 9));
      // y 250, not 272: at 272 the bowl's whole body was below the frame and only its rim and
      // the pile in it were on screen, so the element had no bowl in it
      drawSpaghetti(
        d.c, 306, 250 + (1 - enter) * 40, d.main, d.acc, d.a * enter,
        d.phase * 1.9, lift,
      );
    },
  },

  // ---- the two chores, and the fourth wall ----
  /**
   * Mopping the floor with a cloth.
   *
   * The owner asked for a cloth rather than a mop, so there is no handle: a rag swinging
   * across the foot of the frame, with the wet arc it has just been over left behind it.
   *
   * The sweep is 190 px wide and lives entirely below y 232, so the whole chore happens under
   * the mouth box. That is not politeness: a rag over the mouth is the occlusion defect three
   * acts already had, and this element is on screen for fifteen seconds at a time.
   */
  {
    id: 'mop',
    z: 'front',
    slot: 'body',
    fade: 0.3,
    hint: 'scrubbing the floor with a cloth',
    draw(d) {
      const enter = Math.min(1, d.inst.age / 300);
      const a = d.a * enter;
      const swing = Math.sin(d.phase * 1.5) * 95;
      const y = 252 + Math.abs(Math.cos(d.phase * 1.5)) * 8 + (1 - enter) * 40;
      /*
       * The wet trail: where the cloth has just been, as one continuous streak.
       *
       * **Measured, because the first version was arithmetic that was not on screen.** It was
       * three separate arcs at `a * 0.3` of `C(main, .55)` — an effective 0.17 of the main
       * colour — 12 px wide and drawn at `y + 14`, which at the foot of the frame puts the
       * stroke's centre at y 266..274 with only its top few pixels inside the 270 px frame.
       * On the grid that came out as **2.0 lit cells at a mean value of 44 of 255**, against
       * the threshold of 26 that counts as lit at all: two dim cells, in the flank of a strip
       * the cloth itself lights 49 of. The montage shows nothing there.
       *
       * Three things were wrong and all three are geometry rather than taste, which is why it
       * is worth keeping rather than deleting — the streak is what makes this a chore instead
       * of a rag waving at the bottom of the frame:
       *
       *  1. **It was outside the frame.** Now at `y + 4`, so a 15 px stroke spans y 248..278
       *     and two cells of it are on screen at every point of the swing.
       *  2. **It was three 19 px stubs, and they were under the rag.** At mid-swing the cloth
       *     travels ~25 px per 0.26 rad, so the three arcs were disjoint dashes — and 0.78 rad
       *     of history reaches 74 px, against a cloth 78 px wide, so the whole trail sat
       *     *inside the rag that made it*. That is why the first attempt at this fix (five
       *     samples, 0.8 rad) moved the strip's cell count by 2.6 and changed nothing: the
       *     stroke was there and the rag was on top of it. Eight samples over 1.68 rad reach
       *     141 px at mid-swing, which clears the rag by two rag-widths.
       *     One polyline, not eight arcs, and it bends with the swing because `sin(p − k)` is
       *     where the cloth *was*.
       *  3. **It was under the threshold.** A wet floor beside a wet rag is the same damp
       *     off-white the rag is, one step down, not a 17% tint of the theme colour.
       *
       * Drawn before the cloth, so the near end of it is covered by the rag that
       * made it and the streak reads as coming out from underneath.
       */
      d.c.save();
      d.c.globalAlpha = a * 0.5;
      d.c.strokeStyle = 'rgba(196,220,234,.92)';
      d.c.lineWidth = 15;
      d.c.lineCap = 'round';
      d.c.lineJoin = 'round';
      d.c.beginPath();
      for (let i = 0; i <= 7; i++) {
        const p = d.phase * 1.5 - i * 0.24;
        const x = 240 + Math.sin(p) * 95;
        if (i === 0) d.c.moveTo(x, y + 4);
        else d.c.lineTo(x, y + 4);
      }
      d.c.stroke();
      d.c.restore();
      drawCloth(d.c, 240 + swing, y + 14, Math.cos(d.phase * 1.5) * 0.22, 78, d.main, a, 0.8);
    },
  },
  /**
   * Wiping the screen — from the inside.
   *
   * The one element in the layer that plays with the fourth wall, and the only one allowed to
   * draw over the eye box, because that is the whole idea: the dirt is on the glass the viewer
   * is looking *through*, so a smear that stops politely short of the face would be a smear
   * that is not on the glass. It hides the eyes honestly through `eyeHide` while the cloth is
   * actually over them.
   *
   * The specks go and stay gone (see `drawGlass`), so the act has an end state: three turns of
   * the cloth and the screen is clean. That is what makes it an act rather than a loop, and it
   * is why `wipe_screen`'s own act runs one lap.
   */
  {
    id: 'wipe_screen',
    z: 'front',
    slot: 'body',
    fade: 0.28,
    hint: 'wiping the screen clean from the inside — the smudges actually come off',
    draw(d) {
      const enter = Math.min(1, d.inst.age / 300);
      const a = d.a * enter;
      const ang = d.phase * GLASS.rate;
      drawGlass(d.c, a, ang / TAU);
      const cx = 240 + Math.sin(ang) * 88;
      const cy = 132 - Math.cos(ang) * 62 + (1 - enter) * 40;
      drawCloth(d.c, cx, cy, Math.sin(ang) * 0.3, 88, d.main, a, 0.15);
    },
  },

  // ---- at the wheel ----
  /**
   * Driving: a wheel, a dial with a needle that sweeps, and the road going past.
   *
   * One element and not three, for the headphones' reason — a speedometer nobody is steering
   * and a road with no car in front of it are each half a picture, and splitting them into
   * catalogue rows would let the model ask for either half. It uses both z-bands the contract
   * offers: the road runs in `back`, behind the head, and the wheel and the dial in `front`.
   *
   * **The speed comes from the act's script.** Each of
   * `drive`'s five beats carries the speed the car should be doing by the end of it, so the
   * needle pulls away, cruises, takes an open stretch, brakes hard for something ahead on
   * ALERT and comes back up to a cruise — the same five beats the faces are already telling
   * that story with, out of one script. See `ChoreoStep.drive` and `driveSpeedAt`.
   *
   * It goes through an easing, so the needle *travels* to it rather than jumping, because a needle that jumps is a number on a
   * dial and not an instrument. The script's own brake — 0.88 to 0.24 in 1.8 s, which is 0.36
   * of the dial a second against the easing's 1.6 — is the beat where that is visible.
   *
   * The easing lives in `drawBack` because `drawBack` is called first in the frame (see
   * `BACK_EXTRA` in overlay-state.ts), so the road and the needle are reading one value from
   * one instant rather than two 16 ms apart. It is kept in `inst.s0` — the per-overlay scratch
   * the contract provides — so a driving element costs no allocation and starts from a
   * standstill every time it comes on.
   */
  {
    id: 'driving',
    z: 'front',
    slot: 'body',
    fade: 0.5,
    hint: 'at the wheel and moving — the speedometer needle follows the speed',
    drawBack(d) {
      const target = driveTarget(d.inst);
      // 1.6 per second: the needle crosses the dial in about a second and a half, which is
      // roughly what a real one does and is slow enough to be visible at 12 frames a montage
      d.inst.s0 += (target - d.inst.s0) * Math.min(1, d.dt * 1.6);
      drawRoad(d.c, d.dt, d.main, d.a, d.inst.s0);
    },
    draw(d) {
      const enter = Math.min(1, d.inst.age / 460);
      const drop = (1 - enter) * 54;
      // the wheel turns with where the eyes are looking, which is what makes it a wheel
      // somebody is steering rather than a wheel on screen
      const tilt = d.view.lookX * 0.08 + Math.sin(d.phase * 0.6) * 0.035;
      drawWheel(d.c, 240, 336 + drop, 114, tilt, d.main, d.a * enter);
      drawSpeedo(d.c, 404, 208 + drop, 36, d.inst.s0, d.main, d.acc, d.a * enter);
    },
  },

  // ======== in the mouth ========
  /**
   * A thermometer, and a two-element interaction neither element owns.
   *
   * The mercury climbs on the gated phase and *saturates*: a thermometer that looped back to
   * normal every nine seconds is a thermometer nobody is ill behind. What makes it climb
   * faster is the face's own blush — and a blanket. Neither `blanket` nor this knows what the
   * other is for; the row says "it reads higher under the covers" once, here, where the
   * effect is visible.
   */
  {
    id: 'thermometer',
    z: 'front',
    slot: 'mouth',
    fade: 0.35,
    hint: 'a thermometer in its mouth — climbs faster under a blanket',
    draw(d) {
      const t = Math.min(1, d.phase / 9);
      drawThermo(d.c, 240, 194, d.main, d.acc, d.a, t, Math.max(0, (t - 0.55) * 2.2));
    },
  },
  /**
   * A party blower — the pack's 010 🥳, the half of it we do not already have.
   *
   * `party_hat` and `confetti` were in the catalogue from the first pass; the horn was the
   * missing third, and it is the one that unrolls. Its clock is the mouth's own opening, so it
   * uncurls when the face actually blows into it and hangs limp on a shut one.
   */
  {
    id: 'party_horn',
    z: 'front',
    slot: 'mouth',
    fade: 0.25,
    hint: 'a party blower at its mouth',
    draw(d) {
      // s is the tube's *length* and its width is 0.085 s tapering to 0.04 s, so the size is
      // set by the grid at the thin end rather than by how long a blower looks: at s 52 the
      // ribbon was 9 px — one cell — and the whole element measured 5 lit cells at rest. At
      // 150 it is 25 px at the throat and 12 at the tip, and measures 54
      drawPartyHorn(d.c, 268, 190, 150, d.phase, C(d.main, 0.95), d.a, C(d.acc, 0.95));
    },
  },

  // ======== worn over the eyes ========
  eyewear('sunglasses', EYEWEAR.sunglasses, 'dark sunglasses — cool, or hiding from the sun'),
  eyewear('glasses', EYEWEAR.glasses, 'clear prescription glasses — studious'),
  eyewear('monocle', EYEWEAR.monocle, 'a monocle on a chain — a raised eyebrow with a lens'),
  eyewear('goggles', EYEWEAR.goggles, 'goggles on a strap — working on something'),
  eyewear('visor', EYEWEAR.visor, 'a wide dark visor across both eyes'),

  // ======== worn over the ears ========
  earwear('headphones', EARWEAR.headphones, 'over-ear headphones — listening to something'),
  earwear('earmuffs', EARWEAR.earmuffs, 'fluffy earmuffs — cold, or shutting the noise out'),

  // ======== worn on the head ========
  hat('sleeping', HATS.nightcap, 'a nightcap and drifting Zs — asleep', {
    sway: (p) => Math.sin(p * 0.5),
    extra: (d) => drawSnooze(d.c, d.main, d.a, d.phase),
  }),
  hat('party_hat', HATS.party_hat, 'a party hat', {
    sway: (p) => Math.sin(p * 1.1) * 0.6,
  }),
  hat('crown', HATS.crown, 'a crown', {
    /**
     * A crown slips on a face that has stopped believing in itself.
     *
     * The one element in the layer whose *meaning* is set by the emotion under it rather
     * than its animation speed: worn over PROUD it sits straight and reads as majesty, worn
     * over GUILTY or REJECTED it slides over one ear and reads as a fraud being found out.
     * Nothing about the crown knows which of those is happening — it reads the mouth.
     */
    // Amplified after measuring it: `drawHat` turns one unit of sway into 1.6°, and the first
    // version's arithmetic gave a guilty face 3° of tilt — a slip nobody would ever notice.
    // GUILTY now lands at about −13°, PROUD at exactly 0.
    sway: (_p, v) => Math.min(0, v.mouthCurve / 1.2) - 2.5 * Math.max(0, -v.lookUp),
  }),
  hat('beanie', HATS.beanie, 'a knitted beanie'),
  hat('cap', HATS.cap, 'a baseball cap'),
  hat('wizard_hat', HATS.wizard_hat, 'a pointed wizard hat', {
    sway: (p) => Math.sin(p * 0.6) * 0.8,
  }),
  hat('bow', HATS.bow, 'a ribbon bow on its head'),
  hat('headband', HATS.headband, 'a sports headband', {
    sway: (p, v) => Math.sin(p * 1.6) * (0.25 + v.shake * 2),
  }),
  /**
   * Devil horns — the pack's 029 😈.
   *
   * **In the `hat` slot, which is the whole of the conflict handling.** Horns and a party hat
   * at once is a hat with horns growing through it, and the slot rule already says two things
   * cannot rest on one scalp — so there is no `excludes` list here and there must not be one:
   * a second, hand-maintained copy of "the eight hats" is a list that falls behind the ninth.
   * What `excludes` *is* for is the conflict the slots cannot see, and this row has exactly
   * one: a halo floats in the `above` slot, and a face wearing both is not a joke, it is two
   * elements that were each about to mean something.
   *
   * The brows come down with them. A menace whose eyebrows stayed neutral would be a costume.
   */
  {
    id: 'devil_horns',
    z: 'face',
    slot: 'hat',
    excludes: ['halo'],
    fade: 0.35,
    hint: 'little devil horns',
    draw(d) {
      // the tips are at `y − h`, so y 48 / h 46 lands them at y 2 — the tallest pair of horns
      // the frame has room for. h 62 looked better on paper and cut 20 px off both points,
      // which on this grid is not a shorter horn, it is a horn with no point. The bases sit at
      // x 240 ± 53, directly over the eyes, which is where a head grows them
      drawHorns(d.c, 240, 48, 176, 46, d.phase, C(d.main, 0.95), d.a);
    },
  },

  // ======== worn on the body ========
  /**
   * A blanket, and the same object in two situations.
   *
   * `tuck` comes off the lids, so it hangs loose round the shoulders on an awake face and is
   * pulled up under the chin on a sleeping one — which is the difference between a nap and a
   * sickbed, decided by the emotion under it rather than by two elements. The top edge is
   * clamped 12 px below the eye box; see the note in `drawBlanket`.
   */
  {
    id: 'blanket',
    z: 'front',
    slot: 'body',
    fade: 0.6,
    hint: 'a blanket over its shoulders — pulled up to the chin as the eyes close',
    draw(d) {
      const enter = Math.min(1, d.inst.age / 500);
      drawBlanket(
        d.c, d.main, d.acc, d.a,
        Math.min(1, d.view.closed * 1.3) * enter, d.phase,
      );
    },
  },

  // ======== floating above the head ========
  {
    id: 'halo',
    z: 'back',
    slot: 'above',
    fade: 0.4,
    hint: 'a halo — innocent, or pretending to be',
    draw(d) {
      // the halo tilts and slides when the eyes go shifty, which is the whole difference
      // between being innocent and doing an impression of it
      drawHalo(d.c, d.a, Math.sin(d.phase * 1.3), d.view.lookX * 0.8);
    },
  },
  {
    id: 'idea',
    z: 'face',
    slot: 'above',
    fade: 0.25,
    hint: 'a lit bulb overhead — an idea just landed',
    draw(d) {
      drawBulb(d.c, d.a, 0.5 + 0.5 * Math.sin(d.phase * 5.5));
    },
  },
  {
    id: 'umbrella',
    z: 'front',
    slot: 'above',
    fade: 0.4,
    hint: 'an umbrella held overhead — pairs with rain',
    draw(d) {
      // leans where the eyes are looking, which is what makes it feel held rather than pinned
      drawUmbrella(d.c, d.main, d.acc, d.a, d.view.gazeX * 0.006 + Math.sin(d.phase * 0.8) * 0.02);
    },
  },
  /**
   * A question mark, on two inputs nothing else in the layer reads.
   *
   * It bobs while the eyes are *sweeping sideways* — the searching gaze, not the thinking one
   * (see `gateSweep`) — and it grows with how long the same emotion has been held. Nothing
   * else uses `emotionMs`, and it is the right input for exactly this: a question that has
   * been standing unanswered for four seconds is a bigger question than one asked a moment
   * ago, and after five it has brought a friend.
   *
   * That makes it the only element whose picture is a function of the *duration* of a mood
   * rather than of the mood. `search` is built on it; so is the difference between `search`
   * looking for something and `stumped` giving up.
   */
  {
    id: 'question',
    z: 'face',
    slot: 'above',
    fade: 0.3,
    hint: 'a question mark overhead — grows the longer the question goes unanswered',
    draw(d) {
      drawQuestion(
        d.c, d.main, d.a, d.phase,
        Math.min(1, d.view.emotionMs / 4500), d.view.lookX,
      );
    },
  },
  /**
   * 🤯 — the top of the head coming off.
   *
   * The one element in the layer whose bias is a *concession*: the blast owns the top of the
   * frame, so the face under it gives that space up. `headY` +10 ducks the whole head, `browY`
   * −9 throws the brows up, and `lidT` −0.08 opens the eyes wider than the emotion asked for —
   * a negative lid contribution, which the budget clamp deliberately leaves alone because it
   * opens the eye rather than closing it (see `BIAS_SUM`).
   *
   * That is also what buys the geometry. At r 72 centred on y 18 the blast spans y −54..90 and
   * the head has stepped 10 px down under it, so on a normal face it clears the eye entirely
   * and on the widest-eyed emotions in the catalogue it grazes the top corners. There is no
   * `eyeHide` here on purpose: the joke in the reference is a pair of eyes wide open under the
   * explosion, and hiding them to be safe would delete the element's whole point.
   *
   * It blows harder on a face that is already shaking — one term, and FURIOUS and STUNNED get
   * a bigger bang than PONDERING without a word of script.
   */
  {
    id: 'mind_blast',
    z: 'front',
    slot: 'above',
    fade: 0.18,
    hint: 'its head blowing open — mind blown',
    draw(d) {
      // (240, 44) is the *tear line* — the cloud boils above it, at `y − 0.52 r`. Measured:
      // the whole element lights y 0..52, so it stops one pixel short of the widest eye box in
      // the catalogue (top 53) without any help from the bias. The top of the cap is off the
      // frame and stays there: at r 76 the cloud is 245 px across, and fitting all of it above
      // the brow line means r 45, which is an explosion the size of a hat
      drawBlast(d.c, 240, 44, 76, d.phase, C(d.main, 0.95), d.a, C(d.acc, 0.95));
    },
  },
  /**
   * 😴 — a battery gauge over its head, and it actually reads something.
   *
   * The level is the face's own `closed`, so the gauge drains as the eyes do: wide awake is
   * 0.56 of full, fully shut is 0.06. That is the difference between a battery icon and a
   * battery — the reference draws it on a sleeping face and nothing in an act has to say what
   * the charge is. The pulse works the same way round: it blinks while there is something left
   * and very nearly stops once there is not.
   *
   * Over the head rather than over the face, unlike the pack: their robot's face *is* a screen,
   * and a gauge painted across ours would be a gauge painted over two eyes.
   */
  {
    id: 'battery',
    z: 'face',
    slot: 'above',
    fade: 0.4,
    hint: 'a battery gauge overhead — it drains as the eyes close',
    draw(d) {
      const level = 0.06 + 0.5 * (1 - Math.min(1, d.view.closed));
      drawBattery(d.c, 240, 26, 128, 54, level, d.phase, C(d.main, 0.95), d.a, C(d.acc, 0.95));
    },
  },

  // ======== on the face ========
  {
    id: 'tear',
    z: 'front',
    slot: 'eyes',
    fade: 0.2,
    hint: 'tears rolling down — only rolls while the eyes are lowered',
    draw(d) {
      /*
       * Two drops half a cycle apart, alternating cheeks, so one is always on its way — a
       * single drop per 2.6 s left the face dry for most of the cycle. Each starts at y 150,
       * below the eye's lower edge (y 147), so it runs down a cheek and not across the eye.
       */
      for (let i = 0; i < 2; i++) {
        const k = d.phase / 1.3 + i * 0.5;
        const t = k % 1;
        const side = (k | 0) % 2 === i ? 1 : -1;
        const x = 240 + side * EYE_DX + side * 8 + Math.sin(t * 7) * 2;
        const y = 150 + t * t * 96;
        const swell = Math.min(1, t * 5);
        drawDrop(d.c, x, y, 5 + swell * 3.5, d.a * Math.min(1, (1 - t) * 3.4));
      }
    },
  },
  {
    id: 'sobbing',
    z: 'front',
    slot: 'eyes',
    fade: 0.25,
    hint: 'crying properly — two streams down both cheeks',
    draw(d) {
      /*
       * Two drops per eye, half a cycle apart, so each cheek carries a continuous stream —
       * and starting below the eye's lower edge, for the same reason as the single tear.
       *
       * All four bodies in one path and all four highlights in another: two fills instead of
       * eight. The per-drop fade goes with it — every drop in the stream is at a different
       * age, so the alpha is folded into the y-position instead, by simply not drawing the
       * last sliver of the run.
       */
      d.c.save();
      d.c.globalAlpha = d.a * 0.92;
      d.c.fillStyle = DROP_FILL;
      d.c.beginPath();
      for (let i = 0; i < 4; i++) {
        const t = (d.phase / 1.15 + (i >> 1) * 0.5 + (i % 2) * 0.22) % 1;
        if (t > 0.93) continue;
        const side = i % 2 ? 1 : -1;
        dropPath(d.c, 240 + side * EYE_DX + side * (10 + t * 6), 150 + t * t * 96, 6.5);
      }
      d.c.fill();
      d.c.globalAlpha = d.a * 0.7;
      d.c.fillStyle = DROP_HI;
      d.c.beginPath();
      for (let i = 0; i < 4; i++) {
        const t = (d.phase / 1.15 + (i >> 1) * 0.5 + (i % 2) * 0.22) % 1;
        if (t > 0.93) continue;
        const side = i % 2 ? 1 : -1;
        dropPath(d.c, 240 + side * EYE_DX + side * (10 + t * 6), 150 + t * t * 96, 6.5, true);
      }
      d.c.fill();
      d.c.restore();
    },
  },
  {
    id: 'blush',
    z: 'face',
    slot: 'cheeks',
    fade: 0.4,
    hint: 'flushed cheeks',
    // nothing of its own: the bias raises the face's blush strokes (face.ts drawBlush), so an
    // extra patch here would only paint a second, differently shaped cheek
    draw() {},
  },
  {
    id: 'sweatdrop',
    z: 'front',
    slot: 'brow',
    fade: 0.2,
    hint: 'a bead of sweat at the temple — nervous, caught out',
    draw(d) {
      // At x 124, not the old 152: the bead was running down the *inside* of the left eye's
      // outer edge, and on a wide-eyed emotion it ran through the eye itself.
      const t = (d.phase / 1.9) % 1;
      drawDrop(d.c, 124 - t * 6, 56 + t * t * 74, 8, d.a * Math.min(1, (1 - t) * 3));
    },
  },
  {
    id: 'bandage',
    z: 'face',
    slot: 'brow',
    fade: 0.3,
    hint: 'a sticking plaster on its forehead',
    draw(d) {
      drawPlaster(d.c, 204, 34, -12, d.a);
    },
  },

  // ======== on the ground ========
  /**
   * 💩 — the pile, and not the word.
   *
   * The reference's 031 is a pile with a swear word written over it in capitals. The pile is a joke
   * and the word is a product with a swear word on its face, so this is the half we draw; the
   * decision is the owner's and it is recorded in the pack's contract rather than only here.
   *
   * Slotless and at the foot of the frame: it conflicts with nothing, because a thing on the
   * ground is not competing for anywhere on the body.
   */
  {
    id: 'poop',
    z: 'front',
    slot: null,
    fade: 0.3,
    hint: 'a small pile of poop on the ground',
    draw(d) {
      // s 90, not 44: `s` is the heap's total height and its widest tier is 0.92 s across, so
      // 44 was a 40 × 44 lump — six cells by six, which reads as a smudge in the corner. At 90
      // it is 83 × 90 and the three coils are separable, which is the whole silhouette
      drawPoop(d.c, 386, 214, 90, d.phase, C(d.main, 0.95), d.a);
    },
  },

  // ======== in the air ========
  {
    id: 'notes',
    z: 'front',
    slot: null,
    fade: 0.4,
    hint: 'music notes in the air — listening to music, humming along',
    draw(d) {
      // with a pair of cups on, the stream comes out of them instead of out of nowhere
      const tight = Math.min(1, d.q.live('headphones') + d.q.live('earmuffs'));
      drawNotes(d.c, d.dt * d.inst.gate, d.now, d.acc, d.a, tight);
    },
  },
  {
    id: 'thoughts',
    z: 'face',
    slot: null,
    fade: 0.3,
    hint: 'a thought bubble with working dots — visibly thinking something over',
    draw(d) {
      drawThoughts(d.c, d.main, d.a, d.phase);
    },
  },
  {
    id: 'dream',
    z: 'face',
    slot: null,
    fade: 0.5,
    hint: 'a dream cloud — only drifts while its eyes are shut',
    draw(d) {
      drawDream(d.c, d.main, d.a, d.phase);
    },
  },
  {
    id: 'bubbles',
    z: 'front',
    slot: null,
    fade: 0.4,
    hint: 'soap bubbles blown out of its mouth',
    draw(d) {
      // the pool outlives the fade, so a fresh appearance starts from an empty one
      if (d.inst.age < 60) resetBubbles();
      drawBubbles(d.c, d.dt, d.a, Math.min(1, d.view.mouthOpen / 16));
    },
  },
  /**
   * Singing — and deliberately not `notes`.
   *
   * `notes` is music in the room, or out of a pair of headphones; it never stops entirely,
   * because music does not stop when you close your mouth. This is music being *produced*,
   * so it is emitted at a rate that is the mouth and by nothing else — exactly like the
   * bubbles, and like them it carries **no gate at all**. That is the honest shape: a gate
   * would scale a clock this element does not have, and the mouth already decides everything.
   * `?ovlsheet` shows it silent on every face whose mouth is shut, which is the point.
   *
   * `sad` turns the sharps into flats and sends the arc downward, so the same element is a
   * song on a smile and a lament on a downturned mouth.
   */
  {
    id: 'song',
    z: 'front',
    slot: null,
    fade: 0.4,
    hint: 'notes out of its mouth — only while the mouth is open, flat on a downturned one',
    draw(d) {
      if (d.inst.age < 60) resetSong();
      drawSong(
        d.c, d.dt, d.now, d.acc, d.a,
        Math.min(1.2, namedGate('mouth', d.view, d.q)),
        Math.min(1, Math.max(0, -d.view.mouthCurve / 10)),
      );
    },
  },
  /**
   * One bang: a camera, an explosion, a light going on in a dark room.
   *
   * The twin of `lightning` and separate from it because they are different events — a storm
   * keeps happening, a bang happens once, harder and with a longer wait after it. It flashes
   * more often in the dark, which is one line reading `gloom`, and each flash squints the
   * eyes off the same curve the draw uses.
   */
  {
    id: 'flash',
    z: 'front',
    slot: null,
    fade: 0.45,
    hint: 'a sudden white flash — brighter and more often in the dark',
    draw(d) {
      drawFlash(d.c, d.phase, d.a, d.q.live('gloom'));
    },
  },
  /**
   * Heat coming off the head — and the element whose *meaning* the emotion sets.
   *
   * Read as a flush *or* a tremble, which is what lets one drawing be two things: over SICK
   * or FEVERISH the blush is what is running hot and it reads as a temperature; over FURIOUS
   * the blush is zero and the jitter is 0.22, and the same wisps read as steam coming off a
   * head. That `Math.max` is the whole trick and it was not the first version's — `fever` was
   * on the blush alone, and the headless gate table's per-act verdict reported `boil_over` as
   * having a prop that never changed state through all six beats, because *not one* of the
   * angry faces blushes. Two claims about the layer, one of them wrong, and only the
   * measurement could tell them apart.
   *
   * `thermometer` deliberately did *not* get the same treatment: a thermometer measures
   * temperature, and a shaking rage does not put one up.
   *
   * Both read the blanket, which is what turns three independent elements into one picture of
   * being ill.
   */
  {
    id: 'fever',
    z: 'face',
    slot: null,
    fade: 0.5,
    hint: 'heat rising off its head — a temperature, or steam on a furious face',
    draw(d) {
      drawFever(d.c, d.a, d.phase, Math.min(1, heatOf(d.view) + 0.3 * d.q.live('blanket')));
    },
  },

  // ======== the weather, and the light ========
  {
    id: 'rain',
    z: 'front',
    slot: 'precip',
    fade: 0.8,
    hint: 'rain falling over everything',
    draw(d) {
      drawRain(d.c, d.dt, d.a, 46, d.q.live('umbrella'));
    },
  },
  {
    id: 'snow',
    z: 'front',
    slot: 'precip',
    fade: 0.8,
    hint: 'snow falling',
    draw(d) {
      drawSnow(d.c, d.dt, d.now, d.a);
    },
  },
  {
    id: 'confetti',
    z: 'front',
    slot: 'precip',
    fade: 0.6,
    hint: 'confetti falling — a celebration',
    draw(d) {
      drawConfetti(d.c, d.dt, d.main, d.acc, d.a, d.inst.gate);
    },
  },
  {
    id: 'leaves',
    z: 'front',
    slot: 'precip',
    fade: 0.7,
    hint: 'leaves blowing past on the wind',
    draw(d) {
      drawLeaves(d.c, d.dt, d.main, d.a);
    },
  },
  {
    id: 'sun',
    z: 'back',
    slot: 'sky',
    fade: 0.8,
    hint: 'harsh sunlight — makes it squint',
    draw(d) {
      drawSun(d.c, d.now, d.a);
    },
  },
  {
    id: 'night',
    z: 'back',
    slot: 'sky',
    fade: 0.9,
    hint: 'a night sky — moon and stars',
    draw(d) {
      drawNight(d.c, d.now, d.a);
    },
  },
  {
    id: 'spotlight',
    z: 'back',
    slot: 'sky',
    fade: 0.7,
    hint: 'a spotlight from above — on stage',
    draw(d) {
      drawSpotlight(d.c, d.a, Math.sin(d.phase * 0.4));
    },
  },
  {
    id: 'lightning',
    z: 'front',
    slot: null,
    fade: 0.5,
    hint: 'lightning — flashes now and then, more often in the rain',
    draw(d) {
      drawLightning(d.c, d.phase, d.a);
    },
  },
  /**
   * A dance floor: beams from a rig above, sweeping.
   *
   * In the `sky` slot with the sun, the night and the spotlight, because it is a light source
   * and there is only ever one of those. It reads the mouth and the jitter — the lights speed
   * up on a face that is already moving — and, once `song` is live, they pulse with it: two
   * elements agreeing about a beat that neither of them owns.
   *
   * Held at a sixth of full opacity for the reason the sun learned the hard way; see
   * `drawDisco`.
   */
  {
    id: 'disco',
    z: 'back',
    slot: 'sky',
    fade: 0.7,
    hint: 'sweeping dance-floor lights',
    draw(d) {
      drawDisco(
        d.c, d.main, d.acc, d.a, d.phase,
        Math.min(1, d.view.mouthOpen / 18 + d.q.live('song') * 0.5),
      );
    },
  },
  /**
   * The dark closing in — the one element that is a *duration* rather than a picture.
   *
   * Everything else in the catalogue loops. This one tightens on its phase and saturates,
   * because dread is not a face and it is not an event: it is the room getting smaller while
   * the face waits for something. Nine seconds from open to as tight as it goes, and then it
   * stays there for as long as the act holds it.
   *
   * In the `sky` slot, so it cannot coexist with the sun, the night or the stage lights — the
   * one thing in this layer that is the *absence* of a light source is still a claim on the
   * same slot, and a sunlit gloom is not a thing.
   */
  {
    id: 'gloom',
    z: 'front',
    slot: 'sky',
    fade: 1.1,
    hint: 'the dark closing in — it tightens and does not let go',
    draw(d) {
      drawGloom(d.c, d.a, Math.min(1, d.phase / 9));
    },
  },

  // ======== what the weather does to a body ========
  //
  // Three elements that are not weather — they are the *reaction* to it, which is why none of
  // them is in a weather slot and all three carry a `FaceBias`. `snow` is a field of flakes
  // and `shiver` is a body in it; `sun` is a light and `melting` is what the light does. That
  // split is what lets an act put the cause and the effect on screen together, and lets the
  // ambient weather layer put the cause up on its own for hours without a shivering face.
  /**
   * Freezing: frost closing in from the corners, breath, and a shiver.
   *
   * The shiver is the interesting half and it is a `FaceBias`, because a bias is the only way
   * anything in this layer may move the face at all — an overlay that wrote a spring would be
   * the second face-owner the whole priority chain exists to prevent. `headX` at 12 Hz and
   * ±2.6 px is a tremble rather than a wobble: a cell is 7.5 px, so it is a third of a cell,
   * which is the amount that reads as shaking rather than as travelling.
   *
   * It runs faster on a face that is already trembling — COLD's own jitter is 0.28, the second
   * highest in the catalogue — so the element and the emotion agree about being cold without
   * either knowing the other exists.
   */
  {
    id: 'shiver',
    z: 'front',
    slot: null,
    fade: 0.6,
    hint: 'freezing — frost creeping in, breath, and a shiver',
    draw(d) {
      // the frost takes hold over four seconds and then stays: the same saturating shape as
      // the thermometer's mercury, and for the same reason — cold that reset every cycle
      drawFrost(d.c, d.a, d.phase, Math.min(1, d.phase / 4));
    },
  },
  /**
   * Melting from the heat — the owner's «расплывается».
   *
   * The face cannot actually spread: nothing in `FaceBias` scales it, and adding a scale to
   * the bias contract would be a change to the two invariants at the top of overlay-types.ts.
   * What it can do is *sag*, and sag plus something running off the chin plus a puddle
   * spreading at the foot of the frame is the picture. The puddle is the part that carries it:
   * a flat ellipse 340 px across is three cells tall and forty-five wide, where the drips
   * alone were three thin marks nobody would name.
   *
   * Off `heatOf` rather than the blush alone, for the reason `fever` is: half the faces this
   * belongs on do not blush. It runs harder on a hot face and its bias goes with it, so the
   * same element is a summer afternoon over CONTENT and a collapse over HOT.
   */
  {
    id: 'melting',
    z: 'front',
    slot: null,
    fade: 0.7,
    hint: 'melting in the heat — sagging, dripping, spreading into a puddle',
    draw(d) {
      drawMelt(d.c, d.main, d.a, d.phase, Math.min(1, d.phase / 6));
    },
  },
  /**
   * Being blown about.
   *
   * The gust is one number and both halves read it: the streaks lengthen and speed up with it
   * and the head is pushed over by it, so the shove lands on the beat the air arrives rather
   * than on a beat of its own. `lightning` and `flash` established the pattern — a bias
   * reading the same curve the draw uses — and this is the case it was made for.
   *
   * `pow(sin, 4)` and not `sin`: a gust is mostly lull with a shove in it, and a sine is
   * mostly shove. The lull is what makes the shove read.
   *
   * Slotless, so it stacks with rain, snow and the leaves — wind with something in it is what
   * wind looks like, and `autumn_walk` already owns the leaves.
   */
  {
    id: 'wind',
    /*
     * In the `back` band, behind the head, which the montage decided.
     *
     * Fourteen streaks at up to 0.93 alpha across the whole frame is a field, and a field
     * drawn *over* the face washes it out — the spotlight's defect, in a different shape:
     * `windswept`'s gust beats came back with the eyes barely readable against the noise.
     * Behind the head the face is painted on top of the air, which is also what wind looks
     * like, and it leaves the `front` band to `leaves` — the thing the wind is carrying is
     * the thing that should pass in front of you.
     */
    z: 'back',
    slot: null,
    fade: 0.55,
    hint: 'wind pushing it over — leans into the gusts',
    draw(d) {
      drawWind(d.c, d.dt, d.main, d.a, gustOf(d.phase), -1);
    },
  },

  // ======== one word across the frame ========
  //
  // Five rows of `word()`. They share the `word` slot, so the later one evicts the earlier and
  // the screen never carries two shouts at once — see `OverlaySlot`.
  word('word_ok', 'OK', 'the word OK across the whole frame'),
  word('word_hi', 'HI', 'the word HI across the whole frame'),
  word('word_no', 'NO', 'the word NO across the whole frame'),
  word('word_plus', '+1', 'a big +1 across the whole frame'),
  word('word_hundred', '100', 'a big 100 across the whole frame'),
];

/**
 * Attach every gate and every bias from `face/overlay-model.ts`, and check the painter list.
 *
 * Nothing above declares a `gate` or a `bias`; `GATE` and `BIAS` are the only statement of
 * either in the project, and `compileGate`/`compileBias` turn them into the functions the frame
 * calls.
 *
 * A mismatch **throws at module load** rather than leaving a row half-built. A count kept in
 * prose falls behind, so the count is taken from the data and the data is checked against the
 * catalogue.
 */
for (const def of DEFS) {
  def.gate = compileGate(GATE[def.id] ?? []);
  def.bias = compileBias(BIAS[def.id] ?? {});
  if (!ART[def.id]) throw new Error(`overlay-model.ts: no ART row for ${def.id}`);
}
{
  const ids = new Set<string>(DEFS.map((d) => d.id));
  for (const id of Object.keys(ART)) {
    if (!ids.has(id)) throw new Error(`overlay-model.ts: ART names ${id}, which is not in the catalogue`);
  }
  for (const id of Object.keys(GATE)) {
    if (!ids.has(id)) throw new Error(`overlay-model.ts: GATE names ${id}, which is not in the catalogue`);
  }
  for (const id of Object.keys(BIAS)) {
    if (!ids.has(id)) throw new Error(`overlay-model.ts: BIAS names ${id}, which is not in the catalogue`);
  }
}

export const OVERLAYS: Record<OverlayId, OverlayDef> = Object.fromEntries(
  DEFS.map((o) => [o.id, o]),
) as Record<OverlayId, OverlayDef>;

/** Catalogue order. Stable, because it is what the generated prompt catalogue lists. */
export const OVERLAY_IDS = DEFS.map((o) => o.id);

export const isOverlayId = (s: string): s is OverlayId => Object.hasOwn(OVERLAYS, s);

/**
 * Groups, for the prompt and for the harness.
 *
 * The model does not need the slot machinery explained to it — it needs to know which
 * things cannot be worn at once, and that is exactly the slot list.
 */
export const OVERLAY_SLOTS: Record<OverlaySlot, OverlayId[]> = (() => {
  const o = {
    eyewear: [], ears: [], hat: [], above: [], brow: [], cheeks: [], eyes: [],
    mouth: [], body: [], sky: [], precip: [], word: [],
  } as Record<OverlaySlot, OverlayId[]>;
  for (const d of DEFS) if (d.slot) o[d.slot].push(d.id);
  return o;
})();

/**
 * Resolve a requested set into a legal one.
 *
 * Later entries win a contested slot, so a caller can append without checking; the cap is
 * applied last and keeps the tail, because a caller that lists an accessory and then a
 * second element meant the second.
 */
export function resolveOverlays(ids: readonly OverlayId[]): OverlayId[] {
  const out: OverlayId[] = [];
  const slots = new Set<OverlaySlot>();
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i];
    const def = OVERLAYS[id];
    if (!def || out.includes(id)) continue;
    if (def.slot) {
      if (slots.has(def.slot)) continue;
      slots.add(def.slot);
    }
    if (def.excludes?.some((x) => out.includes(x))) continue;
    out.unshift(id);
    if (out.length >= MAX_ACTIVE) break;
  }
  return out;
}

