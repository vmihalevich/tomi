/**
 * Tomi's persona per user: the gender rule, the register card, the explicit wish stored on
 * the profile and how all of it reaches the prompt — part of `npm run smoke`.
 */
import { one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import { setProviderOverride, type CallArgs } from '../ai/providers.js';
import { buildSystemPrompt } from '../ai/prompt.js';
import { CARE_RULES, AUDIENCE_RULES } from '../ai/prompt-user.js';
import {
  companionGender, registerBand, personaBlock, REGISTER_CARDS, SAME_GENDER_FROM_AGE, type PersonaInput,
} from '../ai/persona.js';
import { getProfile, updateProfile, promptProfile } from '../memory/profile.js';
import { sanitizeProfile, knownProfileLine } from '../memory/extract.js';
import { ALL_TOOLS, runTool } from '../ai/tools/registry.js';
import type { ToolContext } from '../ai/tools/types.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const IP = '45.45.45.45';

export async function personaSuite(check: Check, rawCall: Call): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });
  const g = (p: PersonaInput): string | null => companionGender(p);

  // ---- the gender rule ----
  check('under 45 Tomi takes the opposite gender', g({ gender: 'm', age: 30 }) === 'f' && g({ gender: 'f', age: 30 }) === 'm');
  check('from 45 Tomi takes the same gender, 44 is still opposite',
    SAME_GENDER_FROM_AGE === 45 && g({ gender: 'm', age: 45 }) === 'm' && g({ gender: 'f', age: 70 }) === 'f' &&
      g({ gender: 'm', age: 44 }) === 'f');
  check('a known gender with no age is treated as under 45', g({ gender: 'm' }) === 'f' && g({ gender: 'f' }) === 'm');
  check('the onboarding bracket stands in for a missing age: 35-44 opposite, 45-64 same',
    g({ gender: 'm', custom: { age_range: '35-44' } }) === 'f' && g({ gender: 'm', custom: { age_range: '45-64' } }) === 'm' &&
      g({ gender: 'f', custom: { age_range: '18-34' } }) === 'm' &&
      g({ gender: 'f', age: 30, custom: { age_range: '65+' } }) === 'm');
  check('a stored legacy 35-64 bracket still reads as 45+',
    g({ gender: 'm', custom: { age_range: '35-64' } }) === 'm' && registerBand({ custom: { age_range: '35-64' } }) === 'middle');
  check('both new middle brackets get the middle register card',
    registerBand({ custom: { age_range: '35-44' } }) === 'middle' && registerBand({ custom: { age_range: '45-64' } }) === 'middle');
  check('unknown gender sets nothing; a neutral user gets a neutral Tomi',
    g({}) === null && g({ age: 30 }) === null && g({ gender: 'n', age: 60 }) === 'n' && companionGender(undefined) === null);
  check('an explicit wish beats the rule in every branch',
    g({ gender: 'm', age: 30, companion: 'm' }) === 'm' && g({ gender: 'f', age: 60, companion: 'm' }) === 'm' &&
      g({ companion: 'f' }) === 'f' && g({ gender: 'm', companion: 'n' }) === 'n');

  // ---- the register card ----
  check('register bands follow age: 13 teen, 17 teen, 18 young, 34 young, 35 middle, 54 middle, 55 older',
    registerBand({ age: 13 }) === 'teen' && registerBand({ age: 17 }) === 'teen' && registerBand({ age: 18 }) === 'young' &&
      registerBand({ age: 34 }) === 'young' && registerBand({ age: 35 }) === 'middle' &&
      registerBand({ age: 54 }) === 'middle' && registerBand({ age: 55 }) === 'older' && registerBand({ age: 90 }) === 'older');
  check('a child gets no card, by age or by audience',
    registerBand({ age: 9 }) === null && registerBand({ age: 30, audience: 'child' }) === null);
  check('without an age the audience or bracket decides; nothing known, no card',
    registerBand({ audience: 'teen' }) === 'teen' && registerBand({ audience: 'senior' }) === 'older' &&
      registerBand({ audience: 'adult' }) === null && registerBand({}) === null &&
      registerBand({ audience: 'adult', custom: { age_range: '18-34' } }) === 'young');
  check('every card stays within 350 characters',
    Object.values(REGISTER_CARDS).every((c) => c.length <= 350),
    Object.entries(REGISTER_CARDS).map(([k, c]) => `${k}=${c.length}`).join(' '));

  const block = personaBlock({ gender: 'm', age: 30, audience: 'adult' }) ?? '';
  check('the persona block is one gender line and exactly one card',
    block.startsWith('YOU ARE female') && block.includes(REGISTER_CARDS.young) &&
      Object.values(REGISTER_CARDS).filter((c) => block.includes(c)).length === 1, block);
  check('nothing known, no persona block', personaBlock({}) === null && personaBlock(undefined) === null);

  // ---- where it sits in the prompt ----
  const base = buildSystemPrompt({ lang: 'ru', persona: 'default' });
  const sys = buildSystemPrompt({ lang: 'ru', persona: 'default', profile: { gender: 'f', age: 50, audience: 'adult' } });
  const rulesEnd = base.indexOf(CARE_RULES);
  check('the persona lines come after the shared rules and the audience, before the profile',
    sys.slice(0, rulesEnd) === base.slice(0, rulesEnd) && sys.indexOf('YOU ARE female') > sys.indexOf(AUDIENCE_RULES.adult) &&
      sys.includes(REGISTER_CARDS.middle) && sys.indexOf(REGISTER_CARDS.middle) < sys.indexOf('<user_profile>'));
  check('the shared core forbids sweetness unasked and emoji', CARE_RULES.includes('No sweet talk') &&
    base.includes('Never use emoji') && !base.includes('cute AI companion'));
  check('a user with nothing known gets no gender line and no card',
    !base.includes('YOU ARE') && !base.includes('YOU HAVE') && !base.includes('REGISTER ('));

  // ---- the wish is stored on the profile ----
  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ('persona@test.io','x','summary') RETURNING id`,
  ))!;
  const tok = signToken({ id: u.id, email: 'persona@test.io', role: 'user', token_version: 0 });
  await updateProfile(u.id, { gender: 'm', age_years: 30 }, 'user');
  check('by default a 30-year-old man gets a female Tomi',
    companionGender(promptProfile(await getProfile(u.id), undefined)) === 'f');

  const tool = ALL_TOOLS.find((t) => t.name === 'update_user_profile')!;
  const ctx: ToolContext = {
    userId: u.id, lang: 'en', timezone: null, audience: 'adult', memoryMode: 'summary', sessionId: null, location: null,
  };
  const run = await runTool([tool], { id: 'c1', name: 'update_user_profile', args: { companion_gender: 'm' } }, ctx);
  const stored = await getProfile(u.id);
  check('the profile tool stores the wish as source "tool"',
    run.ok && stored?.companion_gender === 'm' && stored?.sources.companion_gender === 'tool', run.content);
  check('and the prompt follows it', companionGender(promptProfile(stored, undefined)) === 'm');

  await updateProfile(u.id, { companion_gender: 'f' }, 'extract');
  check('the extractor cannot overturn a wish the user gave through the tool',
    (await getProfile(u.id))?.companion_gender === 'm');

  const patched = await call('/api/profile', { method: 'PATCH', token: tok, body: { companion_gender: 'n' } });
  check('PATCH /api/profile sets it and returns it', patched.status === 200 && patched.body.profile?.companion_gender === 'n',
    JSON.stringify(patched.body));
  const bad = await call('/api/profile', { method: 'PATCH', token: tok, body: { companion_gender: 'x' } });
  check('an unknown value is refused', bad.status === 400, String(bad.status));
  const cleared = await call('/api/profile', { method: 'PATCH', token: tok, body: { companion_gender: null } });
  check('null clears it, and the rule takes over again',
    cleared.status === 200 && cleared.body.profile?.companion_gender === null &&
      companionGender(promptProfile(await getProfile(u.id), undefined)) === 'f');

  // ---- the extractor ----
  const ex = sanitizeProfile({ gender: 'f', companion_gender: 'm' });
  check('the extractor may fill both genders', ex.gender === 'f' && ex.companion_gender === 'm', JSON.stringify(ex));
  const junk = sanitizeProfile({ gender: 'n', companion_gender: 'robot' });
  check('a neutral user gender is never guessed from text, and junk is dropped',
    junk.gender === undefined && junk.companion_gender === undefined, JSON.stringify(junk));
  check('the known-profile line shows both, so a repeat is not news',
    knownProfileLine({ ...(await getProfile(u.id))!, companion_gender: 'm' }).includes('companion_gender=m') &&
      knownProfileLine(await getProfile(u.id)).includes('gender=m'));

  // ---- over HTTP: what the provider is given ----
  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });
  const seen: CallArgs[] = [];
  setProviderOverride(async (a) => {
    seen.push(a);
    return {
      raw: JSON.stringify({ text: 'ok', emotions: [{ name: 'HAPPY', sec: 3 }] }),
      toolCalls: [], inTokens: 100, outTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false,
    };
  });
  try {
    const r1 = await call('/api/chat', { method: 'POST', token: tok, body: { lang: 'ru', messages: [{ role: 'user', content: 'hi' }] } });
    await call('/api/profile', { method: 'PATCH', token: tok, body: { companion_gender: 'm' } });
    const r2 = await call('/api/chat', { method: 'POST', token: tok, body: { lang: 'ru', messages: [{ role: 'user', content: 'hi' }] } });
    const chats = seen.filter((a) => a.system.startsWith('You are Tomi'));
    check('over HTTP the server profile picks the gender line and the card',
      r1.status === 200 && chats[0]?.system.includes('YOU ARE female') === true &&
        chats[0]?.system.includes(REGISTER_CARDS.young) === true, chats[0]?.system.slice(-900));
    check('and a stored wish changes it on the next turn',
      r2.status === 200 && chats[1]?.system.includes('YOU ARE male') === true && !chats[1]?.system.includes('YOU ARE female'));
  } finally {
    setProviderOverride(null);
  }
}
