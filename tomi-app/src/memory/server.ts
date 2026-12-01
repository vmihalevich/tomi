import { S, save } from '@/settings/store';
import { api, signedIn } from '@/ai/backend';
import type { MemoryMode } from '@/settings/types';

/**
 * The memory that lives on the server, as the person it is about can see it.
 *
 * Everything here is readable, correctable and erasable by the user — the panel is the
 * whole point of the module. Notes typed by hand stay in `./index.ts`; this file only
 * deals with what the server worked out on its own.
 */

export type FactKind =
  | 'identity' | 'preference' | 'relation' | 'project' | 'event' | 'boundary' | 'state' | 'style';

export interface Fact {
  id: number;
  kind: FactKind;
  subject: string;
  content: string;
  confidence: number;
  pinned: boolean;
  valid_from: string;
  valid_to: string | null;
  superseded_by: number | null;
  last_confirmed_at: string;
  use_count: number;
  useful_count: number;
}

export interface SessionRow {
  id: number;
  started_at: string;
  ended_at: string | null;
}

export const listFacts = (): Promise<Fact[]> => api<Fact[]>('/api/memory/facts');

export const searchFacts = (query: string): Promise<Fact[]> =>
  api<Fact[]>(`/api/memory/search?q=${encodeURIComponent(query)}`);

export const pinFact = (id: number, pinned: boolean): Promise<{ ok: boolean }> =>
  api<{ ok: boolean }>(`/api/memory/facts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ pinned }),
  });

/** "Forget that": the row survives as history, it just stops being true. */
export const forgetFact = (id: number): Promise<{ ok: boolean }> =>
  api<{ ok: boolean }>(`/api/memory/facts/${id}`, { method: 'DELETE' });

export const listSessions = (): Promise<SessionRow[]> => api<SessionRow[]>('/api/sessions');

export const deleteSession = (id: number): Promise<{ ok: boolean }> =>
  api<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' });

export const exportMemory = (): Promise<unknown> => api<unknown>('/api/memory/export');

export const eraseMemory = (): Promise<{ ok: boolean }> =>
  api<{ ok: boolean }>('/api/memory/all', { method: 'DELETE' });

/**
 * The mode is a promise about storage, so it is saved locally even when the server call
 * fails — but the caller is told, because a promise the server never heard is not kept.
 */
export async function setMemoryMode(mode: MemoryMode): Promise<void> {
  S.memMode = mode;
  save();
  if (!signedIn()) return;
  await api<{ ok: boolean }>('/api/me', {
    method: 'PATCH',
    body: JSON.stringify({ memory_mode: mode }),
  });
}

/**
 * Mirrors `memory_half_life` on the server: stored confidence is raw, and what the ranker
 * actually believes is that number halved every so many days since the last confirmation.
 * A fact nobody has repeated in a year is not a lie, it is stale — and the difference is
 * exactly what a person needs to see before deciding to delete it.
 */
const HALF_LIFE_DAYS: Record<FactKind, number> = {
  identity: 3650,
  boundary: 3650,
  relation: 730,
  preference: 365,
  project: 90,
  event: 30,
  state: 3,
  style: 365,
};

export type Certainty = 'sure' | 'likely' | 'stale';

export function certainty(f: Fact): Certainty {
  const half = HALF_LIFE_DAYS[f.kind] ?? 365;
  const ageDays = (Date.now() - Date.parse(f.last_confirmed_at)) / 86_400_000;
  const decayed = Number.isFinite(ageDays)
    ? f.confidence * Math.pow(2, -Math.max(0, ageDays) / half)
    : f.confidence;
  if (decayed >= 0.7) return 'sure';
  return decayed >= 0.4 ? 'likely' : 'stale';
}
