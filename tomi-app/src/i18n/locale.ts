import { S } from '@/settings/store';

/**
 * The UI language as a full BCP-47 tag.
 *
 * Web Speech and Intl both want a region: bare `zh` leaves a recogniser choosing between
 * Mandarin and Cantonese, and bare `en` silently falls back to the OS locale — which is how
 * a user reading a Japanese interface ends up dictating into an English recogniser.
 */
const LANG_TAGS: Record<string, string> = {
  en: 'en-US', zh: 'zh-CN', fr: 'fr-FR', de: 'de-DE', ja: 'ja-JP',
  ko: 'ko-KR', pl: 'pl-PL', pt: 'pt-BR', ru: 'ru-RU', es: 'es-ES',
  it: 'it-IT', tr: 'tr-TR', uk: 'uk-UA', hi: 'hi-IN', ar: 'ar-SA',
};

export function langTag(): string {
  return LANG_TAGS[S.lang] ?? navigator.language ?? 'en-US';
}

/**
 * Language for speech recognition — the one the user is reading, not the one the OS runs in.
 * @alias
 */
export const speechLang = langTag;

/** Right-to-left interface languages. */
const RTL_LANGS = ['ar', 'he', 'fa', 'ur'] as const;

const RTL = new Set<string>(RTL_LANGS);

export const isRtl = (): boolean => RTL.has(S.lang);

export const dirAttr = (): 'rtl' | 'ltr' => (isRtl() ? 'rtl' : 'ltr');
