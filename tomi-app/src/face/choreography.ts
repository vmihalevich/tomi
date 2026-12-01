import type { OverlayId } from './overlay-types';
import type { GestureOpts } from './gesture';

/**
 * Short scripted acts: a timeline of emotion + overlay steps played on the local clock.
 *
 * The point is that a *sequence* of faces and a *held* overlay together produce a behaviour
 * neither expresses on its own: the thought bubble churns while the face looks up and stops
 * while it looks back down, without the script saying either.
 *
 * What a step may set is deliberately small: an emotion (with an optional fixed rendition)
 * and the complete overlay set. Nothing here touches gaze directly — gaze belongs to the
 * emotion, and a script that moved the eyes itself would be the second face-owner the
 * priority chain exists to prevent. PONDERING looks up and READING looks down because that
 * is what those emotions are; see face/emotions.ts.
 *
 * ── How to write one ─────────────────────────────────────────────────────────────────────
 *
 * **Set the prop once and leave it on.** An act that takes the thought bubble away for the
 * level beat and hands it back for the raised one produces the same picture and is a worse
 * act: the pause is then in the script, where nothing can vary it, instead of in the gate,
 * where it follows from what the face is doing. Every act below sets its overlays in the first
 * step and never changes them, except where the *point* of the act is a prop arriving
 * (`sun_glare` putting sunglasses on) or leaving.
 *
 * **Do not check the gate on paper — run the table.** An act whose beats *all* lift the gaze
 * churns the thought bubble continuously and has no pause in it; LAUGHING and AMUSED sound
 * like they might look up and lift nothing; WINCING sounds like a squint and measures 0.06.
 *
 * `node src/dev/gate-table.mjs --acts` answers all of that in three seconds. It walks every
 * emotion through the real springs headlessly, prints the four gate inputs, and then — the
 * part that matters — prints a verdict per act per gated prop, saying how many of its beats
 * open the gate and how many shut it. `FLAT` means the prop runs at one speed from the first
 * beat to the last, which is invisible on screen: a prop that never pauses looks exactly like
 * a prop that never had a reason to.
 *
 * The numbers below are that tool's output. They live here as well as in the tool because
 * choosing a beat is something you do while reading this file. Re-run it after touching a
 * spring or an emotion — they will have moved.
 *
 * `lookUp`, the deliberate gaze — above +0.2 opens the thinking gates (`thoughts`, `idea`):
 *
 *   lifts the gaze   EYEROLL 1.37 * PRESNEEZE 1.12 * RECALLING 1.12 * PONDERING 1.12 *
 *                    DREAMY 1.12 * WONDERING 1.00 * TRIUMPHANT 0.88 * INSPIRED 0.87 *
 *                    HMM 0.87 * HOPEFUL 0.87 * PENSIVE 0.75 * PROUD 0.75 * REJOICING 0.75 *
 *                    NOSTALGIC 0.75 * TOUCHED 0.50 * CURIOUS 0.50 * DELIBERATING 0.50 *
 *                    RADIANT 0.37 * DAWNING 0.37 * LISTENING 0.25 * INTERESTED 0.25
 *   lowers it        SHY -1.12 * GUILTY -1.00 * WRITING -1.00 * READING -0.87 * CODING -0.75 *
 *                    APOLOGETIC -0.75 * REJECTED -0.75 * EXHAUSTED -0.75 * RESIGNED -0.75 *
 *                    STUMPED -0.63 * MELANCHOLY -0.62 * BREATHLESS -0.50 * SIGHING -0.50 *
 *                    TIRED -0.50 * SLEEPING -0.38 * SICK -0.38 * COY -0.38 * FEVERISH -0.38 *
 *                    SEARCHING -0.37 * SNEEZING -0.25 * YAWNING -0.25
 *   level            LAUGHING * AMUSED * AMAZED * SURPRISED * ALERT * SCARED * SMUG *
 *                    PLAYFUL * STUNNED * DEADPAN * LOVE * ECSTATIC * SINGING * PARTY
 *
 * `closed`, how shut the eyes are — above 0.28 a tear rolls, above 0.55 a dream drifts:
 *
 *   shuts the eyes   SLEEPING 0.97 * MORTIFIED 0.93 * YAWNING 0.72 * DAZZLED 0.71 *
 *                    REJECTED 0.66 * VULNERABLE 0.65 * GUILTY 0.62 * SLEEPY 0.62 *
 *                    PRESNEEZE 0.61 * SQUINTING 0.60 * COUGHING 0.60 * SNEEZING 0.60 *
 *                    TIRED 0.58 * SIGHING 0.55 * VIBING 0.55 * SICK 0.55 * LAUGHING 0.53 *
 *                    WINK 0.51 * RELIEVED 0.51 * GIGGLING 0.50 * STRAINING 0.50 *
 *                    CONTENT 0.49 * ECSTATIC 0.47 * FLIRTY 0.41 * NOSTALGIC 0.41
 *   opens them wide  ALERT 0 * DEADPAN 0 * FLATTERED 0 * INSPIRED 0 * TERRIFIED 0 *
 *                    SURPRISED 0 * SCARED 0 * STARTLED 0 * SCANNING 0 * PANICKED 0 *
 *                    REALIZING 0 * DOZING 0 * AMAZED 0 * STUNNED 0 * INTERESTED 0 *
 *                    IMPRESSED 0.05 * LISTENING 0.06 * WINCING 0.06 * HOPEFUL 0.06 *
 *                    NERVOUS 0.06 * LOVE 0.06 * DREAD 0.09 * CURIOUS 0.10
 *
 * Five of those are counter-intuitive: HOPEFUL, LISTENING and WINCING all sound like shut
 * eyes and are as wide open as the catalogue gets; DOZING reads 0 because its eyes are narrow
 * slits rather than lowered lids; and SCARED is wider than anything else.
 *
 * `mouthMax` — above 10 `song` and `vomit` are producing something:
 *
 *   REJOICING 30 * PRESNEEZE 28 * SURPRISED 28 * YAWNING 26 * HORRIFIED 24 * SINGING 24 *
 *   BREATHLESS 22 * LAUGHING 22 * AMAZED 22 * DAWNING 21 * STARSTRUCK 20 * ECSTATIC 20 *
 *   TERRIFIED 20 * STARTLED 20 * FEVERISH 18 * PARTY 18 * FURIOUS 18 * PANICKED 17 *
 *   CHEERFUL 16 * GIGGLING 14 * IMPRESSED 14 * SCARED 13 * TRIUMPHANT 12 * EATING 12 *
 *   INSPIRED 12 * the resting faces 7 * HMM 4 * ALERT 3
 *
 * `lookX`, the sideways sweep — the question mark bobs and the halo slides above 0.3:
 *
 *   FORGETTING -1.19 * DISMISSIVE 0.90 * PENSIVE -0.80 * WONDERING -0.80 * GUILTY -0.80 *
 *   COY -0.80 * READING -0.80 * CURIOUS 0.80 * NOSTALGIC 0.80 * HMM 0.80 * DELIBERATING 0.76 *
 *   RECALLING -0.74 * AWKWARD 0.70 * CONFUSED 0.70 * DOUBTFUL -0.70 * RECONSIDERING 0.66 *
 *   WAITING -0.63 * SEARCHING 0.50 * INTRIGUED 0.50 * PONDERING 0.50 * FLIRTY 0.40
 *
 * `shake` and `blush` — the sweat bead, the headband and `fever`'s heat:
 *
 *   trembles  TERRIFIED 0.30 * COLD 0.28 * STARTLED 0.26 * COUGHING 0.22 * FURIOUS 0.22 *
 *             SCARED 0.22 * FLINCHING 0.20 * HORRIFIED 0.18 * PANICKED 0.18 * NAUSEOUS 0.16
 *   flushed   FEVERISH 1.06 * MORTIFIED 1.00 * SHY 0.95 * FLUSTERED 0.90 * FLIRTY 0.85 *
 *             COY 0.80 * LOVE 0.80 * ECSTATIC 0.60 * FLATTERED 0.60 * RADIANT 0.55 *
 *             STARSTRUCK 0.55 * TOUCHED 0.55 * GIGGLING 0.50 * GRATEFUL 0.50
 *
 * Nothing in the *angry* half of the catalogue blushes at all — ANNOYED, GRUMPY, INDIGNANT,
 * ANGRY, SEETHING and FURIOUS every one at 0.00 — which is why `fever` reads a tremble as heat
 * as well as a flush. Found by the verdict, not by looking.
 *
 * **Steps are beats, not frames.** The shortest step here is 900 ms. Anything shorter is a
 * transition the springs are still in the middle of, and scripting inside a spring's travel
 * is how you get a face that twitches.
 *
 * **Say how many laps.** An act ends. `laps` is how many times the timeline plays before the
 * face is handed back, and there is deliberately no "forever": a looping act holds the
 * performance, and `tickAutonomous` stands aside while one is playing, so an act that never
 * ended ended the whole local rule layer with it — one fired, and the bot never had another
 * spontaneous thought for the rest of the session. Two laps is the usual answer for an
 * ambient one, three for a short cycle, one for anything with a punchline.
 *
 * There is a 75 s stopwatch in autonomous.ts that will cut a runaway act off, and no act
 * here should ever reach it: the longest in the catalogue runs 33 s end to end. A cap
 * somebody else maintains is a safety net, not a licence — an act that relies on it to stop
 * is an act that does not know how long it is.
 *
 * **A nod is a `head` field on a step, not an emotion.** The agree-and-deny family asks
 * `face/gesture.ts` for a displacement with no pose in it, so the expression underneath
 * survives — see `ChoreoStep.head`. The mood differences come out of four dials rather than
 * nine implementations: the mood's own multipliers, the count, the step length the count has
 * to fit inside, and the face underneath.
 *
 * A step shorter than the gesture **clips it mid-swing**, which is exactly what a rattled yes
 * looks like, and a step longer than it leaves the head still at the end, which is what a
 * measured one looks like. That is why `nod_rattled` gets 1200 ms and `nod_calm` 2600.
 *
 * The moods all clear the grid now, and the story of how they came not to is worth keeping.
 * The cell is 480/64 = 7.5 logical px. The nod's base amplitude was 9 px, so the mood table
 * had one cell of dynamic range to divide between eight moods, and four of them landed at or
 * under it: `tense` 0.62 of a cell, `coy` 0.87, `calm` 0.94, `weary` 1.08. `nod_rattled`,
 * `no_rattled` and `boil_over`'s INDIGNANT beat read as still faces, and the arithmetic in the
 * table looked perfectly reasonable on the page.
 *
 * The fix was the **base** amplitude, not the multipliers: 13 px for a nod and 14 for a shake,
 * which puts the smallest mood at 1.18 cells and leaves the ordering and the character of
 * every row intact. `tense` also went 0.52 -> 0.68 so that it is still the smallest of the
 * eight, which is what it is for. The per-mood cell table and a development assertion that
 * enforces the floor are in `face/gesture.ts`.
 *
 * Everything is local: no model call, no network, no cost. See the note at the top of
 * behaviour/proactive.ts for why that is not negotiable.
 */

export type ChoreoId =
  // ---- the desk ----
  | 'study'
  // ---- music ----
  | 'music_break' | 'concert' | 'sing' | 'dance'
  // ---- weather ----
  | 'storm' | 'thunderstorm' | 'sun_glare' | 'sunbathe' | 'snow_day' | 'autumn_walk'
  // ---- occasions ----
  | 'report' | 'birthday' | 'coronation' | 'photo_shoot' | 'thanks' | 'rejoice' | 'radiant'
  // ---- alone ----
  | 'bedtime' | 'dream_sequence' | 'stargazing' | 'eureka' | 'puzzled'
  | 'caught_out' | 'stage_bow' | 'wizardry' | 'yawn' | 'laugh_fit'
  // ---- thinking, four ways ----
  | 'mull' | 'recall' | 'weigh_up' | 'search'
  // ---- the body ----
  | 'workout' | 'sick_day' | 'sneeze'
  // ---- charm ----
  | 'wink_tease' | 'flirt' | 'coquette'
  // ---- alarm ----
  | 'startle' | 'spooked' | 'thunderclap' | 'dread' | 'boil_over' | 'intrigued'
  // ---- the road, the table and the chores ----
  | 'drive' | 'pasta_night' | 'mop_floor' | 'clean_screen'
  // ---- what the weather does to a body ----
  | 'freezing' | 'heatwave' | 'windswept'
  // ---- the loud ones, and the four that are a word on the screen ----
  | 'blow_horn' | 'scream' | 'mind_blown' | 'say_hi'
  | 'say_ok' | 'say_no' | 'say_plus' | 'say_hundred'
  // ---- yes, four ways ----
  | 'nod_keen' | 'nod_calm' | 'nod_rattled' | 'nod_giggly'
  // ---- no, five ways ----
  | 'no_flat' | 'no_rattled' | 'no_panic' | 'no_coy' | 'no_giggly';

export interface ChoreoStep {
  ms: number;
  emotion?: string;
  /**
   * Fixed rendition; omitted lets the usual random variant pick run.
   *
   * **Wired.** `behaviour/choreo.ts` calls `pinVariant` (face/emotions.ts) for the emotion it
   * is about to claim, and `emotionDef` — the one place in the project where a rendition is
   * resolved — honours it for that single lookup and then forgets it.
   *
   * It went in that way rather than as a parameter because the chain from a step to a
   * rendition is `claimFace` -> `selectEmotion` -> `setEmotion` -> `emotionDef`, four modules
   * with three owners, and every one of them takes a name and nothing else. The alternative
   * was for the act player to call `setEmotion` itself, which would put a second writer to
   * the face beside the priority chain — the one failure `src/behaviour` exists to prevent.
   *
   * What it buys: YAWNING's four renditions measure 0.13, 0.14, **1.29** and 0.41 times the
   * eye span across the mouth, so `yawn` used to show the caricature it is built around one
   * time in four, by luck. It now shows it every time. `dream_sequence` ends on the same caricature for the same reason.
   */
  variant?: number;
  /** the COMPLETE overlay set for this step. Omit to keep whatever the last step set */
  overlays?: readonly OverlayId[];
  /**
   * A head gesture to play on this beat — a nod, a shake or a tilt, from face/gesture.ts.
   *
   * The third thing a step may set, and the one that made the agree-and-deny family possible
   * as *nine acts* rather than nine faces. The obvious way to write "agree through laughter"
   * is to ask for an emotion that nods, and that is exactly wrong: an emotion owns the whole
   * face, so AGREE_LAUGHING replaces the laugh it was supposed to be laughing through. A
   * gesture is a displacement with no pose at all — read at draw time and added to whatever
   * the springs produced, the same contract an overlay's `FaceBias` has — so the expression
   * survives underneath it.
   *
   * That is what turns the family into four dials: `mood` (T2's table — eager, calm, tense,
   * amused, coy, frantic) sets the amplitude, the speed, the lean and the tremor, `count` is
   * how many times, and the emotion in the same step is the face it happens on. Nine acts,
   * one implementation, and the difference between them is data.
   *
   * It does not break the "set it once and let the gate do the rhythm" rule, because a nod is
   * an instruction rather than a pause: nothing about the face can be expected to produce a
   * nod, and the gate has no opinion about whether the head is moving.
   */
  head?: GestureOpts;
  /**
   * The speed the car should be doing by the **end** of this beat, 0..1 of the dial.
   *
   * The fourth thing a step may set, and the only one that is not about the face. A speed
   * belongs to the *drive*, not to the element: the act is the thing that knows
   * it is pulling away, cruising, or braking for something ahead, and that is exactly what its
   * five beats already say with their faces. So each beat names a target and the script
   * interpolates between them — data, travelling with the rest of the act. See `DRIVE_SCRIPT`
   * at the foot of this file.
   */
  drive?: number;
}

interface ChoreoDef {
  id: ChoreoId;
  steps: readonly ChoreoStep[];
  /** how many times the timeline plays before the act hands the face back. Default 1 */
  laps?: number;
  /**
   * One clause for the model's catalogue — and empty for all but three of them, on purpose.
   *
   * Every act's id *and* hint go into every system prompt, and the reserve is computed from
   * the final prompt's length, so this catalogue is a per-call tax for the life of the
   * project. At 31 acts with a clause each it cost 1953 characters per call; the ids alone
   * cost 316. A hint does not earn that by restating the id, which is what
   * `photo_shoot: 'posing for a photo'` was doing — thirty of those bought nothing and were
   * paid for on every single request.
   *
   * The second pass went further and cut nine of the ten survivors, because a hint that
   * describes a *mechanism* has to earn its place against `OVERLAY_NOTES` in prompt.ts, which
   * already tells the model that the bulb only lights while the gaze is raised. Saying it again per act is paying twice for one sentence.
   *
   * What is left are the three ids that genuinely cannot carry their own meaning: `report`
   * (which is not a document), `radiant` (which is not a party) and `dread` (whose subject is
   * how long it lasts). Everything else is named so that the name is the documentation, and
   * where that was not true the fix was the id, not a gloss.
   *
   * The residual waste is not here: `prompt.ts` prints `${id} = ${hint}`, so each of the
   * sixty-five empty hints still costs three characters for the ` = ` before the separator.
   * That is ~195 characters a call for nothing, and the fix is one line in a file this module
   * does not own — see the handoff note.
   */
  hint: string;
}

const DEFS: readonly ChoreoDef[] = [
  // ======== the desk ========
  {
    id: 'study',
    laps: 2,
    hint: '',
    steps: [
      { ms: 3600, emotion: 'FOCUSED', overlays: ['glasses', 'thoughts'] },
      { ms: 2000, emotion: 'THINKING' },
      { ms: 4000, emotion: 'READING' },
      { ms: 1600, emotion: 'THINKING' },
      { ms: 3400, emotion: 'READING' },
    ],
  },

  // ======== music ========
  {
    id: 'music_break',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2400, emotion: 'COZY', overlays: ['headphones', 'notes'] },
      { ms: 3200, emotion: 'VIBING' },
      { ms: 2200, emotion: 'SINGING' },
      { ms: 2600, emotion: 'HAPPY' },
    ],
  },
  {
    id: 'concert',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1800, emotion: 'EXCITED', overlays: ['headphones', 'notes'] },
      { ms: 2800, emotion: 'PARTY' },
      { ms: 2400, emotion: 'VIBING' },
      { ms: 2600, emotion: 'ECSTATIC' },
    ],
  },

  // ======== weather ========
  {
    id: 'storm',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1800, emotion: 'SURPRISED', overlays: ['rain'] },
      { ms: 2600, emotion: 'SAD' },
      { ms: 2000, emotion: 'FOCUSED', overlays: ['rain', 'umbrella'] },
      { ms: 3400, emotion: 'COZY' },
    ],
  },
  /**
   * The one act where two overlays are the whole story.
   *
   * `lightning` strikes about twice as often while `rain` is live, and each flash squints
   * the eyes through the bias — so the face reacts to a thing that had not happened yet when
   * the script was written. The umbrella arriving then takes the rain off the head without
   * the rain being told.
   */
  {
    id: 'thunderstorm',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2000, emotion: 'CURIOUS', overlays: ['rain', 'lightning'] },
      { ms: 2400, emotion: 'SCARED' },
      { ms: 2600, emotion: 'FOCUSED', overlays: ['rain', 'lightning', 'umbrella'] },
      { ms: 3000, emotion: 'COZY' },
    ],
  },
  {
    id: 'sun_glare',
    hint: '',
    steps: [
      { ms: 1400, emotion: 'SURPRISED', overlays: ['sun'] },
      { ms: 2200, emotion: 'FOCUSED' },
      { ms: 1200, emotion: 'FOCUSED' },
      { ms: 3600, emotion: 'SMUG', overlays: ['sun', 'sunglasses'] },
    ],
  },
  {
    id: 'sunbathe',
    laps: 2,
    hint: '',
    steps: [
      /*
       * The glasses arrive on the second beat, not the first.
       *
       * Measured across all 68 acts: this one's first beat had 0.85 of the face's own lit
       * cells inside the eye box changed by its own props — the highest in the catalogue. The
       * cause is that `sunglasses` went on at the same instant as `sun`, so CONTENT, the face
       * the act opens with, was behind dark lenses before anyone had seen it.
       *
       * `sun_glare` already does it the other way and it is the better act for it: the relief
       * when the glasses land is a bias going away, and you cannot see relief from something
       * you never saw. Same order here — squint first, then shade.
       */
      { ms: 3200, emotion: 'COZY', overlays: ['sun'] },
      { ms: 2600, emotion: 'CALM', overlays: ['sun', 'sunglasses'] },
      { ms: 2200, emotion: 'HAPPY' },
      { ms: 3000, emotion: 'SERENE' },
    ],
  },
  {
    id: 'snow_day',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2000, emotion: 'COLD', overlays: ['snow', 'earmuffs'] },
      { ms: 2400, emotion: 'AMAZED' },
      { ms: 2600, emotion: 'COZY' },
      { ms: 3000, emotion: 'COZY' },
    ],
  },
  {
    id: 'autumn_walk',
    laps: 2,
    hint: '',
    steps: [
      { ms: 3000, emotion: 'MELANCHOLY', overlays: ['leaves', 'beanie'] },
      { ms: 2400, emotion: 'THINKING' },
      { ms: 2600, emotion: 'CALM' },
      { ms: 2800, emotion: 'SERENE' },
    ],
  },

  // ======== a car, a meal, two chores ========
  //
  // Every one of them sets its element in the first step and lets the gate produce the
  // rhythm, which is the doctrine at the top of this file.
  /**
   * Driving.
   *
   * `SEARCHING` on the second beat is the whole reason this act is five faces and not three:
   * the wheel's tilt reads `lookX`, and SEARCHING is the one face in the sequence that sweeps
   * sideways (0.50) — so the beat where it checks the mirror is the beat where the wheel
   * turns, and nothing in the script says so. FOCUSED, DETERMINED and SMUG all sit at 0, so
   * the wheel is otherwise held on its own small idle drift.
   *
   * **The speedometer reads this script.** Each beat carries the speed the car should be doing
   * by the end of it (`ChoreoStep.drive`), and the five of them are a drive rather than a loop:
   * three seconds pulling away from a standstill to a town speed, a cruise while it checks the
   * mirror, an open stretch on DETERMINED, a hard brake on ALERT — something ahead — and back
   * up to a cruise on SMUG. The faces were already saying that; now the needle says it too, and
   * the two cannot disagree because there is one script.
   *
   * The brake is the beat to keep: 0.88 down to 0.24 in 1.8 s is 0.36 of the dial per second,
   * and the needle's own easing runs at 1.6 per second, so it *follows* the demand instead of
   * snapping to it. That is the difference between a dial and a number.
   *
   * Two laps is 24 s, and the script loops from the last beat's 0.60 straight back into the
   * first beat's pull-away, so lap two starts from a cruise rather than from a standstill.
   */
  {
    id: 'drive',
    laps: 2,
    hint: '',
    steps: [
      { ms: 3000, emotion: 'FOCUSED', overlays: ['driving'], drive: 0.55 },
      { ms: 2200, emotion: 'THINKING', drive: 0.62 },
      { ms: 2600, emotion: 'FOCUSED', drive: 0.88 },
      { ms: 1800, emotion: 'CURIOUS', drive: 0.24 },
      { ms: 2400, emotion: 'SMUG', drive: 0.6 },
    ],
  },
  /**
   * Freezing — the companion to the snow.
   *
   * `shiver`'s clock runs faster the more the face is already trembling, and COLD's own
   * jitter is 0.28, the second highest in the catalogue: the frost closes in fastest on the
   * two beats that are actually cold and eases on the two that are not. The earmuffs arrive
   * on the fourth beat, which is the prop-arriving exception again — and COZY under them is
   * the one face in the sequence that is warm.
   */
  {
    id: 'freezing',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2600, emotion: 'COLD', overlays: ['shiver', 'snow'] },
      { ms: 2200, emotion: 'SICK' },
      { ms: 2400, emotion: 'COLD' },
      { ms: 2600, emotion: 'COZY', overlays: ['shiver', 'snow', 'earmuffs'] },
      { ms: 2200, emotion: 'COZY' },
    ],
  },
  /**
   * Melting — the companion to the sun.
   *
   * The act is named for the weather and not for the element, because `melting` is already an
   * element id and two things called the same thing in two namespaces is how a report becomes
   * unreadable.
   *
   * `melting`'s gate is `heatOf`, which reads a flush *or* a tremble, and its bias saturates
   * over six seconds — so one lap is one collapse and the second lap starts from a face that
   * has already sagged as far as it goes. RELIEVED at the end is the only beat that is not
   * suffering, and it is what stops two laps reading as a loop.
   */
  {
    id: 'heatwave',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2800, emotion: 'HOT', overlays: ['melting', 'sun'] },
      { ms: 2400, emotion: 'FOCUSED' },
      { ms: 2600, emotion: 'HOT' },
      { ms: 2200, emotion: 'EXHAUSTED' },
      { ms: 2400, emotion: 'COZY' },
    ],
  },
  /**
   * Being blown about.
   *
   * `wind` and `leaves` are both slotless and slot-`precip` respectively, so they stack: the
   * gusts push the head over and the leaves go past on the same air. The two SURPRISED beats
   * are where the gust lands hardest — the element's own `gustOf` curve is mostly lull, so
   * the shove arrives about every five seconds whatever the script does, and a startled face
   * waiting for it is better than a script pretending to know when.
   */
  {
    id: 'windswept',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1800, emotion: 'SURPRISED', overlays: ['wind', 'leaves'] },
      { ms: 2600, emotion: 'FOCUSED' },
      { ms: 2000, emotion: 'SURPRISED' },
      { ms: 2400, emotion: 'FOCUSED' },
      { ms: 2200, emotion: 'COZY' },
    ],
  },
  /**
   * Eating spaghetti.
   *
   * The forkful's lift comes off `mouthOpen` and nothing else, so the three EATING beats
   * (mouth 12) are the three bites and PLEASED, CONTENT and SMILE (mouth 7) are the chewing.
   * That is the whole rhythm and not one step declares it.
   */
  {
    id: 'pasta_night',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2200, emotion: 'EATING', overlays: ['spaghetti'] },
      { ms: 2000, emotion: 'HAPPY' },
      { ms: 2400, emotion: 'EATING' },
      { ms: 2200, emotion: 'COZY' },
      { ms: 2000, emotion: 'SMILE' },
    ],
  },
  /**
   * Mopping the floor.
   *
   * `mop` runs on the `effort` gate — 0.35 + closed × 1.5 — so the scrubbing speeds up where the
   * eyes screw up. STRAINING measures 0.50 closed and FOCUSED, DETERMINED and PLEASED are all
   * near zero, which makes the two STRAINING beats the ones where it is actually working at
   * it and the others the ones where it is going over a bit it has already done.
   */
  {
    id: 'mop_floor',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2600, emotion: 'FOCUSED', overlays: ['mop'] },
      { ms: 2400, emotion: 'FOCUSED' },
      { ms: 2600, emotion: 'FOCUSED' },
      { ms: 2000, emotion: 'FOCUSED' },
      { ms: 2400, emotion: 'HAPPY' },
    ],
  },
  /**
   * Cleaning the screen — the one act with an end state, and `laps: 1` because of it.
   *
   * `wipe_screen` wipes fifteen specks off the glass over three turns of the cloth and they
   * stay off. A second lap would show a clean screen being cleaned, which is the "an act that
   * does not know how long it is" failure this file's own `laps` note is about.
   *
   * **The last beat is 2200 ms and not 2000, and that is the whole of a real defect.** The
   * cloth turns at `GLASS.rate` = 1.5 rad/s and the last speck goes at `GLASS.turns` = 3, so
   * the glass comes clean at 3 · 2π / 1.5 = **12.566 s**. The act ran 12.400 s. Its own
   * comment said "three turns is 12.6 s and this act runs 12.4: it ends on the frame the glass
   * comes clean" — the claim was arithmetic in prose, it was 166 ms short, and one speck was
   * left on the glass at 0.89 px of radius when the act handed the face back. Nothing measured
   * it because nothing could: the numbers were in three files and a comment.
   *
   * They are published now (`GLASS` in overlay-model.ts, read by the painter) and the act is
   * 12.600 s, which clears the requirement by 34 ms — a bit over two frames.
   *
   * If a beat is ever re-timed, the sum of the beats has to stay above `GLASS_CLEAN_S`.
   *
   * CURIOUS opens it because the act starts by *noticing* — and CURIOUS sweeps sideways
   * (0.80), which is a face looking at the smudge it is about to deal with.
   */
  {
    id: 'clean_screen',
    hint: '',
    steps: [
      { ms: 2200, emotion: 'CURIOUS', overlays: ['wipe_screen'] },
      { ms: 3200, emotion: 'FOCUSED' },
      { ms: 2400, emotion: 'FOCUSED' },
      { ms: 2600, emotion: 'HAPPY' },
      { ms: 2200, emotion: 'SMUG' },
    ],
  },

  // ======== occasions ========
  {
    id: 'report',
    hint: 'salutes, accepts a task',
    steps: [
      { ms: 900, emotion: 'CURIOUS', overlays: [] },
      { ms: 2000, emotion: 'SMILE' },
      { ms: 1500, emotion: 'FOCUSED' },
      { ms: 1200, emotion: 'NODDING', overlays: [] },
    ],
  },
  {
    id: 'birthday',
    hint: '',
    steps: [
      { ms: 1600, emotion: 'CURIOUS', overlays: ['party_hat', 'confetti'] },
      { ms: 2400, emotion: 'ECSTATIC' },
      { ms: 2600, emotion: 'FOND' },
      { ms: 2200, emotion: 'LAUGHING' },
      { ms: 1800, emotion: 'FOND' },
    ],
  },
  /**
   * The crown reads the mouth and the gaze, so the act can change what the crown *means*
   * without touching it: straight on the proud face in step two, sliding over one ear on the
   * guilty one in step four. Nothing about the crown knows which of those is happening.
   */
  {
    id: 'coronation',
    hint: '',
    steps: [
      { ms: 1600, emotion: 'AMAZED', overlays: ['crown'] },
      { ms: 2600, emotion: 'SMUG' },
      { ms: 2000, emotion: 'SMUG' },
      { ms: 2400, emotion: 'GUILTY' },
      { ms: 2000, emotion: 'SHY' },
    ],
  },
  {
    id: 'photo_shoot',
    laps: 3,
    hint: '',
    steps: [
      { ms: 1600, emotion: 'WINK' },
      { ms: 1400, emotion: 'WINK' },
      { ms: 1800, emotion: 'WINK' },
      { ms: 1600, emotion: 'SMUG' },
    ],
  },

  // ======== alone ========
  {
    id: 'bedtime',
    hint: '',
    steps: [
      { ms: 2200, emotion: 'YAWNING', overlays: [] },
      { ms: 2600, emotion: 'SLEEPY', overlays: ['sleeping'] },
      { ms: 2400, emotion: 'DOZING' },
      { ms: 4000, emotion: 'SLEEPING' },
    ],
  },
  /**
   * The dream advances only behind shut eyes.
   *
   * Four overlays, which is the cap, and three z-bands: the night sky behind the head, the
   * nightcap and the dream cloud on it, the blush over the cheeks. The interesting beat is
   * DREAMY — the eyes come part-way open, the dream's gate goes to 0, and the cloud holds
   * exactly where it was until they close again.
   */
  {
    id: 'dream_sequence',
    laps: 2,
    hint: '',
    /*
     * Four elements at once, and it was the worst-reading act in the catalogue. The cause was
     * not the count — `sick_day` runs four and works — it was that **two of the four drew the
     * same object in the same place**.
     *
     * `night` puts a crescent moon at (64, 44) with a 30 px radius. `dream` puts its bubble
     * at x 14..140, y 14..76 **with a crescent moon inside it** at (56, 46). Two moons, ten
     * pixels apart, inside one eight-by-eight cell box, plus thirty stars scattered over the
     * whole frame including across the face. So the act showed two moons and no face, and
     * adding a fifth element or moving one of them would not have helped.
     *
     * `night` is out. The dream bubble already carries its own moon and its own star, which
     * is what a dream of the night sky looks like; `stargazing` still uses `night` and is the
     * act that should.
     *
     * The other half of the fix is weight rather than choreography: `dream`'s bubble was drawn
     * at `lineWidth` 5 against a 7.5 px cell, so the outline averaged away and only the
     * crescent and the star inside it survived — the act's own subject was two loose marks in
     * a corner. It is 10 px now, and the nightcap moved 8 px up off the brow line it was
     * covering (`HATS.nightcap`). DOZING was tried in place of one of the two SLEEPING beats
     * and put back: it brings a large pale mass across the lower face that is right for
     * `bedtime` and wrong here.
     *
     * And the last beat names the rendition it wants rather than drawing one of four at
     * random — see `ChoreoStep.variant`, which works now.
     */
    steps: [
      { ms: 3000, emotion: 'SLEEPY', overlays: ['sleeping', 'dream', 'blush'] },
      { ms: 4200, emotion: 'SLEEPING' },
      { ms: 2600, emotion: 'DREAMY' },
      { ms: 4000, emotion: 'SLEEPING' },
      { ms: 2600, emotion: 'YAWNING', variant: 2 },
    ],
  },
  {
    id: 'stargazing',
    laps: 2,
    hint: '',
    steps: [
      // STARSTRUCK and DREAMY look up at it; the thought bubble works only on those beats
      { ms: 3000, emotion: 'AMAZED', overlays: ['night', 'thoughts'] },
      { ms: 2600, emotion: 'THINKING' },
      { ms: 2400, emotion: 'DREAMY' },
      { ms: 2800, emotion: 'SERENE' },
    ],
  },
  /**
   * The bulb is on the same gate as the thoughts. PONDERING, INSPIRED, TRIUMPHANT and PROUD all
   * lift the gaze, so the bulb stays lit right through the act — and goes dark the moment the
   * last step looks down.
   */
  {
    id: 'eureka',
    hint: '',
    steps: [
      { ms: 2600, emotion: 'THINKING', overlays: ['idea', 'thoughts'] },
      { ms: 1400, emotion: 'INSPIRED' },
      { ms: 1600, emotion: 'EXCITED' },
      { ms: 2000, emotion: 'SMUG' },
      { ms: 1600, emotion: 'WRITING' },
    ],
  },
  {
    id: 'puzzled',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2200, emotion: 'CONFUSED', overlays: ['thoughts'] },
      { ms: 1800, emotion: 'THINKING' },
      { ms: 2000, emotion: 'SKEPTICAL' },
      { ms: 1600, emotion: 'THINKING' },
      { ms: 1400, emotion: 'SURPRISED' },
    ],
  },
  {
    id: 'caught_out',
    hint: '',
    steps: [
      { ms: 1600, emotion: 'CURIOUS', overlays: ['sweatdrop'] },
      { ms: 2000, emotion: 'WORRIED' },
      { ms: 1800, emotion: 'EMBARRASSED' },
      { ms: 2000, emotion: 'GUILTY' },
      { ms: 1800, emotion: 'COZY', overlays: [] },
    ],
  },
  {
    id: 'stage_bow',
    hint: '',
    steps: [
      { ms: 1600, emotion: 'CURIOUS', overlays: ['spotlight'] },
      { ms: 2400, emotion: 'SINGING', overlays: ['spotlight', 'song'] },
      { ms: 2000, emotion: 'EXCITED', overlays: ['spotlight'] },
      { ms: 2200, emotion: 'FOND' },
      { ms: 2000, emotion: 'HAPPY', overlays: ['spotlight', 'confetti'] },
    ],
  },
  {
    id: 'wizardry',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2000, emotion: 'DEVILISH', overlays: ['wizard_hat'] },
      { ms: 1600, emotion: 'FOCUSED' },
      { ms: 1400, emotion: 'AMAZED' },
      { ms: 1800, emotion: 'SURPRISED' },
      { ms: 1600, emotion: 'GIGGLING' },
    ],
  },

  // ======== the desk, continued ========

  // ======== music, continued ========
  /**
   * Singing, and the act that shows what `song` is for.
   *
   * HUMMING is the beat that matters: the mouth all but closes, `song`'s emitter goes to
   * zero, and the notes already in the air finish their arcs and are not replaced. Then
   * SINGING opens it and the stream comes back. `music_break` next door does the same
   * sequence with `notes` and nothing about the stream changes at all, because music in the
   * room does not stop when you stop singing along.
   */
  {
    id: 'sing',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2600, emotion: 'SINGING', overlays: ['song'] },
      { ms: 1600, emotion: 'SINGING' },
      { ms: 2800, emotion: 'SINGING' },
      { ms: 1400, emotion: 'GIGGLING' },
      { ms: 2200, emotion: 'SMUG' },
    ],
  },
  {
    id: 'dance',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2000, emotion: 'VIBING', overlays: ['disco', 'song'] },
      { ms: 2600, emotion: 'PARTY' },
      { ms: 2200, emotion: 'SINGING' },
      { ms: 2400, emotion: 'ECSTATIC' },
      { ms: 1800, emotion: 'LAUGHING' },
    ],
  },

  // ======== occasions, continued ========
  {
    id: 'thanks',
    hint: '',
    steps: [
      { ms: 1600, emotion: 'AMAZED', overlays: [], head: { kind: 'nod', count: 1, mood: 'calm' } },
      { ms: 2400, emotion: 'FOND' },
      { ms: 2000, emotion: 'SHY', head: { kind: 'nod', count: 1, mood: 'weary' } },
      { ms: 2200, emotion: 'FOND', overlays: ['blush'] },
      { ms: 1800, emotion: 'HAPPY' },
    ],
  },
  {
    id: 'rejoice',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1800, emotion: 'ECSTATIC', overlays: ['confetti'] },
      { ms: 2200, emotion: 'ECSTATIC' },
      { ms: 1600, emotion: 'LAUGHING' },
      { ms: 2000, emotion: 'EXCITED' },
      { ms: 1800, emotion: 'HAPPY' },
    ],
  },
  /**
   * The quiet one, and the reason it keeps a hint.
   *
   * Every other happy act in the catalogue is loud — confetti, a party hat, a horn —
   * and a model reading `radiant` next to `rejoice` has no way to know which is which. The
   * beats are twice as long as `rejoice`'s on purpose: this is the only act whose whole
   * content is that nothing happens quickly.
   */
  {
    id: 'radiant',
    laps: 2,
    hint: 'quiet glowing happiness, not a party',
    steps: [
      { ms: 3400, emotion: 'HAPPY', overlays: ['blush'] },
      { ms: 3000, emotion: 'COZY' },
      { ms: 2800, emotion: 'FOND' },
      { ms: 3200, emotion: 'SERENE' },
    ],
  },

  // ======== alone, continued ========
  {
    id: 'yawn',
    laps: 2,
    hint: '',
    steps: [
      // 2600 ms is exactly YAWNING's transient, so the whole head movement plays out. The
      // renditions are pinned (face/emotions.ts `pinVariant`): the first yawn is the
      // caricature, whose mouth spans 1.29x the eye span, and the second the polite one
      { ms: 2600, emotion: 'YAWNING', variant: 2, overlays: [] },
      { ms: 1800, emotion: 'SLEEPY' },
      { ms: 2400, emotion: 'YAWNING', variant: 3 },
      { ms: 2000, emotion: 'SIGHING' },
      { ms: 1600, emotion: 'CALM' },
    ],
  },
  /**
   * Laughing until it hurts — and until the tears come.
   *
   * `tear` is on the lid gate, and a hard laugh squeezes the eyes shut, so the drop rolls on
   * the GIGGLING and LAUGHING beats and holds at the rim on BREATHLESS where the eyes come
   * back open. Nothing in the script mentions crying.
   */
  {
    id: 'laugh_fit',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1800, emotion: 'GIGGLING', overlays: ['tear'] },
      { ms: 2400, emotion: 'LAUGHING' },
      { ms: 1600, emotion: 'EXHAUSTED' },
      { ms: 2000, emotion: 'LAUGHING' },
      { ms: 1800, emotion: 'SMILE' },
      { ms: 1600, emotion: 'HAPPY' },
    ],
  },

  // ======== thinking, five ways ========
  //
  // Four acts in this catalogue are somebody thinking, and they are not renditions of one act:
  // the *mechanism* differs in each. `mull` runs the thought bubble on the gaze; `recall` runs
  // a question mark on the sideways sweep and on how long the mood has lasted; `weigh_up` is
  // head tilts and nothing else; `search` is the question growing and bringing a friend.
  {
    id: 'mull',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2600, emotion: 'THINKING', overlays: ['thoughts'] },
      // SIGHING and STUMPED look *down* (-0.50 and -0.63), which is the whole rhythm of the
      // act: the first version ran PONDERING/WONDERING/PENSIVE/RECONSIDERING/DAWNING, every
      // one of which lifts the gaze, so the working dots churned continuously through all
      // five beats and the act had no pause in it at all. `--acts` found it; nobody would have
      { ms: 1800, emotion: 'SIGHING' },
      { ms: 2400, emotion: 'THINKING' },
      { ms: 2000, emotion: 'CONFUSED' },
      { ms: 1600, emotion: 'DAWNING' },
    ],
  },
  {
    id: 'recall',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2400, emotion: 'THINKING', overlays: ['question', 'thoughts'] },
      { ms: 2000, emotion: 'CONFUSED' },
      { ms: 2600, emotion: 'THINKING' },
      { ms: 1800, emotion: 'BUFFERING' },
      { ms: 1500, emotion: 'DAWNING' },
    ],
  },
  /**
   * Deliberating, which is a head and not a prop.
   *
   * The only act built mostly out of `head`: tilt one way, tilt the other, tilt back, and
   * then one small nod when it decides. The thought bubble is there to say the thinking is
   * deliberate, and it does the usual thing on the gaze — but the *act* is the weighing, and
   * the weighing is entirely in the neck.
   */
  {
    id: 'weigh_up',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 2200, emotion: 'THINKING', overlays: ['thoughts'],
        head: { kind: 'tilt', dir: -1, mood: 'calm', speed: 1.4 },
      },
      { ms: 2000, emotion: 'SKEPTICAL', head: { kind: 'tilt', dir: 1, mood: 'calm', speed: 1.2 } },
      { ms: 1800, emotion: 'SKEPTICAL' },
      { ms: 2000, emotion: 'THINKING', head: { kind: 'tilt', dir: -1, mood: 'coy', speed: 1 } },
      { ms: 1600, emotion: 'FOCUSED', head: { kind: 'nod', count: 1, mood: 'calm' } },
    ],
  },
  {
    id: 'search',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2400, emotion: 'THINKING', overlays: ['question'] },
      { ms: 2200, emotion: 'SCANNING' },
      // STUMPED is where the mark earns its second input: the beat is long, the emotion clock
      // keeps running, and by the end of it there are two question marks instead of one
      { ms: 2000, emotion: 'CONFUSED' },
      { ms: 2400, emotion: 'THINKING' },
      { ms: 1500, emotion: 'DAWNING' },
    ],
  },

  // ======== effort ========
  /**
   * Exercise: the headband shifts on a straining head and the sweat runs faster the more the
   * face trembles, so the hard beats look hard without the script saying so.
   */
  {
    id: 'workout',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2200, emotion: 'FOCUSED', overlays: ['headband', 'sweatdrop'] },
      { ms: 2800, emotion: 'FOCUSED' },
      { ms: 1800, emotion: 'FOCUSED' },
      { ms: 2400, emotion: 'EXHAUSTED' },
      { ms: 1800, emotion: 'EXCITED', head: { kind: 'nod', count: 1, mood: 'eager' } },
      { ms: 2400, emotion: 'EXHAUSTED' },
    ],
  },

  // ======== the body ========
  /**
   * Being ill: three elements that have never heard of each other making one picture.
   *
   * `blanket` tucks up as the eyes close. `thermometer` climbs faster the redder the face is
   * *and* faster still under a blanket. `fever` reads the same blush and the same blanket.
   * So the sequence SICK → FEVERISH → TIRED → SLEEPY gets a rising temperature, more heat and
   * a tighter blanket without one step saying so — and the one act in the catalogue where
   * three separate gates all point the same way.
   */
  {
    id: 'sick_day',
    hint: '',
    steps: [
      { ms: 2400, emotion: 'SICK', overlays: ['blanket', 'thermometer', 'fever'] },
      { ms: 2600, emotion: 'HOT' },
      { ms: 2000, emotion: 'COUGHING' },
      { ms: 2400, emotion: 'NAUSEOUS' },
      { ms: 2800, emotion: 'DIZZY' },
      { ms: 3400, emotion: 'SLEEPY' },
    ],
  },
  {
    id: 'sneeze',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1800, emotion: 'ANNOYED', overlays: [] },
      // PRESNEEZE and SNEEZING are 1400 and 2000 ms transients: the steps are their lengths,
      // so the wind-up and the kick each play out whole instead of being cut off mid-motion
      { ms: 1400, emotion: 'PRESNEEZE' },
      { ms: 2000, emotion: 'SNEEZING' },
      { ms: 1600, emotion: 'COZY' },
      { ms: 1600, emotion: 'GUILTY', head: { kind: 'nod', count: 1, mood: 'weary' } },
    ],
  },

  // ======== charm ========
  {
    id: 'wink_tease',
    laps: 3,
    hint: '',
    steps: [
      { ms: 1600, emotion: 'WINK' },
      { ms: 1400, emotion: 'WINK' },
      { ms: 1600, emotion: 'WINK' },
      { ms: 1400, emotion: 'WINK' },
      { ms: 1600, emotion: 'SMUG' },
    ],
  },
  {
    id: 'flirt',
    laps: 2,
    hint: '',
    steps: [
      { ms: 2000, emotion: 'WINK', overlays: ['blush'] },
      { ms: 1600, emotion: 'WINK' },
      { ms: 2200, emotion: 'SHY', head: { kind: 'tilt', dir: 1, mood: 'coy', speed: 1.2 } },
      { ms: 1800, emotion: 'FOND' },
      { ms: 2000, emotion: 'LOVE' },
    ],
  },
  /**
   * Coquettish, which differs from `flirt` in the neck and the tempo rather than the face.
   *
   * Three tilts on the `coy` mood — which draws back as it moves and cannot quite commit —
   * and beats a fifth longer than `flirt`'s. Same emotions in places, entirely different act.
   */
  {
    id: 'coquette',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 2400, emotion: 'SHY', overlays: ['blush', 'bow'],
        head: { kind: 'tilt', dir: -1, mood: 'coy', speed: 1.4 },
      },
      { ms: 1800, emotion: 'SHY' },
      { ms: 2000, emotion: 'WINK', head: { kind: 'tilt', dir: 1, mood: 'coy', speed: 1.2 } },
      { ms: 1600, emotion: 'WINK' },
      { ms: 2200, emotion: 'SHY' },
    ],
  },

  // ======== alarm ========
  {
    id: 'startle',
    hint: '',
    steps: [
      // every step is its own transient's length: STARTLED 1300, FLINCHING 900. A startle
      // scripted at two seconds is a startle that has finished and is waiting
      { ms: 1300, emotion: 'STARTLED', overlays: ['sweatdrop'] },
      { ms: 1400, emotion: 'SCARED' },
      { ms: 900, emotion: 'STARTLED' },
      { ms: 1600, emotion: 'EXHAUSTED' },
      { ms: 1800, emotion: 'COZY', overlays: [] },
    ],
  },
  /** Frightened: the gloom closes in underneath the whole thing and never lets go. */
  {
    id: 'spooked',
    hint: '',
    steps: [
      { ms: 1800, emotion: 'CURIOUS', overlays: ['gloom', 'sweatdrop'] },
      { ms: 2200, emotion: 'WORRIED' },
      { ms: 2000, emotion: 'MORTIFIED' },
      { ms: 1800, emotion: 'SCARED' },
      { ms: 2200, emotion: 'TERRIFIED' },
      { ms: 2000, emotion: 'PLEADING' },
    ],
  },
  /**
   * A bang in the dark.
   *
   * The same two elements as `dread`, in the other order and at a different tempo: `gloom`
   * makes `flash` brighter and doubles how often it strikes, and each strike squints the eyes
   * through the bias. So the face flinches at events that had not happened when the script
   * was written — which is the whole reason the layer has its own clocks.
   */
  {
    id: 'thunderclap',
    hint: '',
    steps: [
      { ms: 1800, emotion: 'CALM', overlays: ['gloom', 'flash'] },
      { ms: 900, emotion: 'STARTLED' },
      { ms: 1600, emotion: 'STARTLED' },
      { ms: 2000, emotion: 'TERRIFIED' },
      { ms: 1600, emotion: 'EXHAUSTED' },
      { ms: 2000, emotion: 'COZY' },
    ],
  },
  /**
   * The long wait, and the one act whose subject is its own duration.
   *
   * `gloom` takes nine seconds of gated phase to close as far as it goes and then holds; the
   * six beats here run 21 s, so half the act is spent in a room that has already stopped
   * getting smaller and is simply small. Beats of three and a half to four seconds are twice
   * the catalogue's average on purpose — dread is not an event, and an act that cut every two
   * seconds would be suspense edited into something else.
   */
  {
    id: 'dread',
    hint: 'a long wait for something frightening',
    steps: [
      { ms: 4000, emotion: 'CALM', overlays: ['gloom'] },
      { ms: 3600, emotion: 'WORRIED' },
      { ms: 3400, emotion: 'WORRIED' },
      { ms: 3800, emotion: 'WORRIED' },
      { ms: 3000, emotion: 'EXHAUSTED' },
      { ms: 3600, emotion: 'CALM' },
    ],
  },
  /**
   * Getting angry, and `fever` changing what it means.
   *
   * The heat lines were built for a temperature and they are on the blush, which the angry
   * faces also carry — so over SICK they read as a fever and over SEETHING they read as steam
   * coming off a head. Nothing about the element knows which; it is the crown's trick applied
   * to the weather.
   */
  {
    id: 'boil_over',
    hint: '',
    steps: [
      { ms: 2000, emotion: 'ANNOYED', overlays: ['fever', 'sweatdrop'] },
      { ms: 2200, emotion: 'ANNOYED' },
      { ms: 1800, emotion: 'OFFENDED', head: { kind: 'shake', count: 2, mood: 'tense' } },
      { ms: 2400, emotion: 'ANGRY' },
      { ms: 2200, emotion: 'ANGRY' },
      { ms: 2000, emotion: 'FURIOUS' },
    ],
  },
  {
    id: 'intrigued',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 2200, emotion: 'CURIOUS', overlays: ['thoughts'],
        head: { kind: 'tilt', dir: 1, mood: 'calm', speed: 1.2 },
      },
      { ms: 2000, emotion: 'CURIOUS' },
      { ms: 2400, emotion: 'CURIOUS', head: { kind: 'tilt', dir: -1, mood: 'plain', speed: 1 } },
      { ms: 1800, emotion: 'LISTENING' },
      { ms: 1600, emotion: 'SURPRISED', head: { kind: 'nod', count: 1, mood: 'calm' } },
    ],
  },

  // ======== the loud ones ========
  //
  // Five acts whose subject is a thing arriving on the face — a horn, a scream, a blast, a
  // block of ice, a greeting — written against one rule: **the prop that covers the face
  // arrives after the beat it would cover**, so each act opens on a bare face.
  /**
   * Blowing the party horn.
   *
   * The hat is a hat and can land immediately; the confetti is behind and above; the **horn**
   * is blown out of the mouth, so it arrives on beat three — which is also the first beat whose
   * face can blow it. `party_horn`'s gate is `0.35 + mouthOpen / 12`, and the act's mouths run
   * PARTY 18 → LAUGHING 22 → PLEASED 7: the streamer uncurls hardest on the two loud beats and
   * halves its speed on the quiet one, so the horn deflates at the end of the lap without a
   * step saying anything about it. That is why the last beat keeps it rather than taking it
   * off — a prop removed cannot be seen slowing down.
   */
  {
    id: 'blow_horn',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1600, emotion: 'CURIOUS', overlays: ['party_hat'] },
      { ms: 2200, emotion: 'ECSTATIC', overlays: ['party_hat', 'confetti'] },
      { ms: 2000, emotion: 'PARTY', overlays: ['party_hat', 'confetti', 'party_horn'] },
      { ms: 1800, emotion: 'LAUGHING' },
      { ms: 1600, emotion: 'HAPPY' },
    ],
  },
  /**
   * The scream: the whole picture is a wide-open mouth, so nothing lands on the face. STARTLED
   * is its own 1300 ms transient and TERRIFIED is the scream itself.
   */
  {
    id: 'scream',
    hint: '',
    steps: [
      { ms: 1300, emotion: 'STARTLED', overlays: [] },
      { ms: 1600, emotion: 'TERRIFIED' },
      { ms: 1800, emotion: 'TERRIFIED' },
      { ms: 1400, emotion: 'SCARED' },
      { ms: 2000, emotion: 'PLEADING' },
      { ms: 1600, emotion: 'EXHAUSTED' },
      { ms: 1800, emotion: 'COZY' },
    ],
  },
  /**
   * The top of the head coming off.
   *
   * `laps: 1`, and it has to be: the blast is an event, and a head that explodes twice in
   * fourteen seconds is a loop rather than a punchline. The blast sits above the head and
   * covers nothing, so it may arrive on the beat that is about it — the two beats before it
   * are the build.
   *
   * `mind_blast` runs at `0.8 + 1.8 × shake`, and MINDBLOWN is the only trembling face in the
   * sequence (0.28 against STUNNED's and BREATHLESS's 0.00), so the bang is loudest on the
   * beat that *is* the bang — 1.30 against 0.80 — and subsides while the head recovers under
   * it. Nothing in the script says that either.
   */
  {
    id: 'mind_blown',
    hint: '',
    steps: [
      { ms: 1600, emotion: 'AMAZED', overlays: [] },
      { ms: 1400, emotion: 'SURPRISED' },
      { ms: 2000, emotion: 'MINDBLOWN', overlays: ['mind_blast'] },
      { ms: 1800, emotion: 'SURPRISED' },
      { ms: 1600, emotion: 'EXHAUSTED' },
      { ms: 1600, emotion: 'GIGGLING', overlays: [] },
    ],
  },
  /**
   * Saying hi: the word stays up across the greeting and comes down for one beat of laughter.
   */
  {
    id: 'say_hi',
    laps: 2,
    hint: '',
    steps: [
      { ms: 1600, emotion: 'HAPPY', overlays: ['word_hi'] },
      { ms: 2000, emotion: 'HAPPY' },
      { ms: 1800, emotion: 'LAUGHING' },
      { ms: 1600, emotion: 'HAPPY', overlays: ['word_hi'] },
    ],
  },

  // ======== four words on the screen ========
  //
  // The shortest acts in the catalogue and the only ones that are a *reply* rather than a
  // mood: a word arrives across the face, the head says the same thing with a nod or a shake,
  // and it is over in under five seconds. All four are `laps: 1` — a reaction that repeats is
  // not a reaction — and all four open on a bare face for one beat, because the word covers
  // most of the frame and the point is that the face was there first.
  //
  // The head gesture is doing real work here. The word says "no" and the shake says "no" at
  // the same time, on a face that is free to be dismissive or apologetic underneath, because a
  // gesture carries no pose. That is the whole argument for `ChoreoStep.head`, at its smallest.
  {
    id: 'say_ok',
    hint: '',
    steps: [
      { ms: 1000, emotion: 'CURIOUS', overlays: [] },
      {
        ms: 2000, emotion: 'HAPPY', overlays: ['word_ok'],
        head: { kind: 'nod', count: 1, mood: 'calm' },
      },
      { ms: 1600, emotion: 'SMUG' },
    ],
  },
  {
    id: 'say_no',
    hint: '',
    steps: [
      { ms: 1000, emotion: 'BORED', overlays: [] },
      {
        ms: 1800, emotion: 'BORED', overlays: ['word_no'],
        head: { kind: 'shake', count: 2, mood: 'plain' },
      },
      { ms: 1600, emotion: 'BORED' },
    ],
  },
  {
    id: 'say_plus',
    hint: '',
    steps: [
      { ms: 1000, emotion: 'CURIOUS', overlays: [] },
      {
        ms: 1800, emotion: 'SURPRISED', overlays: ['word_plus'],
        head: { kind: 'nod', count: 1, mood: 'eager' },
      },
      { ms: 1600, emotion: 'HAPPY' },
    ],
  },
  {
    id: 'say_hundred',
    hint: '',
    steps: [
      { ms: 1000, emotion: 'AMAZED', overlays: [] },
      {
        ms: 2000, emotion: 'EXCITED', overlays: ['word_hundred'],
        head: { kind: 'nod', count: 2, mood: 'eager' },
      },
      { ms: 1800, emotion: 'SMUG' },
    ],
  },

  // ======== yes and no, nine ways ========
  //
  // The family the head-gesture field exists for. Every one of the nine is the same two
  // movements — `nod` and `shake` from face/gesture.ts — and what makes them nine acts is
  // four dials: the **mood** (which sets amplitude, speed, lean and tremor), the **count**,
  // the **step length** the count has to fit inside, and the **face underneath**, which the
  // gesture leaves alone because it is a displacement and not a pose.
  //
  //   nod_keen     eager   3 then 2   1.2–1.6 s beats, three laps   ECSTATIC / PLAYFUL
  //   nod_calm     calm    2 then 1   2.2–2.6 s beats, two laps     POLITE / SETTLED
  //   nod_rattled  tense   4 then 3   1.2 s beats                   SURPRISED / FLUSTERED
  //   nod_giggly   amused  2 then 3   1.6–2.0 s beats               GIGGLING / LAUGHING
  //   no_flat      plain   2 then 1   1.8–2.0 s beats               DEADPAN / DISMISSIVE
  //   no_rattled   tense   4 then 3   1.2 s beats                   SURPRISED / AWKWARD
  //   no_panic     frantic 5 then 4   1.2–1.4 s beats, three laps    PANICKED / HORRIFIED
  //   no_coy       coy     1.5 then 1 2.0–2.4 s beats                COY / TEASING
  //   no_giggly    amused  2 then 3   1.6–2.0 s beats                GIGGLING / LAUGHING
  //
  // Written as nine implementations they would have been nine subtly different nods nobody
  // meant. Written like this, "agree through laughter" really is a laugh with a nod on it.
  {
    id: 'nod_keen',
    laps: 3,
    hint: '',
    steps: [
      {
        ms: 1400, emotion: 'ECSTATIC', overlays: [],
        head: { kind: 'nod', count: 3, mood: 'eager' },
      },
      { ms: 1200, emotion: 'WINK' },
      { ms: 1400, emotion: 'HAPPY', head: { kind: 'nod', count: 2, mood: 'eager' } },
      { ms: 1600, emotion: 'LAUGHING' },
    ],
  },
  {
    id: 'nod_calm',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 2600, emotion: 'SMILE', overlays: [],
        head: { kind: 'nod', count: 2, mood: 'calm' },
      },
      { ms: 2400, emotion: 'COZY' },
      { ms: 2600, emotion: 'CALM', head: { kind: 'nod', count: 1, mood: 'calm' } },
      { ms: 2200, emotion: 'HAPPY' },
    ],
  },
  {
    id: 'nod_rattled',
    laps: 2,
    hint: '',
    steps: [
      // four cycles of a `tense` nod do not fit in 1200 ms, and that is the act: the nod is
      // cut off part-way, which is what agreeing while rattled looks like
      {
        ms: 1200, emotion: 'SURPRISED', overlays: ['sweatdrop'],
        head: { kind: 'nod', count: 4, mood: 'tense' },
      },
      { ms: 1600, emotion: 'WORRIED' },
      { ms: 1200, emotion: 'EMBARRASSED', head: { kind: 'nod', count: 3, mood: 'tense' } },
      { ms: 1800, emotion: 'EMBARRASSED' },
    ],
  },
  {
    id: 'nod_giggly',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 1800, emotion: 'GIGGLING', overlays: [],
        head: { kind: 'nod', count: 2, mood: 'amused' },
      },
      { ms: 2000, emotion: 'LAUGHING', head: { kind: 'nod', count: 3, mood: 'amused' } },
      { ms: 1600, emotion: 'GIGGLING' },
      { ms: 1800, emotion: 'HAPPY' },
    ],
  },
  {
    id: 'no_flat',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 1800, emotion: 'BORED', overlays: [],
        head: { kind: 'shake', count: 2, mood: 'plain' },
      },
      { ms: 2000, emotion: 'BORED' },
      { ms: 1800, emotion: 'BORED', head: { kind: 'shake', count: 1, mood: 'plain' } },
      { ms: 2000, emotion: 'MELANCHOLY' },
    ],
  },
  {
    id: 'no_rattled',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 1200, emotion: 'SURPRISED', overlays: ['sweatdrop'],
        head: { kind: 'shake', count: 4, mood: 'tense' },
      },
      { ms: 1600, emotion: 'WORRIED' },
      { ms: 1200, emotion: 'EMBARRASSED', head: { kind: 'shake', count: 3, mood: 'tense' } },
      { ms: 1800, emotion: 'GUILTY' },
    ],
  },
  {
    id: 'no_panic',
    laps: 3,
    hint: '',
    steps: [
      {
        ms: 1200, emotion: 'PANICKED', overlays: ['sweatdrop'],
        head: { kind: 'shake', count: 5, mood: 'frantic' },
      },
      { ms: 1400, emotion: 'TERRIFIED' },
      { ms: 1200, emotion: 'TERRIFIED', head: { kind: 'shake', count: 4, mood: 'frantic' } },
      { ms: 1600, emotion: 'EXHAUSTED' },
    ],
  },
  {
    id: 'no_coy',
    laps: 2,
    hint: '',
    steps: [
      // a fractional count is the point here: one and a half cycles ends the head *turned*
      // rather than back at centre, which is what a refusal that is not quite a refusal does
      {
        ms: 2400, emotion: 'SHY', overlays: ['blush', 'bow'],
        head: { kind: 'shake', count: 1.5, mood: 'coy' },
      },
      { ms: 2000, emotion: 'WINK' },
      { ms: 2200, emotion: 'WINK', head: { kind: 'shake', count: 1, mood: 'coy' } },
      { ms: 1800, emotion: 'WINK' },
    ],
  },
  {
    id: 'no_giggly',
    laps: 2,
    hint: '',
    steps: [
      {
        ms: 1800, emotion: 'GIGGLING', overlays: [],
        head: { kind: 'shake', count: 2, mood: 'amused' },
      },
      { ms: 2000, emotion: 'LAUGHING', head: { kind: 'shake', count: 3, mood: 'amused' } },
      { ms: 1600, emotion: 'SMUG' },
      { ms: 1800, emotion: 'HAPPY' },
    ],
  },
];

export const CHOREO: Record<ChoreoId, ChoreoDef> = Object.fromEntries(
  DEFS.map((d) => [d.id, d]),
) as Record<ChoreoId, ChoreoDef>;

export const CHOREO_IDS = DEFS.map((d) => d.id);

export const isChoreoId = (s: string): s is ChoreoId => Object.hasOwn(CHOREO, s);

/** Total run time of one pass, for callers that need to know how long to hold the claim. */
export function choreoLength(id: ChoreoId): number {
  return CHOREO[id].steps.reduce((n, s) => n + s.ms, 0);
}

/** How many passes this act plays before it hands the face back. */
export const choreoLaps = (id: ChoreoId): number => CHOREO[id].laps ?? 1;

/** End to end, every lap included — what an act actually costs in wall time. */
export const choreoTotal = (id: ChoreoId): number => choreoLength(id) * choreoLaps(id);

// ---- the drive script -------------------------------------------------------------------

/**
 * A speed script: the time within one lap at which each target is reached, plus the lap's
 * length and the id it came from. Derived from the act's own steps, never written twice.
 */
interface DriveScript {
  readonly id: ChoreoId;
  /** `at` ms into the lap, `to` the target 0..1 of the dial reached at that moment */
  readonly points: readonly { readonly at: number; readonly to: number }[];
  /** one lap, ms — the script wraps on it */
  readonly lap: number;
  /** how many ms into the lap the act first holds `driving` */
  readonly onset: number;
  /**
   * Amplitude of the ripple laid over the interpolated target, 0..1 of the dial.
   *
   * A cruise is not a constant: the road and the load move a real needle by a hair the whole
   * time. Without it, three of the five beats hold a flat number and the dial reads as a
   * picture — which is the defect this script was written to fix, so it would be a shame to
   * reintroduce it inside the fix. 0.018 is a quarter of one of the dial's own ticks.
   */
  readonly ripple: number;
  readonly rippleHz: number;
}

/** Build the script for any act whose steps carry a speed. Empty if none do. */
function driveScript(id: ChoreoId): DriveScript | null {
  const def = CHOREO[id];
  if (!def.steps.some((s) => s.drive !== undefined)) return null;
  const points: { at: number; to: number }[] = [];
  let t = 0;
  let onset = -1;
  for (const s of def.steps) {
    t += s.ms;
    if (onset < 0 && s.overlays?.includes('driving')) onset = t - s.ms;
    if (s.drive !== undefined) points.push({ at: t, to: s.drive });
  }
  return {
    id, points, lap: t, onset: onset < 0 ? 0 : onset, ripple: 0.018, rippleHz: 0.7,
  };
}

/**
 * Where the needle is being asked to go, `ms` into the script.
 *
 * Linear between the points and wrapping on the lap, so the last beat's target runs into the
 * first beat's — a second lap starts from a cruise rather than from a standstill. The ripple is
 * added after the interpolation and clamped with it.
 */
export function driveSpeedAt(script: DriveScript | null, ms: number): number {
  if (!script || !script.points.length) return 0;
  const { points, lap } = script;
  const t = ((ms % lap) + lap) % lap;
  const last = points[points.length - 1];
  let prevAt = last.at - lap;          // the wrap: the previous point is the last one, a lap ago
  let prevTo = last.to;
  let to = last.to;
  let at = last.at;
  for (const p of points) {
    if (t <= p.at) {
      at = p.at;
      to = p.to;
      break;
    }
    prevAt = p.at;
    prevTo = p.to;
  }
  const span = at - prevAt;
  const k = span > 0 ? (t - prevAt) / span : 1;
  const base = prevTo + (to - prevTo) * k;
  const ripple = Math.sin((ms / 1000) * Math.PI * 2 * script.rippleHz) * script.ripple;
  return Math.min(1, Math.max(0, base + ripple));
}

/**
 * The one act that drives a speed, resolved once at module load.
 *
 * `face/overlays.ts` reads these two so the `driving` element's needle has a real source
 * without the element knowing which act is playing: the profile is sampled on the element's own
 * ungated `age`, offset by where in the lap the act first holds it. If the model asks for
 * `driving` outside the act, the same plausible drive runs — which is still a drive, and is the
 * point of putting the profile in data rather than in the element.
 */
export const DRIVE_SCRIPT = driveScript('drive');

/** How far into the lap `drive` first holds the element. Derived, so it cannot drift. */
export const DRIVE_ONSET = DRIVE_SCRIPT?.onset ?? 0;
