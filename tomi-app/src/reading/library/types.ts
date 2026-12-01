import type { Level } from '../progression';

export type TextLang = 'ru' | 'en';

export interface Question {
  q: string;
  options: readonly [string, string, string];
  /** index into `options` */
  answer: 0 | 1 | 2;
}

export interface LibText {
  /** stable, server-validated: ^[a-z0-9_-]{1,40}$ */
  id: string;
  level: Level;
  lang: TextLang;
  title: string;
  /** paragraphs separated by a blank line */
  body: string;
  questions: readonly [Question, Question, Question];
}

/** words per level, inclusive. */
export const LEVEL_WORDS: Record<Level, readonly [number, number]> = {
  1: [30, 50],
  2: [60, 90],
  3: [100, 150],
  4: [180, 250],
};
