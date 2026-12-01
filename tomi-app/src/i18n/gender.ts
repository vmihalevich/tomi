/**
 * The three gender labels of every language, in one small static table.
 *
 * Onboarding stores the button's own label, so `S.user.gender` holds a localised word and
 * `genderCode` has to turn it back into something the prompt can use. That used to be done by
 * folding all fifteen dictionaries at module init — which is precisely why no locale could
 * ever be dropped from the bundle: the fold referenced all of them.
 *
 * Forty-five short strings weigh about 600 bytes, so keeping them here costs nothing and
 * means detection still works for a label answered in a language that is no longer loaded —
 * a user who replied in Russian and later switched the interface to English.
 *
 * These cannot drift: they are copied from src/i18n/locales/*.ts, which are generated from
 * the prototype and required to stay byte-identical, so the source they mirror is frozen.
 */
const LABELS: Record<'m' | 'f' | 'n', readonly string[]> = {
  m: [
    'male', 'männlich', 'masculino', 'masculin', 'maschile', 'męski', 'erkek',
    'мужской', 'чоловічий', '男性', '남성', 'पुरुष', 'ذكر',
  ],
  f: [
    'female', 'weiblich', 'femenino', 'féminin', 'femminile', 'feminino', 'żeński', 'kadın',
    'женский', 'жіночий', '女性', '여성', 'महिला', 'أنثى',
  ],
  n: [
    'neutral', 'neutro', 'neutre', 'neutralnie', 'nötr', 'нейтрально', '中立', '中性',
    '중립', 'तटस्थ', 'محايد',
  ],
};

const CODES = ((): Map<string, 'm' | 'f' | 'n'> => {
  const m = new Map<string, 'm' | 'f' | 'n'>([['m', 'm'], ['f', 'f'], ['n', 'n']]);
  for (const code of ['m', 'f', 'n'] as const) {
    for (const label of LABELS[code]) m.set(label, code);
  }
  return m;
})();

/**
 * Turn whatever the user answered the gender question with into a code the prompt can use.
 *
 * The button path is covered exactly; a free-typed answer stays unset rather than being
 * guessed at, which is why the prompt simply omits the line when this returns null.
 */
export function genderCode(label: string): 'm' | 'f' | 'n' | null {
  return CODES.get(label.trim().toLowerCase()) ?? null;
}
