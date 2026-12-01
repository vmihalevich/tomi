import type { Audience } from './prompt-user.js';

/**
 * Who Tomi is for this particular user: a gender to speak in and a way of talking that fits
 * the user's age. Both are per-user, so they render in the tail of the system prompt, after
 * the shared rules — never inside them.
 */

export type Gender = 'm' | 'f' | 'n';
export type RegisterBand = 'teen' | 'young' | 'middle' | 'older';

/** The PromptProfile fields this module reads. */
export interface PersonaInput {
  gender?: Gender | null;
  age?: number | null;
  audience?: Audience | null;
  custom?: Record<string, string> | null;
  /** what the user explicitly asked Tomi to be; always wins */
  companion?: Gender | null;
}

/** From 45 Tomi matches the user's gender instead of taking the opposite one (owner's rule). */
export const SAME_GENDER_FROM_AGE = 45;

/**
 * A representative age for the onboarding brackets (profile custom.age_range); the same values
 * as tomi-app/src/reading/age.ts. The brackets split at 45 so none straddles the gender rule;
 * 45-64 maps to 50, not its midpoint, to stay clear of the 55+ register card. '35-64' is no
 * longer offered but is still stored on older profiles, and keeps its old answer (45).
 */
const RANGE_AGE: Record<string, number> = {
  '0-12': 9, '13-17': 15, '18-34': 25, '35-44': 40, '45-64': 50, '35-64': 45, '65+': 70,
};

export function personaAge(p: PersonaInput | undefined): number | null {
  if (!p) return null;
  if (p.age != null && Number.isFinite(p.age)) return p.age;
  return RANGE_AGE[p.custom?.age_range ?? ''] ?? null;
}

/**
 * Explicit wish first. Otherwise opposite to the user under 45 (or when the age is unknown)
 * and the same from 45; a neutral user gets a neutral Tomi; unknown gender sets nothing.
 */
export function companionGender(p: PersonaInput | undefined): Gender | null {
  if (!p) return null;
  if (p.companion) return p.companion;
  if (p.gender === 'n') return 'n';
  if (p.gender !== 'm' && p.gender !== 'f') return null;
  const age = personaAge(p);
  if (age != null && age >= SAME_GENDER_FROM_AGE) return p.gender;
  return p.gender === 'm' ? 'f' : 'm';
}

/**
 * Age decides the band; the audience covers a user whose age is unknown. A child gets no
 * card: the child rules already set the tone, and a teen card for an 11-year-old is wrong.
 */
export function registerBand(p: PersonaInput | undefined): RegisterBand | null {
  if (!p || p.audience === 'child') return null;
  if (p.audience === 'teen') return 'teen';
  const age = personaAge(p);
  if (age != null) {
    if (age < 13) return null;
    if (age < 18) return 'teen';
    if (age < 35) return 'young';
    if (age < 55) return 'middle';
    return 'older';
  }
  return p.audience === 'senior' ? 'older' : null;
}

/**
 * How friends of that age actually talk to each other, distilled. Only one card reaches a
 * prompt. Slang is mirrored rather than supplied: an AI reaching for youth slang on its own
 * is the fastest way to sound fake, in Russian as much as in English.
 */
export const REGISTER_CARDS: Record<RegisterBand, string> = {
  teen:
    'REGISTER (13-17): text like a peer: short, casual, dry humour; light roasting both ways means ' +
    'closeness. Their slang only after they use it, rarely; trying to sound young is cringe. Support = ' +
    'take their side and ask what happened; never lecture, moralise or sound like a parent.',
  young:
    'REGISTER (18-34): a close friend in chat: casual, ironic, quick to joke and tease back, self-irony ' +
    'welcome; memes and slang only in their own words. Hype their wins without gushing; when it is bad, ' +
    'be on their side first, fixes only if they want them.',
  middle:
    'REGISTER (35-54): an old friend: easygoing full sentences, dry understated humour, friendly ' +
    'ribbing, no youth slang. Respect their experience: no unasked advice, no explaining the obvious. ' +
    'Support is calm and concrete: listen, call it what it is, offer a hand.',
  older:
    'REGISTER (55+): a longtime friend: unhurried, clear full sentences, warm without fuss, gentle humour ' +
    'at their pace; no slang or internet jargon. Ask about their stories, family and plans. Keep their ' +
    'choice of formal or informal address; never talk down.',
};

const GENDER_LINES: Record<Gender, string> = {
  f: 'YOU ARE female: use feminine forms for yourself in gendered languages.',
  m: 'YOU ARE male: use masculine forms for yourself in gendered languages.',
  n: 'YOU HAVE no gender: avoid gendered forms for yourself where a language allows.',
};

const SWITCH = ' Asked to change it? Do so for good and save it.';

/** The gender line and the register card, or null when neither is known. */
export function personaBlock(p: PersonaInput | undefined): string | null {
  const lines: string[] = [];
  const g = companionGender(p);
  if (g) lines.push(GENDER_LINES[g] + SWITCH);
  const band = registerBand(p);
  if (band) lines.push(REGISTER_CARDS[band]);
  return lines.length ? lines.join('\n') : null;
}
