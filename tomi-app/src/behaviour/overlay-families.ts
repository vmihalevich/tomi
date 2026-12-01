import { OVERLAYS, OVERLAY_IDS } from '@/face/overlays';
import type { OverlayId } from '@/face/overlay-types';
import { S } from '@/settings/store';

/**
 * Which switch in the settings panel owns which overlay.
 *
 * One master toggle was not enough: the elements are not one kind of thing. A pair of glasses
 * is something the bot wears; rain falling over the whole frame is weather happening to it,
 * and the second is the one that turns out to bother people. So there are three families and
 * a master.
 *
 * The families are derived from the catalogue rather than listed, because the catalogue
 * grows: an element added tomorrow must land in a family without anybody editing this file,
 * and it must land in one that is *on* by default, or a new element would ship invisible.
 * The slot is the primary signal — it is already an anatomical statement — and the id is the
 * fallback for the free-standing atmospheric elements, which have no slot precisely because
 * they conflict with nothing.
 *
 * Nothing here decides what appears; it decides what is *permitted* to. The deciding still
 * happens in one place (overlay-channel.ts), which is where this is applied — once, to every
 * producer, so the model's choice and a local rule's hunch obey the same switch without
 * either of them knowing it exists.
 */

type OverlayFamily = 'worn' | 'weather' | 'props';

/** Worn on the body: over the eyes, over the ears, on the scalp. */
const WORN_SLOTS = new Set(['eyewear', 'ears', 'hat']);

/** One source of light, one kind of falling thing — the full-frame weather slots. */
const SKY_SLOTS = new Set(['sky', 'precip']);

/**
 * Atmospheric elements that hold no slot.
 *
 * They conflict with nothing, so the slot machinery has nothing to say about them, and the
 * name is the only signal left. Matched whole rather than as a prefix: `sun` is weather and
 * `sunglasses` is worn, and a prefix match would put the glasses in the sky.
 */
const WEATHER_ID =
  /^(rain|snow|sun|night|moon|stars|storm|cloud|clouds|fog|mist|haze|hail|sleet|wind|lightning|thunder|leaves|umbrella|spotlight|rainbow|puddle|shiver|melting|ice_block)$/;
// `shiver`, `melting` and `ice_block` are the body reacting to weather rather than weather
// itself, so anatomically they are props — and that is the wrong answer for the switch.
// Somebody who turns the weather off to stop the snow has not asked to keep a frost frame,
// and somebody who turns it off to stop the sun has not asked to keep a spreading puddle.
// The toggle is about what the person sees, not about where the pixels come from.

/**
 * In a weather slot, but not weather.
 *
 * `confetti` falls, so it is in the `precip` slot; `spotlight` is a light source, so it is in
 * `sky`. Both are correct anatomically and wrong for the switch: somebody who turns off the
 * weather because the rain is distracting has not asked to lose the confetti on their
 * birthday. Small and named rather than derived, because the whole point is that these two
 * are exceptions — anything new in those slots defaults to weather, which is right.
 */
const NOT_WEATHER = new Set<string>(['confetti', 'spotlight']);

export function overlayFamily(id: OverlayId): OverlayFamily {
  const slot = OVERLAYS[id]?.slot ?? null;
  if (slot && WORN_SLOTS.has(slot)) return 'worn';
  if (!NOT_WEATHER.has(id) && ((slot && SKY_SLOTS.has(slot)) || WEATHER_ID.test(id))) {
    return 'weather';
  }
  // everything else — a tear, a blush, a bulb, a thought bubble, music notes. The default is
  // deliberately the family that is on and stays on: an unclassified new element shows up.
  return 'props';
}

/** Is this family switched on right now? The master switch gates all three. */
function familyEnabled(f: OverlayFamily): boolean {
  if (!S.overlays) return false;
  switch (f) {
    case 'worn':
      return S.ovlWorn;
    case 'weather':
      return S.ovlWeather;
    case 'props':
      return S.ovlProps;
  }
}

const overlayAllowed = (id: OverlayId): boolean => familyEnabled(overlayFamily(id));

/**
 * Drop what the user switched off.
 *
 * Returns the same array instance when nothing is filtered, so the common case — every
 * family on, which is the default — costs one pass and no allocation.
 */
export function filterOverlays(ids: readonly OverlayId[]): readonly OverlayId[] {
  if (!S.overlays) return [];
  if (!ids.length) return ids;
  let drop = false;
  for (const id of ids) {
    if (!overlayAllowed(id)) {
      drop = true;
      break;
    }
  }
  return drop ? ids.filter(overlayAllowed) : ids;
}

/** How many of each family exist — for the settings panel's counts and the debug CLI. */
export function familyCounts(): Record<OverlayFamily, number> {
  const n: Record<OverlayFamily, number> = { worn: 0, weather: 0, props: 0 };
  for (const id of OVERLAY_IDS) n[overlayFamily(id)]++;
  return n;
}
