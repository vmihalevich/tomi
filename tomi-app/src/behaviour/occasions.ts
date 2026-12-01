import { S } from '@/settings/store';
import type { TKey } from '@/i18n';

/**
 * Days worth saying something about.
 *
 * Two sources, both free and both local: a small holiday calendar, and the user's own
 * birthday if they ever mentioned it and the memory kept it. Nothing here goes near the
 * model — see the note at the top of proactive.ts for why initiative must never cost the
 * user credits.
 *
 * The calendar is keyed off the interface language, which is a proxy for culture and an
 * imperfect one: a Russian speaker in Berlin gets 8 March rather than 25 December. It is
 * still the best signal available — the timezone says where the device is, not what the
 * person celebrates, and asking outright would be one onboarding question too many.
 *
 * What is deliberately absent matters as much as what is here: no national days, no
 * religious dates beyond Christmas, nothing mournful. A companion that congratulates you
 * on a day of remembrance is far worse than one that says nothing at all.
 */

const WESTERN = ['en', 'de', 'fr', 'es', 'it', 'pt', 'pl'] as const;

interface Holiday {
  /** MM-DD, compared in the user's own local time */
  md: string;
  key: TKey;
  /** absent = every language */
  langs?: readonly string[];
}

const HOLIDAYS: readonly Holiday[] = [
  { md: '12-31', key: 'holNyEve' },
  { md: '01-01', key: 'holNewYear' },
  { md: '12-25', key: 'holXmas', langs: WESTERN },
  { md: '02-14', key: 'holValentine', langs: WESTERN },
  { md: '01-07', key: 'holXmasJan', langs: ['ru', 'uk'] },
  { md: '03-08', key: 'holWomen', langs: ['ru', 'uk'] },
  // Halloween is an English-speaking custom. In Poland the same night runs into All
  // Saints' Day, which is spent at graves — congratulating someone on it would land badly.
  { md: '10-31', key: 'holHalloween', langs: ['en'] },
];

const monthDay = (d: Date): string =>
  `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function holidayToday(now: Date): TKey | null {
  const today = monthDay(now);
  const hit = HOLIDAYS.find((h) => h.md === today && (!h.langs || h.langs.includes(S.lang)));
  return hit?.key ?? null;
}

// ---- the birthday, as remembered ----

/**
 * The extractor is told to write the subject as the English word `birthday`, but facts
 * stored before that instruction existed are in whatever language was spoken, and a model
 * that is told to write everything in the user's language will drift back sooner or later.
 * So the localised words are matched too.
 */
const BIRTHDAY_SUBJECT =
  /birth|рожд|народж|geburt|anniversaire|cumplea|complean|nascimento|anivers|urodzin|doğum|生日|誕生日|생일|जन्मदिन|ميلاد/i;

function valid(month: number, day: number): { month: number; day: number } | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
}

/**
 * A day and a month out of whatever the extractor wrote.
 *
 * Only unambiguous numeric forms are accepted: ISO (`1990-04-12`, or `--04-12` when the
 * year is unknown) and the dotted European form (`12.04.1990`). Slashes are refused on
 * purpose — `04/12` is April 12th to an American and the 4th of December to everyone
 * else, and being wished a happy birthday on the wrong day is worse than silence.
 */
function parseBirthday(text: string): { month: number; day: number } | null {
  const iso = /(?:\d{4}|-)-(\d{1,2})-(\d{1,2})(?!\d)/.exec(text);
  if (iso) return valid(Number(iso[1]), Number(iso[2]));

  const dotted = /(?:^|\D)(\d{1,2})\.(\d{1,2})(?:\.\d{2,4})?(?!\d)/.exec(text);
  if (dotted) return valid(Number(dotted[2]), Number(dotted[1]));

  return null;
}

export interface MemoryFact {
  id: number;
  kind: string;
  subject: string;
  content: string;
}

/**
 * Only `identity` facts count. A birthday under any other kind is somebody else's — the
 * extractor files "mum's birthday is in May" as a `relation`, and wishing the user a happy
 * birthday on their mother's is exactly the kind of mistake that makes a companion feel
 * like software.
 */
function birthdayToday(facts: MemoryFact[], now: Date): boolean {
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return facts.some((f) => {
    if (f.kind !== 'identity' || !BIRTHDAY_SUBJECT.test(f.subject)) return false;
    const b = parseBirthday(f.content) ?? parseBirthday(f.subject);
    return b !== null && b.month === month && b.day === day;
  });
}

/** The birthday wins over any holiday it collides with — it is about this person. */
export function occasionToday(
  facts: MemoryFact[],
  now: Date,
): { key: TKey; emotion: string; named: boolean } | null {
  if (birthdayToday(facts, now)) return { key: 'proBirthday', emotion: 'PARTY', named: true };
  const holiday = holidayToday(now);
  return holiday ? { key: holiday, emotion: 'EXCITED', named: false } : null;
}
