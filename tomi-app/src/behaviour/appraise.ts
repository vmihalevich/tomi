/**
 * The emotional tone of what the person wrote, read from words alone: kind, rude, sad or glad.
 *
 * Russian and English hints, like `waiting-model.ts`. It only biases a face — the instant beat
 * and the local affect model — and a miss falls back to no tone, never to a wrong one. The
 * model reads the meaning; this exists so the face can move before the model has answered.
 */

export type Tone = 'praise' | 'rude' | 'sad' | 'glad';

// `\b` is ASCII-only even under /u, so Cyrillic needs explicit letter boundaries
const S = '(?<![\\p{L}\\p{N}])';
const rx = (src: string): RegExp => new RegExp(src, 'iu');

const E = '(?![\\p{L}\\p{N}])';
/** whole insults with a short inflection, so "дураковаляние" is not one */
const RUDE = rx(
  `${S}(?:дура|дурак\\p{L}{0,2}|дурачок|дурень|тупица|туп(?:ой|ая|ое)|идиот\\p{L}{0,2}|придур\\p{L}{0,4}|заткнись|отвали|` +
    `отстань|бесишь|ненавижу\\s+тебя|урод\\p{L}{0,2}|stupid|idiots?|dumb|shut\\s+up|hate\\s+you|useless|you\\s+suck|morons?)${E}`,
);
const SAD = rx(
  `${S}(?:грустн|печальн|плохо|устал|одинок|болит|плач|плак|тоскл|скучаю|обидн|страшн|` +
    `sad|tired|lonely|hurts?|crying|upset|scared|depress|miss\\s+(?:you|her|him|them))`,
);
const PRAISE = rx(
  `${S}(?:спасибо|благодарю|молодец|умни(?:ца|чка)|ты\\s+(?:лучш|супер|классн|крут|милый|милая|прелесть)|` +
    `люблю\\s+тебя|обожаю\\s+тебя|thanks?|thank\\s+you|good\\s+(?:job|bot|boy|girl)|well\\s+done|` +
    `you(?:'re|\\s+are)\\s+(?:the\\s+best|great|awesome|amazing|so\\s+(?:smart|sweet|cute))|love\\s+you)`,
);
const GLAD = rx(
  `${S}(?:ура|получилось|сдал|выиграл|победил|рад(?:а)?\\s|счастлив|отлично|здорово|наконец-то|` +
    `yay|hooray|i\\s+did\\s+it|passed|got\\s+the\\s+job|so\\s+happy|finally|awesome\\s+news)`,
);

/** Rude first: "спасибо, дурак" is not a thank-you. Sad before praise: "спасибо, мне плохо" is about the bad day. */
export function toneOf(text: string): Tone | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (RUDE.test(t)) return 'rude';
  if (SAD.test(t)) return 'sad';
  if (PRAISE.test(t)) return 'praise';
  if (GLAD.test(t)) return 'glad';
  return null;
}
