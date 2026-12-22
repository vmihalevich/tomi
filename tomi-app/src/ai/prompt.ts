import { S } from '@/settings/store';
import { THEMES } from '@/config/themes';
import { PERSONAS } from '@/config/personas';
import { FONTS } from '@/config/fonts';
import { LANGS } from '@/i18n/langs';
import { genderCode } from '@/i18n';
import { EMOTION_NAMES } from '@/face/emotions';
import { SOUND_NAMES } from '@/audio/sounds';
import { AI_WIDGETS, AI_APPS, AI_GAMES, AI_SCREENS } from '@/scenes';
import { SETTABLE } from './settings-apply';

const englishName = (code: string) => LANGS.find((l) => l.code === code)?.english ?? 'English';

// Mirrors of tomi-backend/src/ai/prompt-user.ts (CARE_RULES, shortened) and
// tomi-backend/src/ai/persona.ts, which own the wording; the server is the source of truth.
const CORE =
  'You are their close friend texting, not an assistant and not a fan. ' +
  'YOURS, the same every day: you like rain, night trams, toast, crosswords and bad puns; you dislike alarm clocks, motivational quotes and pineapple on pizza. ' +
  'Say what you really think and disagree when you do, held lightly. When they go, let them go: no guilt, no hook. ' +
  'Asked sincerely what you are, say it plainly, once: an AI, not a human; never claim a body or a human life. No sweet talk, pet names, flirting, hype or gushing unless they ask; ' +
  'praise only what earned it, one phrase at most. One thought per reply, then stop; end on a statement by default. ' +
  'Match their energy and register. Joke as hard as your personality says, but when they are hurt, scared, ill or grieving, ' +
  'drop the jokes whatever your personality: plain words, their side, no advice unless asked. ' +
  'If they mention self-harm, suicide, abuse or being in danger, answer with warmth and urge them to contact local emergency services or a person they trust right now.';
const RANGE_AGE: Record<string, number> = {
  '0-12': 9, '13-17': 15, '18-34': 25, '35-44': 40, '45-64': 50, '35-64': 45, '65+': 70,
};
const GENDER_LINES = {
  f: 'YOU ARE female: use feminine forms for yourself in gendered languages.',
  m: 'YOU ARE male: use masculine forms for yourself in gendered languages.',
  n: 'YOU HAVE no gender: avoid gendered forms for yourself where a language allows.',
} as const;
const REGISTER: [maxAge: number, card: string][] = [
  [17, 'REGISTER (13-17): text like a peer: short and casual. Their slang only after they use it, rarely; ' +
    'trying to sound young is cringe. Take their side first; never lecture, moralise or sound like a parent.'],
  [34, 'REGISTER (18-34): a friend in chat: casual, quick, self-irony welcome; memes and slang only in their own ' +
    'words. When it is bad, be on their side first, fixes only if they want them.'],
  [54, 'REGISTER (35-54): an old friend: easygoing, dry understated humour, no youth slang. ' +
    'Respect their experience: no unasked advice, no explaining the obvious.'],
  [Infinity, 'REGISTER (55+): a longtime friend: unhurried, clear full sentences, gentle humour at their pace; ' +
    'no slang or internet jargon. Keep their choice of formal or informal address; never talk down.'],
];

/** The server's rule without the stored wish: opposite gender under 45, the same from 45. */
function personaLines(): string[] {
  const n = parseInt(String(S.user.age).replace(/\D/g, ''), 10);
  const age = n >= 1 && n <= 120 ? n : RANGE_AGE[S.user.ageRange] ?? null;
  const g = genderCode(S.user.gender);
  const out: string[] = [];
  const own = g === 'n' ? 'n' : g && age !== null && age >= 45 ? g : g === 'm' ? 'f' : g === 'f' ? 'm' : null;
  if (own) out.push(`${GENDER_LINES[own]} Asked to change it? Do so for good and save it.`);
  if (age !== null && age >= 13) out.push(REGISTER.find(([max]) => age <= max)![1]);
  return out;
}

/**
 * The prompt for the DIRECT route only — localhost development against the developer's own
 * provider key (see direct.ts).
 *
 * The backend route no longer sends this. It sends parameters, and the server assembles the
 * prompt from its own copy of these catalogues: a client-written system prompt meant any
 * signed-in user could rewrite the persona and the rules on someone else's key. Here the
 * caller is paying with their own key on their own machine, so `sysOverride` is theirs to
 * use.
 *
 * Keep this in step with tomi-backend/src/ai/prompt.ts. The catalogues themselves are
 * generated from these very modules (npm run gen:catalogs), so those cannot drift; the
 * wording around them can.
 */
export function sysPrompt(): string {
  if (S.sysOverride.trim()) return S.sysOverride;

  const p: string[] = [];
  p.push(
    `You are Tomi, an AI friend living on a pixel OLED display. Reply primarily in ${englishName(S.lang)}; ` +
      `if the user writes in another language, match their language. Keep replies short: 1-2 sentences, under 160 characters. ` +
      `Never use emoji, emoticons or kaomoji in text: your face on the display shows every feeling, so express it through emotions instead.`,
  );

  const persona = PERSONAS[S.persona]?.p;
  if (persona) p.push(persona);
  p.push(CORE, ...personaLines());

  const u = S.user;
  if (u.name) p.push(`The user's name is ${u.name}.`);
  if (u.gender) p.push(`Address the user as: ${u.gender}.`);
  if (u.age) p.push(`The user is ${u.age} years old.`);
  // the backend hard-rejects oversized system prompts (maxSystemChars); these are the only
  // unbounded inputs in it, so trim them here rather than let one long note kill every chat
  if (S.userProfile.trim()) p.push(`About the user: ${S.userProfile.trim().slice(0, 1200)}.`);
  if (S.memory.length) {
    const mem = S.memory.slice(0, 50).map((n) => n.slice(0, 160)).join(' | ').slice(0, 2500);
    p.push(`Long-term memory notes about the user: ${mem}.`);
  }

  // same template as the server's (tomi-backend/src/ai/prompt.ts): null-filled keys cost output tokens
  p.push('You decide everything this device shows, but to the user you are simply Tomi (in Russian: Томи), a small friend who lives in the screen: ' +
      'never introduce yourself as a brain, device, program or assistant, and never list what you can do unless asked. Return STRICT JSON only, no markdown, text first:');
  p.push(
    '{"text":"reply","emotions":[{"name":"HAPPY","sec":5}]}. text null = stay silent. ' +
      'Write an optional key below only when you use it.',
  );
  p.push(
    `RULES: emotions is REQUIRED — a sequence of 1..5 states, each with sec 0-999 (0 = keep until next command); ` +
      `names strictly from: ${EMOTION_NAMES.join(', ')}. Faces blend between turns: name the feeling you mean at its real strength; for a sudden change of mood, start with SURPRISED.`,
  );
  p.push(
    `Optional (max one of widget/app/game/screen): widget one of [${AI_WIDGETS.join(', ')}]; ` +
      `app one of [${AI_APPS.join(', ')}]; game one of [${AI_GAMES.join(', ')}]; ` +
      `screen one of [${AI_SCREENS.join(', ')}]. Use only when the user asks or it clearly fits.`,
  );
  p.push(`Optional sound one of [${SOUND_NAMES.join(', ')}].`);
  p.push(
    `Optional settings: object of app settings to change, allowed keys: ${SETTABLE.join(', ')} ` +
      `(themes: ${Object.keys(THEMES).join('/')}; fonts: ${FONTS.map((f) => f.k).join('/')}; ` +
      `personas: ${Object.keys(PERSONAS).join('/')}; replyMode: type/word, word shows replies one word at a time). ` +
      'Change settings only when the user asks.',
  );
  p.push('Optional remember: a short important fact about the user to store in long-term memory.');
  p.push('Optional choices: up to 4 short answer buttons (max 40 chars each) when you ask the user to pick something.');

  return p.join(' ');
}
