export interface LangMeta { code: string; short: string; native: string; english: string }

export const LANGS: LangMeta[] = [
  {
    "code": "en",
    "short": "EN",
    "native": "English",
    "english": "English"
  },
  {
    "code": "zh",
    "short": "ZH",
    "native": "中文",
    "english": "Chinese"
  },
  {
    "code": "fr",
    "short": "FR",
    "native": "Français",
    "english": "French"
  },
  {
    "code": "de",
    "short": "DE",
    "native": "Deutsch",
    "english": "German"
  },
  {
    "code": "ja",
    "short": "JA",
    "native": "日本語",
    "english": "Japanese"
  },
  {
    "code": "ko",
    "short": "KO",
    "native": "한국어",
    "english": "Korean"
  },
  {
    "code": "pl",
    "short": "PL",
    "native": "Polski",
    "english": "Polish"
  },
  {
    "code": "pt",
    "short": "PT",
    "native": "Português",
    "english": "Portuguese"
  },
  {
    "code": "ru",
    "short": "RU",
    "native": "Русский",
    "english": "Russian"
  },
  {
    "code": "es",
    "short": "ES",
    "native": "Español",
    "english": "Spanish"
  },
  {
    "code": "it",
    "short": "IT",
    "native": "Italiano",
    "english": "Italian"
  },
  {
    "code": "tr",
    "short": "TR",
    "native": "Türkçe",
    "english": "Turkish"
  },
  {
    "code": "uk",
    "short": "UK",
    "native": "Українська",
    "english": "Ukrainian"
  },
  {
    "code": "hi",
    "short": "HI",
    "native": "हिन्दी",
    "english": "Hindi"
  },
  {
    "code": "ar",
    "short": "AR",
    "native": "العربية",
    "english": "Arabic"
  }
];

export const LANG_CODES = LANGS.map((l) => l.code);
