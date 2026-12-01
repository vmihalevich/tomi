import type { Level } from '../progression';
import type { LibText, TextLang } from './types';
import { EN } from './en';
import { RU } from './ru';

export type { LibText } from './types';
export { LEVEL_WORDS } from './types';

export const LIBRARY: readonly LibText[] = [...EN, ...RU];

/** Interface languages that read the Russian shelf when the text language is left on auto. */
const RU_READERS = ['ru', 'uk'];

export const textLangFor = (choice: string, uiLang: string): TextLang =>
  choice === 'ru' || choice === 'en' ? choice : RU_READERS.includes(uiLang) ? 'ru' : 'en';

/** How many of the latest texts a new pick avoids. */
const NO_REPEAT = 5;

/**
 * A text of this language and level that is not among the last five read. When the shelf is
 * smaller than that window, the oldest of the recent ones comes back first.
 */
export function pickText(
  lang: TextLang,
  level: Level,
  recent: readonly string[],
  rnd: () => number = Math.random,
): LibText {
  const shelf = LIBRARY.filter((x) => x.lang === lang && x.level === level);
  const window = recent.slice(0, NO_REPEAT);
  const fresh = shelf.filter((x) => !window.includes(x.id));
  if (fresh.length) return fresh[Math.floor(rnd() * fresh.length) % fresh.length];
  // every one was read lately: the one read longest ago
  let best = shelf[0];
  let at = -1;
  for (const x of shelf) {
    const i = window.indexOf(x.id);
    if (i > at) {
      at = i;
      best = x;
    }
  }
  return best;
}
