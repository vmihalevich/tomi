import { replyText } from './reply.js';

/**
 * How this person writes, read from their own recent messages, plus a brake on questions.
 *
 * Local and free: the extractor learns durable habits (facts of kind `style`), this covers the
 * conversation in hand. Coarse buckets over a window, not a copy of the last message: mimicry
 * turn by turn reads as mockery and jumps around.
 */

export interface MannerTurn { role: string; content: string }

/** the person's last messages looked at; fewer than MIN say nothing about a habit */
const WINDOW = 12;
const MIN = 4;

/** a bare closing bracket at the end is the Russian smiley */
const SMILEY = /\p{Extended_Pictographic}|[:;]-?[)(D]|\){2,}|^[^(]*\)$/u;
const INFORMAL = /(?<!\p{L})(?:ты|тебя|тебе|тобой|тво[йяеёию]\p{L}{0,2}|ти|тобі|твій)(?!\p{L})/iu;
const FORMAL = /(?<!\p{L})(?:вы|вас|вам|вами|ваш\p{L}{0,3})(?!\p{L})/iu;
const SWEARS =
  /(?<!\p{L})(?:бля\p{L}*|на?ху[йяеё]\p{L}*|ху[йяеё]\p{L}*|п[иі]зд\p{L}*|[её]б\p{L}+|за[её]б\p{L}*|fuck\w*|shit\w*|bullshit|wtf)(?!\p{L})/iu;

const share = (xs: string[], test: (s: string) => boolean): number => xs.filter(test).length / xs.length;
const words = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

/** One line on their habits, or null until there is enough to go on. `child` drops swearing. */
export function mannerLine(messages: MannerTurn[], opts: { child?: boolean } = {}): string | null {
  const said = messages.filter((m) => m.role === 'user' && m.content.trim()).slice(-WINDOW).map((m) => m.content);
  if (said.length < MIN) return null;
  const bits: string[] = [];

  const median = said.map(words).sort((a, b) => a - b)[Math.floor(said.length / 2)];
  if (median <= 4) bits.push('a few words at a time');
  else if (median >= 30) bits.push('long messages');

  const letters = said.filter((s) => /\p{Ll}|\p{Lu}/u.test(s));
  if (letters.length >= MIN && share(letters, (s) => !/\p{Lu}/u.test(s)) >= 0.8) bits.push('no capitals');

  const formal = said.filter((s) => FORMAL.test(s)).length;
  const informal = said.filter((s) => INFORMAL.test(s)).length;
  // a plural "вы" turns up in any chat, so formal needs two and no informal at all
  if (informal > 0 && informal >= formal) bits.push('informal address');
  else if (formal >= 2 && informal === 0) bits.push('formal address');

  if (share(said, (s) => SMILEY.test(s)) >= 0.3) bits.push('smileys (you still use none, your face does that)');
  if (!opts.child && said.filter((s) => SWEARS.test(s)).length >= 2) bits.push('swears freely, so a mild swear from you is fine');

  return bits.length ? `How they write: ${bits.join(', ')}. Fit in without copying.` : null;
}

/**
 * Asking back is what a model does by default, and the rule against it fades over a long
 * history full of its own questions; a note on the turn itself does not.
 */
export function questionLine(messages: MannerTurn[]): string | null {
  const said = messages.filter((m) => m.role === 'assistant').slice(-2).map((m) => replyText(m.content));
  const last = said[said.length - 1];
  if (!last || !/[?？؟]/.test(last)) return null;
  return 'Your last reply asked a question: no question this time.';
}

const opening = (s: string): string => /^[^\p{L}\p{N}]*([\p{L}\p{N}'’-]+)/u.exec(s)?.[1].toLowerCase() ?? '';

/** Two of the last three replies opened on the same word: the tic people notice first. */
export function openerLine(messages: MannerTurn[]): string | null {
  const first = messages.filter((m) => m.role === 'assistant').slice(-3).map((m) => opening(replyText(m.content))).filter(Boolean);
  const twice = first.find((w, i) => first.indexOf(w) !== i);
  return twice ? `You keep opening with "${twice.slice(0, 24)}": start another way.` : null;
}
