import { OVERLAYS } from '@/face/overlays';
import type { OverlayId } from '@/face/overlay-types';
import { CHOREO, type ChoreoId } from '@/face/choreography';
import { overlayFamily } from './overlay-families';
import { ACTS } from './acts';
import { EXPRESSIONS } from './expressions';
import { QUIET } from './autonomous-model';

/**
 * What the local layer may reach for when nobody asked: the filters `autonomous.ts` applies,
 * kept apart so `scripts/check-reach.mjs` judges a rule by the same test that fires it.
 */

/** Slots drawn on or just above the face. Unasked, the layer reaches for nothing else. */
const FACE_SLOTS: ReadonlySet<string> = new Set(['eyes', 'cheeks', 'brow', 'above']);
/** Slotless marks that float over the head the way an `above` prop does. */
const OVERHEAD: ReadonlySet<OverlayId> = new Set<OverlayId>(['thoughts', 'dream', 'notes']);

export const onFace = (id: OverlayId): boolean =>
  (FACE_SLOTS.has(OVERLAYS[id]?.slot ?? '') || OVERHEAD.has(id)) && overlayFamily(id) !== 'weather';

const ACT_BY_ID = new Map(ACTS.map((a) => [a.id, a]));

/** An act made of the face alone — no scenery, no held props, no shouting. */
export function quietAct(id: ChoreoId): boolean {
  const act = ACT_BY_ID.get(id);
  if (!act || act.tone.arousal > QUIET.actArousalMax) return false;
  return CHOREO[id].steps.every((st) => (st.overlays ?? []).every(onFace));
}

const AROUSAL = new Map(EXPRESSIONS.map((e) => [e.name, e.tone.arousal]));

/** Calm enough for an idle look-in. */
export const quietEnough = (name: string): boolean => (AROUSAL.get(name) ?? 1) <= QUIET.idleArousalMax;
