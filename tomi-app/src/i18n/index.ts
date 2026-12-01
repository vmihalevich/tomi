import { S } from '@/settings/store';
import en, { type Dict } from './locales/en';
import { EXTRA, type ExtraDict, type ExtraKey } from './extra';

/**
 * Loaded core dictionaries. English is bundled; the rest arrive through `loadLang`.
 *
 * All fifteen used to be static imports here, which put ~69 kB gzipped of dictionaries on
 * the critical path — and, because `core/loop` reaches `@/i18n` through the behaviour tree,
 * on the path to the first drawn frame. A reader of one language now fetches one language.
 */
const DICTS: Record<string, Partial<Dict>> = { en };

/**
 * One thunk per language, written out rather than built from a template so the bundler can
 * see every target statically and emit exactly these chunks — no glob, no surprises.
 */
const CORE: Record<string, () => Promise<{ default: Partial<Dict> }>> = {
  ru: () => import('./locales/ru'),
  uk: () => import('./locales/uk'),
  de: () => import('./locales/de'),
  fr: () => import('./locales/fr'),
  es: () => import('./locales/es'),
  it: () => import('./locales/it'),
  pt: () => import('./locales/pt'),
  pl: () => import('./locales/pl'),
  tr: () => import('./locales/tr'),
  zh: () => import('./locales/zh'),
  ja: () => import('./locales/ja'),
  ko: () => import('./locales/ko'),
  hi: () => import('./locales/hi'),
  ar: () => import('./locales/ar'),
};

const POST: Record<string, () => Promise<{ default: Partial<ExtraDict> }>> = {
  ru: () => import('./extra/ru'),
  uk: () => import('./extra/uk'),
  de: () => import('./extra/de'),
  fr: () => import('./extra/fr'),
  es: () => import('./extra/es'),
  it: () => import('./extra/it'),
  pt: () => import('./extra/pt'),
  pl: () => import('./extra/pl'),
  tr: () => import('./extra/tr'),
  zh: () => import('./extra/zh'),
  ja: () => import('./extra/ja'),
  ko: () => import('./extra/ko'),
  hi: () => import('./extra/hi'),
  ar: () => import('./extra/ar'),
};

/**
 * Fetch one language's two dictionaries and register them.
 *
 * Awaited once in `boot()` before the UI is built, so nothing renders a half-translated
 * screen. Failure is not fatal: `t()` already falls back to English for any gap, so a user
 * offline on their first switch sees English rather than a broken app.
 */
export async function loadLang(code: string): Promise<void> {
  if (code === 'en' || DICTS[code]) return;
  const core = CORE[code];
  const post = POST[code];
  if (!core || !post) return;
  const [c, p] = await Promise.all([core(), post()]);
  DICTS[code] = c.default;
  EXTRA[code] = p.default;
}

export type TKey = keyof Dict | ExtraKey;

/**
 * Translate a key; falls back to English for any gap in a locale.
 *
 * `params` fills `{name}` placeholders. Values are interpolated verbatim — a phrase is
 * never assembled from translated fragments, because word order differs per language.
 *
 * Extra wins over the generated core dictionary: the core files must stay byte-identical to
 * the prototype, so rewording a core line means shadowing it in extra under the same key.
 */
export function t(k: TKey, params?: Record<string, string | number>): string {
  const L = DICTS[S.lang] ?? en;
  const X = EXTRA[S.lang];
  const s =
    (X?.[k as ExtraKey] as string | undefined) ??
    (L[k as keyof Dict] as string | undefined) ??
    (EXTRA.en[k as ExtraKey] as string | undefined) ??
    (en[k as keyof Dict] as string);

  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, p: string) => (p in params ? String(params[p]) : m));
}

export { genderCode } from './gender';
export { langTag, speechLang, isRtl, dirAttr } from './locale';
export type { Dict };
