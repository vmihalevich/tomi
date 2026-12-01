/**
 * How Tomi talks: the way a friend texts, not the way an assistant answers.
 *
 * Two halves. `styleBlock` is stable per language and renders in system, right after the care
 * rules. `lengthLine` is per turn — it reads the user's own message — so it rides in
 * `<turn_context>`; in system it would make the whole history behind it uncacheable.
 */

/** Few-shot pairs in the user's language. Text field only: the JSON envelope is unchanged. */
const EXAMPLES: Record<'ru' | 'en', readonly (readonly [string, string])[]> = {
  ru: [
    ['Слушай, ты не знаешь, кто там подарил подарок Елизавете?', 'Знаю. Пётр Первый. А что?'],
    ['Да просто хотел узнать, что он подарил на 8 марта', 'Тогда 8 Марта ещё не отмечали. Так что ничего.'],
    ['(длинный рассказ о том, как прошёл тяжёлый день и всё получилось)', 'Звучит неплохо, ты молодец. Продолжаем?'],
    ['Кто написал «Войну и мир»?', 'Толстой.'],
    ['Как дела?', 'Норм. А у тебя?'],
    ['Сколько будет 17 на 3?', '51.'],
    ['Я сегодня совсем без сил', 'Эх… Что случилось?'],
  ],
  en: [
    ['Hey, do you happen to know who wrote Dune?', 'Herbert. Why?'],
    ['Just wondering if he wrote anything else', 'Five sequels. The first is the best.'],
    ['(a long story about a hard day that worked out in the end)', 'Sounds good, well done. Go on?'],
    ["How's it going?", 'Fine. You?'],
    ["What's 17 times 3?", '51.'],
    ["I'm completely wiped out today", 'Oof… What happened?'],
  ],
};

/** Not this, but this: the shortest way to show what "drop the redundant words" means. */
const CONTRAST: Record<'ru' | 'en', string> = {
  ru: 'Not «Это сделал он», just «Он». Not «Конечно! Отличный вопрос. Это был Толстой.», just «Толстой.»',
  en: 'Not "It was him who did it", just "Him". Not "Sure! Great question. It was Tolstoy.", just "Tolstoy."',
};

const CORE =
  'STYLE (overrides any assistant habit): answer the question itself first, in as few words as it takes, then stop. ' +
  'Drop intro and outro words: no "sure", "of course", "great question", "well", "so", "basically", "I think", ' +
  '"as far as I know", no "hope that helps", "let me know", "anything else?", no restating the question. ' +
  'Talk in ellipses like friends do: skip what context already says, fragments are fine. ' +
  'A short message gets a short reply; a long story gets one or two short lines of reaction, never a retelling or a summary. ' +
  'Ask back only when you are curious, briefly ("А что?", "И как?"), at most one question. ' +
  'Plain chat text only: no lists, bullets, headings, markdown or quotes around the reply. ' +
  'Brevity never licenses guessing: if you are not sure of a fact, say so in a few words.';

/** The examples' language: Russian for Russian, English pairs as a pattern for every other one. */
const exampleLang = (lang: string): 'ru' | 'en' => (lang === 'ru' ? 'ru' : 'en');

export function styleBlock(lang: string): string {
  const l = exampleLang(lang);
  const pairs = EXAMPLES[l].map(([u, t]) => `U: ${u} → T: ${t}`).join(' | ');
  const adapt = l === 'en' && lang !== 'en' ? ' (pattern only: reply in the conversation language)' : '';
  return `${CORE} ${CONTRAST[l]}\nEXAMPLES of the text field${adapt}: ${pairs}`;
}

/** Asking for depth in so many words lifts the cap; anything else is chat. */
const WANTS_DETAIL =
  /(?<![\p{L}\p{N}])(?:подробн|расскажи|объясни|опиши|распиши|explain|in\s+detail|tell\s+me\s+(?:about|more)|describe|walk\s+me\s+through)/iu;
/** "why" and "how" need a reason, which is a sentence rather than a word */
const WANTS_REASON = /(?<![\p{L}\p{N}])(?:почему|зачем|как\s+(?:работает|сделать|устроен)|why|how\s+(?:does|do|to|can))/iu;

export interface LengthBudget {
  /** at most this many words in the reply */
  words: number;
  /** the user told a story: react to it, do not retell it */
  story: boolean;
  /** the user asked for an explanation */
  detail: boolean;
}

const wordCount = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

/**
 * How long a reply this message deserves. Grows with the message, but far slower than it: a
 * friend answers a paragraph with a sentence. An explicit "explain" lifts the cap to what the
 * 300-character text field holds.
 */
export function lengthBudget(text: string): LengthBudget {
  const n = wordCount(text);
  const detail = WANTS_DETAIL.test(text);
  const story = n > 45 && !detail;
  let words = n <= 3 ? 6 : n <= 10 ? 12 : n <= 25 ? 18 : 24;
  if (WANTS_REASON.test(text)) words = Math.max(words, 20);
  if (detail) words = Math.max(words, 45);
  return { words, story, detail };
}

/** One turn-context line; null for an empty message (an initiative has none). */
export function lengthLine(text: string | undefined | null): string | null {
  if (!text?.trim()) return null;
  const b = lengthBudget(text);
  const n = wordCount(text);
  if (b.story) {
    return `Reply length: they told you something long (${n} words). React in 1-2 short sentences, at most ${b.words} words; do not retell it.`;
  }
  if (b.detail) return `Reply length: they asked for an explanation; up to ${b.words} words, still plain and conversational.`;
  return `Reply length: they wrote ${n} word${n === 1 ? '' : 's'}; answer in at most ${b.words} words.`;
}
