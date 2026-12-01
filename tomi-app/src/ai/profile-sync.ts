import { S } from '@/settings/store';
import { genderCode } from '@/i18n';
import { api, signedIn } from './backend';

type Audience = 'child' | 'teen' | 'adult' | 'senior';

const RANGE_AUDIENCE: Record<string, Audience> = {
  '0-12': 'child',
  '13-17': 'teen',
  '18-34': 'adult',
  '35-44': 'adult',
  '45-64': 'adult',
  '35-64': 'adult', // no longer offered, still stored
  '65+': 'senior',
};

/**
 * The server keeps the profile now — it outlives this browser and is what the prompt reads.
 * This pushes what the onboarding and the PROFILE tab collected. Best effort: the chat body
 * still carries the same fields, and the server fills an empty profile from them.
 */
export async function pushProfile(opts: { clearEmpty?: boolean } = {}): Promise<void> {
  if (!signedIn()) return;
  const u = S.user;
  const age = parseInt(String(u.age).replace(/\D/g, ''), 10);
  const patch: Record<string, unknown> = {};
  // Only an edit in the PROFILE tab clears: a skipped onboarding question is "not told",
  // and must not wipe a name the server has since learned from the conversation.
  if (opts.clearEmpty) Object.assign(patch, { preferred_name: null, gender: null, age_years: null });
  if (u.name.trim()) patch.preferred_name = u.name.trim().slice(0, 80);
  const g = genderCode(u.gender);
  if (g) patch.gender = g;
  if (age >= 1 && age <= 120) {
    // the server lets an explicit audience override age, so a range picked at onboarding
    // must be dropped once a real age is known — or a child who grew up stays one
    Object.assign(patch, { age_years: age, audience: null, custom: { age_range: null } });
  } else if (RANGE_AUDIENCE[u.ageRange]) {
    patch.audience = RANGE_AUDIENCE[u.ageRange];
    patch.custom = { age_range: u.ageRange };
  }
  if (!Object.keys(patch).length) return;
  try {
    await api('/api/profile', { method: 'PATCH', body: JSON.stringify(patch) });
  } catch {
    /* the next chat request carries the same fields; nothing is lost by failing here */
  }
}
