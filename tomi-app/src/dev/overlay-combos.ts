import type { OverlayId } from '@/face/overlay-types';

/**
 * The combination table, in a form the harness can walk.
 *
 * The prose version lives in face/overlays.ts, next to the gates it describes. This is the
 * same table as data, and it exists because a documented emergent behaviour that nobody can
 * *reach* is a claim rather than a feature: `?emocycle&pairs` steps through every row, with
 * the face that opens the gate already set, and `expect` printed on screen so what you are
 * meant to be looking at is not left to memory.
 *
 * Each row names the face — or the second overlay — that makes the combination happen. Rows
 * with two ids are the ones where one element reads the other; those are the easiest to
 * break by accident, because neither file mentions the pair anywhere near the code that
 * implements it.
 */
interface Combo {
  ids: readonly OverlayId[];
  /** faces to try it against, in order */
  faces: readonly string[];
  /** what should be visible — printed in the HUD */
  expect: string;
}

export const COMBOS: readonly Combo[] = [
  // ---- gated on the deliberate gaze ----
  {
    ids: ['idea', 'thoughts'],
    faces: ['THINKING', 'INSPIRED', 'WRITING'],
    expect: 'the bulb pulses only while the gaze is up; on WRITING it goes dark and holds',
  },

  // ---- gated on the lids ----
  {
    ids: ['tear'],
    faces: ['CRYING', 'MELANCHOLY', 'SURPRISED'],
    expect: 'STUNNED holds the drop at the rim (eyes wide); CRYING lets it run down the cheek',
  },
  {
    ids: ['sobbing'],
    faces: ['SOBBING', 'CRYING', 'SURPRISED'],
    expect: 'two streams while the lids are low, held at the rim while they are not',
  },
  {
    ids: ['dream'],
    faces: ['SLEEPING', 'DREAMY', 'CURIOUS'],
    expect: 'SLEEPING: the cloud drifts. DREAMY and ALERT: gate 0, frozen where it was',
  },
  {
    ids: ['blanket'],
    faces: ['CURIOUS', 'SLEEPY', 'SLEEPING'],
    expect: 'loose round the shoulders on ALERT, pulled up under the chin on SLEEPING',
  },

  // ---- gated on the mouth ----
  {
    ids: ['notes'],
    faces: ['COZY', 'SINGING'],
    expect: 'SINGING opens the mouth and the stream of notes thickens',
  },
  {
    ids: ['notes', 'headphones'],
    faces: ['VIBING'],
    expect: 'the notes pull in to the ear cups and start at ear height, not at the frame edge',
  },
  {
    ids: ['bubbles'],
    faces: ['NEUTRAL', 'SINGING', 'LAUGHING'],
    expect: 'a closed mouth blows none; the ones already out keep rising',
  },
  {
    ids: ['song'],
    faces: ['SINGING', 'NEUTRAL'],
    expect: 'SINGING streams; HUMMING and NEUTRAL emit nothing and the ones out finish their arc',
  },
  {
    ids: ['song'],
    faces: ['SINGING', 'MELANCHOLY', 'CRYING'],
    expect: 'sharps on the smile, flats going *downward* on the downturned mouth — a lament',
  },
  {
    ids: ['song', 'notes'],
    faces: ['SINGING', 'THINKING'],
    expect: 'side by side: on HMM the notes keep rising and the song stops. That is the difference',
  },
  {
    ids: ['confetti'],
    faces: ['NEUTRAL', 'ECSTATIC'],
    expect: 'falls faster over the wider grin',
  },
  {
    ids: ['crown'],
    faces: ['SMUG', 'EXCITED', 'GUILTY', 'SAD'],
    expect: 'straight on the proud face, slipped over one ear on the guilty one',
  },

  // ---- gated on the jitter ----
  {
    ids: ['sweatdrop'],
    faces: ['WORRIED', 'TERRIFIED'],
    expect: 'beads run faster the more the face trembles; never over the left eye',
  },

  {
    ids: ['headband'],
    faces: ['CALM', 'FOCUSED', 'EXHAUSTED'],
    expect: 'still on the calm face, shifting on the working one',
  },
  {
    ids: ['disco'],
    faces: ['CALM', 'VIBING', 'PARTY'],
    expect: 'the beams speed up on a face already moving; nothing buries the face at 0.13 alpha',
  },

  // ---- gated on the sideways gaze ----
  {
    ids: ['halo'],
    faces: ['COZY', 'DEVILISH', 'SMUG'],
    expect: 'level over the innocent face, tilted and sliding over the scheming one',
  },
  {
    ids: ['question'],
    faces: ['BORED', 'THINKING', 'SCANNING'],
    expect: 'held still over the face staring straight ahead, bobbing over the sweeping ones',
  },

  // ---- driven by how long the mood has lasted ----
  {
    ids: ['question', 'thoughts'],
    faces: ['CONFUSED'],
    expect: 'watch one beat through: the mark grows for 4.5 s and then a second one fades in',
  },

  // ---- driven by the blush ----
  {
    ids: ['thermometer'],
    faces: ['CURIOUS', 'SICK'],
    expect: 'the mercury climbs faster the redder the face, and saturates — it does not loop',
  },
  {
    ids: ['fever'],
    faces: ['SICK', 'ANGRY'],
    expect: 'the same heat lines: a temperature over SICK, steam off the head over SEETHING',
  },

  // ---- one overlay reading another ----
  {
    ids: ['sun'],
    faces: ['NEUTRAL', 'FOCUSED'],
    expect: 'the squint is the overlay, not the emotion — bias lidT ≈ 0.34',
  },
  {
    ids: ['sun', 'sunglasses'],
    faces: ['SMUG'],
    expect: 'bias lidT drops to ≈ 0.05: the tinted lens cancels the sun',
  },
  {
    ids: ['sun', 'visor'],
    faces: ['SMUG'],
    expect: 'same cancellation through a different piece of glass',
  },
  {
    ids: ['rain'],
    faces: ['SAD', 'MELANCHOLY'],
    expect: 'drops reach the bottom of the frame; bias browY ≈ 5',
  },
  {
    ids: ['rain', 'umbrella'],
    faces: ['COZY'],
    expect: 'nothing falls inside the canopy, and the downcast bias lifts to ≈ 1',
  },
  {
    ids: ['rain', 'lightning'],
    faces: ['SCARED', 'FOCUSED'],
    expect: 'gate ≈ 1.3 rather than 0.55 — strikes come about twice as often in the rain',
  },

  {
    ids: ['thermometer', 'blanket'],
    faces: ['SICK'],
    expect: 'gate ~1.5× the thermometer alone: it reads higher under the covers',
  },
  {
    ids: ['fever', 'blanket'],
    faces: ['SICK'],
    expect: 'more heat too — two elements reading one intensity, with no link between them',
  },
  {
    ids: ['gloom'],
    faces: ['WORRIED', 'CALM'],
    expect: 'nine seconds to close as far as it goes, then it holds. It never reopens',
  },
  {
    ids: ['flash', 'gloom'],
    faces: ['CALM'],
    expect: 'gate ~1.4 rather than 0.5, and each bang brighter: a flash in the dark',
  },
  {
    ids: ['disco', 'song'],
    faces: ['SINGING', 'THINKING'],
    expect: 'the beams pulse harder once notes are actually coming out; on HMM both settle',
  },

  // ---- four at once: the composition cap ----
  {
    ids: ['night', 'sleeping', 'dream', 'blush'],
    faces: ['SLEEPING'],
    expect: 'the cap is 4: all four are live, in three different z-bands',
  },
  {
    ids: ['rain', 'umbrella', 'lightning', 'glasses'],
    faces: ['FOCUSED'],
    expect: 'weather, a held thing, an air element and eyewear, all legible at once',
  },
  {
    ids: ['blanket', 'thermometer', 'fever', 'sweatdrop'],
    faces: ['SICK'],
    expect: 'the four slots being ill needs — body, mouth, free and brow. All four gates agree',
  },
];
