/**
 * The head shell: an optional body for the face to sit in.
 *
 * A shell is **scenery around the face, never a replacement for it.** The eyes, brows, mouth,
 * overlays, particles and speech all keep working exactly as they did and are drawn on top;
 * a shell may not touch a spring, claim an emotion or hide a feature. It draws in two passes
 * around the face — `back` for the casing, the ears and the outline, `front` for whiskers, a
 * highlight, a rim — and that is the whole of its contract with `face.ts`.
 *
 * The default is `none`, which is the look this app shipped with, and it costs one comparison
 * and a return. That is deliberate: a default that spends a save/restore pair, a frame object
 * and a branch per shell is a default that shows up in a profile of a feature nobody enabled.
 *
 * ## Where the two halves live
 *
 * This file is the model: the registry, the setting, the shell's own clock, its breath and
 * its cross-fade. `face/head-shell-art.ts` is the drawing and nothing else — fifteen
 * `ShellArt` records, each a `back` and an optional `front`. The frame handed to them
 * (`ShellFrame`) is computed here, once per pass, into one reused object.
 *
 * ## The dimensions a shell may not break
 *
 * These are load-bearing, they are why the art looks the way it does, and the next person to
 * add a sixteenth shell should find them here rather than in a task description:
 *
 *  - **The frame is a logical 480x270.** The eyes sit at (240 ± 56, 105), the mouth below.
 *  - **The face's box is untouchable: nothing opaque inside x 130..350, y 40..215.** The
 *    widest emotion in the catalogue reaches x 344 and spans y 53..157. Anything opaque laid
 *    in that rectangle is either covered by the face or — worse — grows *through* it: the
 *    glow pass blooms a teal outline through any opaque fill drawn over it, which is exactly
 *    why the overlay layer's eyelids are clips and not fills (see `EYE_KEEPOUT` and the note
 *    on `lidRoom` in overlay-model.ts).
 *  - **The head's working space is about y 20..250.** Ears and horns must not leave the frame,
 *    and hats already own y 32..46 — a tall-eared shell under a hat is allowed to look
 *    crowded, it is not allowed to break.
 *  - **64 columns, 7.5 px a cell.** A stroke thinner than about 8 px does not exist on this
 *    display; an ear 6 px wide is not a small ear, it is an absent one. `CELL_PX` and
 *    `MIN_CELLS` in overlay-model.ts are the same two numbers, arrived at the same way.
 *  - **The cost of a frame.** A shell draws at 60 fps behind everything else. No `shadowBlur`
 *    and no gradient built per frame — build one once and keep it in the art module.
 *
 * ## Two signals a shell must not invent for itself
 *
 *  - **Breath.** `ShellFrame.breath` is the face's own respiration curve from `face/life.ts`,
 *    the same one the head rides in `drawFace` and the same one the mouth rides — because two
 *    disagreeing respiration clocks on one face is a thing you see immediately without being
 *    able to say what is wrong. It is the raw curve: **1 is fully inhaled, 0 fully exhaled**,
 *    matching `breathK()`, `BREATH.mean` and the sign of `breathY()`. With head bobbing
 *    switched off it is held at `BREATH.mean`, so a shell does not breathe while the head it
 *    is wrapped around sits still.
 *  - **Sleep.** `ShellFrame.sleep` is how heavy the lids are, taken from the same pose signal
 *    and the same two thresholds `life.ts` uses to decide a face is drowsy — so ears droop on
 *    TIRED, DOZING, SLEEPING and LOWPOWER alike without this module naming a single emotion.
 *    Blinks are excluded on purpose: ears that drop on every blink read as a twitch.
 */

import { C, type RGB } from '@/config/themes';
import { S } from '@/settings/store';
import { SHELL_KEYS, type HeadKey, type ShellKey } from '@/settings/types';
import type { ExtraKey } from '@/i18n/extra';
import { SHELLS, type ShellFrame, type ShellId } from './head-shell-art';
import { breathK } from './life';
import { BREATH } from './model';
import { sides } from './state';

/** Which pass is being drawn: behind the face, or in front of it. */
type ShellPass = 'back' | 'front';

// ---- the registry, as the settings panel reads it --------------------------------------

type HeadGroupId = 'bots' | 'animals' | 'beings';

/**
 * Which family each shell belongs to.
 *
 * Typed `Record<ShellId, …>` on purpose, and this is the one line that makes the registry
 * self-maintaining: a sixteenth shell added to `head-shell-art.ts` does not compile until it
 * is classified here, and it does not compile *here* until its name is also in `SHELL_KEYS`
 * (settings/types.ts), because the lookups below index this table with a `ShellKey`. The two
 * lists therefore cannot drift apart in silence — which they otherwise would, the art being
 * one agent's file and the setting another's.
 */
const GROUP_OF: Record<ShellId, HeadGroupId> = {
  bot_classic: 'bots',
  bot_visor: 'bots',
  bot_dome: 'bots',
  bot_boxy: 'bots',
  bot_capsule: 'bots',
  cat: 'animals',
  bear: 'animals',
  bunny: 'animals',
  fox: 'animals',
  frog: 'animals',
  droplet: 'beings',
  slime: 'beings',
  star: 'beings',
  ghost: 'beings',
  cloud: 'beings',
};

const GROUP_LABEL: Record<HeadGroupId, ExtraKey> = {
  bots: 'headBots',
  animals: 'headAnimals',
  beings: 'headBeings',
};

/** Dictionary key for every value the setting may hold, `none` included. */
export const HEAD_LABEL: Record<HeadKey, ExtraKey> = {
  none: 'headNone',
  bot_classic: 'headBotClassic',
  bot_visor: 'headBotVisor',
  bot_dome: 'headBotDome',
  bot_boxy: 'headBotBoxy',
  bot_capsule: 'headBotCapsule',
  cat: 'headCat',
  bear: 'headBear',
  bunny: 'headBunny',
  fox: 'headFox',
  frog: 'headFrog',
  droplet: 'headDroplet',
  slime: 'headSlime',
  star: 'headStar',
  ghost: 'headGhost',
  cloud: 'headCloud',
};

interface HeadGroup {
  readonly id: HeadGroupId;
  readonly label: ExtraKey;
  readonly ids: readonly ShellKey[];
}

/**
 * The shells grouped for the panel, in the order `SHELL_KEYS` declares them.
 *
 * The panel builds its cells from this and counts them from `SHELL_COUNT`; nothing in the UI
 * knows that there are fifteen, for the same reason the overlay switches read their counts
 * from the catalogue instead of carrying a number that goes stale the day someone adds one.
 */
export const HEAD_GROUPS: readonly HeadGroup[] = (
  ['bots', 'animals', 'beings'] as const
).map((id) => ({
  id,
  label: GROUP_LABEL[id],
  ids: SHELL_KEYS.filter((k) => GROUP_OF[k] === id),
}));

/** How many shells there are — `HEAD_KEYS` minus `none`. */
export const SHELL_COUNT = SHELL_KEYS.length;

// ---- the cross-fade ---------------------------------------------------------------------

/**
 * Seconds for a shell to arrive or leave.
 *
 * Switching a shell in the panel must not be a click. The overlay layer already answers this
 * shape of problem — an exponential approach per element with an epsilon below which a
 * departed element is considered gone and its clocks reset (`FADE_DEFAULT`, `LIVE_EPS`,
 * `RESET_EPS` in overlay-model.ts) — and this is the same idea at the scale this subsystem
 * needs: exactly two shells can be on screen at once, the one arriving and the one leaving,
 * so two scalars replace a pool. Slower than the overlay layer's 0.3 s because a whole body
 * crossing over is a bigger event than a tear appearing.
 */
const SHELL_FADE_S = 0.42;
/** below this the outgoing shell is gone: dropped, and its clock forgotten */
const SHELL_GONE_EPS = 0.004;

/** the shell the setting currently asks for, or null while it is `none` */
let curId: ShellId | null = null;
/** its alpha, rising to 1 */
let curA = 0;
/** its own clock, seconds since it appeared */
let curT = 0;

/** the shell being replaced, still fading */
let outId: ShellId | null = null;
let outA = 0;
let outT = 0;

/**
 * True while anything is on screen or on its way off it.
 *
 * Read on the first line of `drawShell` so the default costs one boolean and one string
 * comparison — no context save, no frame object, no allocation.
 */
let live = false;

function step(dt: number): void {
  const want: ShellId | null = S.head === 'none' ? null : S.head;

  if (want !== curId) {
    // Whichever of the two is more visible is the one that leaves. Without this a fast
    // double switch strands a third shell at half alpha for ever: the incoming one, barely
    // faded in, would take the outgoing slot and evict a body still at 90 %.
    if (curA >= outA) {
      outId = curId;
      outA = curA;
      outT = curT;
    }
    curId = want;
    curA = 0;
    curT = 0;
  }

  // exponential approach, framerate-independent: 1 - e^(-dt/tau), same as the overlay layer
  const k = 1 - Math.exp(-dt / SHELL_FADE_S);

  if (curId) {
    curA += (1 - curA) * k;
    curT += dt;
  }

  if (outId) {
    outA -= outA * k;
    // the departing shell keeps running its own animation while it fades; freezing it on the
    // frame of the switch turns a cross-fade into a photograph dissolving
    outT += dt;
    if (outA < SHELL_GONE_EPS) {
      outId = null;
      outA = 0;
      outT = 0;
    }
  }

  live = curId !== null || outId !== null;
}

// ---- the frame handed to the art --------------------------------------------------------

/**
 * One reused object, in the spirit of `faceView()`: the art is called at most four times a
 * frame (two shells, two passes) and none of those calls should allocate.
 */
const frame: ShellFrame = { t: 0, breath: BREATH.mean, sleep: 0, col: '', acc: '', a: 0 };

/**
 * Theme colours as canvas strings, cached on the palette's identity.
 *
 * `MAIN` and `ACC` are reassigned by `setTheme`, so a reference comparison is exactly the
 * right invalidation and the common case is two comparisons per frame instead of two string
 * builds. Fully opaque: the fade is `ShellFrame.a`, and mixing the two would mean an art
 * module could not tell its own translucency from the caller's.
 */
let mainRef: RGB | null = null;
let mainStr = '';
let accRef: RGB | null = null;
let accStr = '';

function paint(c: CanvasRenderingContext2D, id: ShellId, pass: ShellPass, t: number, a: number): void {
  const art = SHELLS[id];
  const fn = pass === 'back' ? art.back : art.front;
  if (!fn) return; // `front` is optional: most shells are all casing and no rim
  frame.t = t;
  frame.a = a;
  // save/restore around the art, not inside it: a shell that leaves a transform, a clip or a
  // fillStyle behind would corrupt the eyes drawn next, and that is a bug nobody would look
  // for in this file
  c.save();
  fn(c, frame);
  c.restore();
}

/**
 * Draw the shell for one pass.
 *
 * Called twice from `drawFace`, inside the head-motion transform, so a shell rides the head's
 * nods and tilts the way a body does. `dt` is seconds; the clocks advance on the `back` pass
 * only, because that is the pass `drawFace` reaches first and stepping on both would run the
 * cross-fade and every shell animation at double speed.
 *
 * `now` is accepted and deliberately unused. A shell animates on `ShellFrame.t`, its own clock,
 * which starts at zero when it appears and is thrown away when it leaves — so a shell chosen
 * an hour into a session opens on its first frame rather than halfway through a cycle it has
 * never been part of. The parameter stays in the signature because the two hooks in `face.ts`
 * pass the same arguments as the overlay layer's, and a shell that one day needs the wall
 * clock (a slow drift shared with something else on screen) should not change them to get it.
 */
export function drawShell(
  c: CanvasRenderingContext2D,
  pass: ShellPass,
  _now: number,
  dt: number,
  main: RGB,
  acc: RGB,
): void {
  if (!live && S.head === 'none') return;

  if (pass === 'back') step(dt);
  if (!live) return;

  if (main !== mainRef) {
    mainRef = main;
    mainStr = C(main, 1);
  }
  if (acc !== accRef) {
    accRef = acc;
    accStr = C(acc, 1);
  }
  frame.col = mainStr;
  frame.acc = accStr;

  // The head bobs on this same curve in drawFace and the mouth rides it in the block below
  // that; held at the mean when bobbing is off, so nothing on the face breathes alone.
  frame.breath = S.headBob ? breathK() : BREATH.mean;

  // How shut the lids are, from the springs rather than from the blink — the same signal and
  // the same two thresholds `life.ts` reads to decide a pose is drowsy, so no emotion is
  // named here and none has to be when the catalogue grows.
  const lid = (sides.L.lidT.x + sides.R.lidT.x) / 2;
  frame.sleep = lid > BREATH.drowsyFrom
    ? Math.min(1, (lid - BREATH.drowsyFrom) / BREATH.drowsySpan)
    : 0;

  // the one leaving goes first, so the arriving shell is the one on top
  if (outId && outA > 0) paint(c, outId, pass, outT, outA);
  if (curId && curA > 0) paint(c, curId, pass, curT, curA);
}

/** Re-exported so the settings panel needs one import for the whole registry. */
export type { HeadKey };
