import { z } from 'zod';
import { q, one } from '../db/pool.js';
import type { Audience, PromptProfile } from '../ai/prompt-user.js';

/**
 * The user's profile, kept by the server.
 *
 * Four writers, one table, and a rule about who may overwrite whom (`sources` records the
 * last writer per field):
 *
 *   user     PATCH /api/profile — the person typed it. Always wins.
 *   tool     a model tool call made on the user's explicit request. Always writes.
 *   extract  the memory extractor. Fills gaps and corrects its own values; never clears a
 *            field and never overwrites one the person typed or asked a tool to set.
 *   client   the legacy per-request profile from the app. Only ever fills an empty row.
 */

export type { Audience };
export type ProfileSource = 'user' | 'client' | 'extract' | 'tool';
export type Gender = 'm' | 'f' | 'n';

export interface UserProfile {
  preferred_name: string | null;
  gender: Gender | null;
  /** YYYY-MM-DD */
  birth_date: string | null;
  age_years: number | null;
  /** when age_years was stated, ISO */
  age_set_at: string | null;
  /** explicit override; the derived audience comes from audienceFor() */
  audience: Audience | null;
  occupation: string | null;
  location: string | null;
  timezone: string | null;
  preferred_language: string | null;
  about: string | null;
  custom: Record<string, string>;
  /** what the user asked Tomi to be; null = derived in ai/persona.ts */
  companion_gender: Gender | null;
  sources: Partial<Record<ProfileField, ProfileSource>>;
  updated_at: string | null;
}

export const PROFILE_FIELDS = [
  'preferred_name', 'gender', 'birth_date', 'age_years', 'audience', 'occupation',
  'location', 'timezone', 'preferred_language', 'about', 'custom', 'companion_gender',
] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

/** null clears a field; an absent key leaves it alone */
export type ProfilePatch = Partial<{
  preferred_name: string | null;
  gender: Gender | null;
  birth_date: string | null;
  age_years: number | null;
  audience: Audience | null;
  occupation: string | null;
  location: string | null;
  timezone: string | null;
  preferred_language: string | null;
  about: string | null;
  /** merged key by key; a null value removes that key; `custom: null` clears the map */
  custom: Record<string, string | null> | null;
  companion_gender: Gender | null;
}>;

export const LIMITS = {
  name: 80,
  short: 120,
  timezone: 64,
  language: 16,
  about: 4000,
  customKeys: 20,
  customValue: 200,
} as const;

export const CUSTOM_KEY = /^[a-z0-9_-]{1,32}$/;
const LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// ---------- age and audience ----------

/** Whole years from `from` to `to`, by calendar, not by dividing milliseconds. */
function fullYears(from: Date, to: Date): number {
  let years = to.getUTCFullYear() - from.getUTCFullYear();
  const beforeAnniversary =
    to.getUTCMonth() < from.getUTCMonth() ||
    (to.getUTCMonth() === from.getUTCMonth() && to.getUTCDate() < from.getUTCDate());
  if (beforeAnniversary) years--;
  return years;
}

/** A real calendar day, or null. `2026-02-30` is not a birthday. */
export function parseIsoDay(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const m = ISO_DAY.exec(v.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3]) ? d : null;
}

/**
 * Age today. A birth date is exact. A stated age is advanced by the whole years since it was
 * stated: someone who was 12 a year ago is at least 13 now, and a companion that keeps
 * treating a teenager as a child for years is worse than one that never knew.
 */
export function effectiveAge(
  p: Pick<UserProfile, 'birth_date' | 'age_years' | 'age_set_at'> | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!p) return null;
  const born = parseIsoDay(p.birth_date);
  if (born) {
    const a = fullYears(born, now);
    return a >= 0 && a <= 130 ? a : null;
  }
  if (p.age_years == null) return null;
  const said = p.age_set_at ? new Date(p.age_set_at) : null;
  const since = said && !Number.isNaN(said.getTime()) ? Math.max(0, fullYears(said, now)) : 0;
  return p.age_years + since;
}

/**
 * Thresholds: under 13 is a child (the age most services draw the line at, COPPA's
 * included), 13–17 a teen, 65 and over a senior. Unknown stays unknown — guessing an
 * audience from nothing is how an adult gets talked to like a child.
 */
export function ageToAudience(age: number | null | undefined): Audience | null {
  if (age == null || !Number.isFinite(age)) return null;
  if (age < 13) return 'child';
  if (age < 18) return 'teen';
  if (age >= 65) return 'senior';
  return 'adult';
}

export function audienceFor(
  p: Pick<UserProfile, 'audience' | 'birth_date' | 'age_years' | 'age_set_at'> | null | undefined,
  now: Date = new Date(),
): Audience | null {
  if (!p) return null;
  return p.audience ?? ageToAudience(effectiveAge(p, now));
}

// ---------- validation ----------

/** Single-line fields end up inside a prompt: one line, trimmed, no control characters. */
export function oneLine(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** The IANA spelling of a zone ('europe/berlin' -> 'Europe/Berlin'), or null if unknown. */
export function canonicalTimezone(tz: string): string | null {
  if (!tz || tz.length > LIMITS.timezone) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export const validTimezone = (tz: string): boolean => canonicalTimezone(tz) !== null;

/** A birth date a living person can have. */
export function validBirthDate(v: string, now: Date = new Date()): boolean {
  const d = parseIsoDay(v);
  if (!d || d.getUTCFullYear() < 1900 || d.getTime() > now.getTime()) return false;
  const age = fullYears(d, now);
  return age >= 1 && age <= 120;
}

/** '' and null both mean "clear"; everything else is trimmed text within a length. */
const text = (max: number, single = true) =>
  z.union([z.string(), z.null()]).transform((v, ctx) => {
    if (v === null) return null;
    const t = single ? oneLine(v) : v.trim();
    if (!t) return null;
    if (t.length > max) {
      ctx.addIssue({ code: 'custom', message: `too long (max ${max})` });
      return z.NEVER;
    }
    return t;
  });

const clearable = <T extends z.ZodTypeAny>(inner: T) =>
  z.union([z.literal(''), z.null(), inner]).transform((v) => (v === '' || v === null ? null : v));

/**
 * The PATCH body. Strict: an unknown key is a client bug worth hearing about, not something
 * to drop in silence. Exported for the tool-calling layer, which validates the same shape.
 */
export const ProfilePatchSchema = z.object({
  preferred_name: text(LIMITS.name).optional(),
  gender: clearable(z.enum(['m', 'f', 'n'])).optional(),
  birth_date: clearable(
    z.string().refine((v) => validBirthDate(v), 'birth_date must be a real YYYY-MM-DD date, age 1-120'),
  ).optional(),
  age_years: clearable(z.coerce.number().int().min(1).max(120)).optional(),
  audience: clearable(z.enum(['child', 'teen', 'adult', 'senior'])).optional(),
  occupation: text(LIMITS.short).optional(),
  location: text(LIMITS.short).optional(),
  timezone: clearable(
    z.string().refine(validTimezone, 'unknown timezone').transform((v) => canonicalTimezone(v) ?? v),
  ).optional(),
  preferred_language: clearable(
    z.string().refine((v) => v.length <= LIMITS.language && LANGUAGE.test(v), 'language must be a code like "en" or "pt-BR"'),
  ).optional(),
  about: text(LIMITS.about, false).optional(),
  custom: z
    .union([
      z.null(),
      z.record(
        z.string().regex(CUSTOM_KEY, 'custom keys: a-z 0-9 _ -, 1-32 chars'),
        z.union([text(LIMITS.customValue), z.null()]),
      ),
    ])
    .optional(),
  companion_gender: clearable(z.enum(['m', 'f', 'n'])).optional(),
}).strict();

// ---------- storage ----------

// DATE goes out as text: node-postgres turns a DATE into a JS Date at local midnight, and a
// server west of UTC then wishes everyone a happy birthday a day early.
const cols = (t = ''): string => `${t}preferred_name, ${t}gender,
  to_char(${t}birth_date, 'YYYY-MM-DD') AS birth_date, ${t}age_years, ${t}age_set_at, ${t}audience,
  ${t}occupation, ${t}location, ${t}timezone, ${t}preferred_language, ${t}about, ${t}custom,
  ${t}companion_gender, ${t}sources, ${t}updated_at`;
const COLUMNS = cols();

function normalise(r: Record<string, unknown>): UserProfile {
  const iso = (v: unknown): string | null =>
    v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null;
  return {
    preferred_name: (r.preferred_name as string | null) ?? null,
    gender: (r.gender as Gender | null) ?? null,
    birth_date: (r.birth_date as string | null) ?? null,
    age_years: r.age_years == null ? null : Number(r.age_years),
    age_set_at: iso(r.age_set_at),
    audience: (r.audience as Audience | null) ?? null,
    occupation: (r.occupation as string | null) ?? null,
    location: (r.location as string | null) ?? null,
    timezone: (r.timezone as string | null) ?? null,
    preferred_language: (r.preferred_language as string | null) ?? null,
    about: (r.about as string | null) ?? null,
    custom: (r.custom as Record<string, string> | null) ?? {},
    companion_gender: (r.companion_gender as Gender | null) ?? null,
    sources: (r.sources as UserProfile['sources'] | null) ?? {},
    updated_at: iso(r.updated_at),
  };
}

export function emptyProfile(): UserProfile {
  return {
    preferred_name: null, gender: null, birth_date: null, age_years: null, age_set_at: null,
    audience: null, occupation: null, location: null, timezone: null, preferred_language: null,
    about: null, custom: {}, companion_gender: null, sources: {}, updated_at: null,
  };
}

/** null when the user has never had a profile row */
export async function getProfile(userId: number): Promise<UserProfile | null> {
  const r = await one(`SELECT ${COLUMNS} FROM user_profiles WHERE user_id = $1`, [userId]);
  return r ? normalise(r) : null;
}

export class ProfileTooLarge extends Error {}

/**
 * Apply a patch as `source`, honouring who may overwrite whom (see the top of the file).
 *
 * Returns the stored profile. Fields the source is not allowed to touch are skipped, not
 * refused: the extractor learning a name the user already typed differently is not an error,
 * it is simply not the extractor's call.
 */
export async function updateProfile(
  userId: number,
  patch: ProfilePatch,
  source: ProfileSource,
): Promise<UserProfile> {
  const current = (await getProfile(userId)) ?? emptyProfile();
  const next: UserProfile = { ...current, custom: { ...current.custom }, sources: { ...current.sources } };
  let changed = false;

  for (const field of PROFILE_FIELDS) {
    if (!(field in patch)) continue;
    const value = patch[field];
    const owner = current.sources[field];
    const has = field === 'custom' ? Object.keys(current.custom).length > 0 : current[field] != null;

    if (source === 'extract' && (value == null || owner === 'user' || owner === 'tool')) continue;
    // a repeat is not news: it must not restart the age clock or take the field over
    if (source === 'extract' && field !== 'custom' && value === current[field]) continue;
    if (source === 'client' && (value == null || has)) continue;

    if (field === 'custom') {
      const c = value as ProfilePatch['custom'];
      if (c === null) next.custom = {};
      else if (c) {
        for (const [k, v] of Object.entries(c)) {
          if (!CUSTOM_KEY.test(k)) continue;
          if (v == null || v === '') delete next.custom[k];
          else next.custom[k] = oneLine(String(v)).slice(0, LIMITS.customValue);
        }
      }
      if (Object.keys(next.custom).length > LIMITS.customKeys) {
        throw new ProfileTooLarge(`at most ${LIMITS.customKeys} custom fields`);
      }
    } else if (field === 'age_years') {
      // The app re-sends the age it has on every profile push. The same number again is not
      // a new statement, and restarting the clock would freeze a 12-year-old at 12 forever.
      const age = (value as number | null) ?? null;
      if (age !== current.age_years) {
        next.age_years = age;
        next.age_set_at = age == null ? null : new Date().toISOString();
      }
    } else {
      (next as unknown as Record<string, unknown>)[field] = value ?? null;
    }
    // A cleared field belongs to nobody: the extractor may fill it again, but only from
    // something said after this — it never re-reads what it has already read.
    const cleared = field === 'custom' ? Object.keys(next.custom).length === 0 : next[field] == null;
    if (cleared) delete next.sources[field];
    else next.sources[field] = source;
    changed = true;
  }

  if (!changed) return current;

  const row = await one(
    `INSERT INTO user_profiles AS p
       (user_id, preferred_name, gender, birth_date, age_years, age_set_at, audience, occupation,
        location, timezone, preferred_language, about, custom, sources, companion_gender, updated_at)
     VALUES ($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15, now())
     ON CONFLICT (user_id) DO UPDATE SET
       preferred_name = EXCLUDED.preferred_name, gender = EXCLUDED.gender,
       birth_date = EXCLUDED.birth_date, age_years = EXCLUDED.age_years,
       age_set_at = EXCLUDED.age_set_at, audience = EXCLUDED.audience,
       occupation = EXCLUDED.occupation, location = EXCLUDED.location,
       timezone = EXCLUDED.timezone, preferred_language = EXCLUDED.preferred_language,
       about = EXCLUDED.about, custom = EXCLUDED.custom, sources = EXCLUDED.sources,
       companion_gender = EXCLUDED.companion_gender, updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      userId, next.preferred_name, next.gender, next.birth_date, next.age_years, next.age_set_at,
      next.audience, next.occupation, next.location, next.timezone, next.preferred_language,
      next.about, JSON.stringify(next.custom), JSON.stringify(next.sources), next.companion_gender,
    ],
  );
  return normalise(row!);
}

/**
 * Everything a chat turn needs to know about the user before recall, in one round trip:
 * memory mode and the profile row if there is one.
 */
export async function profileForTurn(userId: number): Promise<{
  memoryMode: string;
  profile: UserProfile | null;
}> {
  const r = await one(
    `SELECT u.memory_mode,
            p.user_id IS NOT NULL AS has_profile,
            ${cols('p.')}
       FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
      WHERE u.id = $1`,
    [userId],
  );
  if (!r) throw new Error('user not found');
  return {
    memoryMode: String(r.memory_mode),
    profile: r.has_profile ? normalise(r) : null,
  };
}

/** Wiped together with the rest of memory by DELETE /api/memory/all. */
export async function deleteProfile(userId: number): Promise<void> {
  await q('DELETE FROM user_profiles WHERE user_id = $1', [userId]);
}

// ---------- what the chat endpoint does with it ----------

/** The per-request profile the app has always sent; see routes/chat.ts. */
export interface ClientProfile {
  name?: string | null;
  gender?: Gender | null;
  age?: number | null;
  about?: string | null;
}

/**
 * A user whose profile still lives only on the device gets it copied here on their first
 * chat turn, silently. One INSERT that does nothing if a row already exists — a race with a
 * PATCH in another tab loses to the PATCH, which is the right loser.
 */
export async function adoptClientProfile(userId: number, c: ClientProfile | undefined): Promise<UserProfile | null> {
  if (!c) return null;
  const name = c.name ? oneLine(c.name).slice(0, LIMITS.name) || null : null;
  const about = c.about?.trim() ? c.about.trim().slice(0, LIMITS.about) : null;
  const gender = c.gender ?? null;
  const age = c.age != null && Number.isInteger(c.age) && c.age >= 1 && c.age <= 120 ? c.age : null;
  if (!name && !gender && age == null && !about) return null;

  const sources: Record<string, ProfileSource> = {};
  if (name) sources.preferred_name = 'client';
  if (gender) sources.gender = 'client';
  if (age != null) sources.age_years = 'client';
  if (about) sources.about = 'client';

  const row = await one(
    `INSERT INTO user_profiles (user_id, preferred_name, gender, age_years, age_set_at, about, sources)
     VALUES ($1,$2,$3,$4, CASE WHEN $4::smallint IS NULL THEN NULL ELSE now() END, $5, $6::jsonb)
     ON CONFLICT (user_id) DO NOTHING
     RETURNING ${COLUMNS}`,
    [userId, name, gender, age, about, JSON.stringify(sources)],
  );
  return row ? normalise(row) : null;
}

/**
 * What the prompt gets: the server's field wherever it has one, the client's otherwise.
 *
 * `hideExtracted` is for memory_mode 'off': the person asked not to be remembered, so what
 * the extractor once learned stays out of the prompt, while what they typed themselves is
 * still theirs to use.
 */
export function promptProfile(
  server: UserProfile | null,
  client: ClientProfile | undefined,
  now: Date = new Date(),
  opts: { hideExtracted?: boolean } = {},
): PromptProfile {
  const s = server ?? emptyProfile();
  const pick = <K extends keyof UserProfile>(k: K): UserProfile[K] | null =>
    opts.hideExtracted && s.sources[k as ProfileField] === 'extract' ? null : s[k];

  const serverAgeSource = s.birth_date ? s.sources.birth_date : s.sources.age_years;
  const serverAge = opts.hideExtracted && serverAgeSource === 'extract' ? null : effectiveAge(s, now);
  const age = serverAge ?? (client?.age ?? null);
  const audience = pick('audience') ?? ageToAudience(age);

  return {
    name: pick('preferred_name') ?? client?.name ?? null,
    gender: pick('gender') ?? client?.gender ?? null,
    age,
    about: pick('about') ?? client?.about ?? null,
    occupation: pick('occupation'),
    location: pick('location'),
    timezone: pick('timezone'),
    language: pick('preferred_language'),
    custom: opts.hideExtracted && s.sources.custom === 'extract' ? {} : s.custom,
    audience,
    companion: pick('companion_gender'),
  };
}

/** GET/PATCH /api/profile response; `sources` stays internal. */
export function publicProfile(p: UserProfile | null, now: Date = new Date()) {
  const s = p ?? emptyProfile();
  const { sources: _sources, age_set_at: _set, ...fields } = s;
  const derived = ageToAudience(effectiveAge(s, now));
  return {
    profile: fields,
    effective_age: effectiveAge(s, now),
    audience: s.audience ?? derived,
    audience_source: s.audience ? 'explicit' : derived ? 'age' : null,
  };
}
