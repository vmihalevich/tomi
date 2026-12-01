/**
 * The shape of what was just said — not what it said.
 *
 * The autonomous layer needs to tell a one-word reply from a paragraph, a question from a
 * statement, a new subject from the same one, and the third time somebody asks a thing from
 * the first. All four are visible in the *form* of a message, so all four are free: nothing
 * here calls a model, stores a transcript, or leaves the device.
 *
 * What is kept is a short ring of normalised token sets — no text, and only enough of them
 * to answer "have we been round this already". The alternative was to read the chat history
 * the UI already holds, and that would have made this module a second owner of the
 * conversation; it takes what it is handed instead.
 */

export interface TurnShape {
  /** user turns this session */
  turns: number;
  /** when the last one landed (performance clock) */
  at: number;
  chars: number;
  words: number;
  question: boolean;
  /** close to something asked earlier in the session */
  repeated: boolean;
  /** dictated rather than typed */
  voice: boolean;
  /** the last turn changed the subject */
  shifted: boolean;
  /** when the subject last changed; 0 before the second turn */
  topicAt: number;
}

const shape: TurnShape = {
  turns: 0, at: 0, chars: 0, words: 0,
  question: false, repeated: false, voice: false, shifted: false, topicAt: 0,
};

export const turnShape = (): Readonly<TurnShape> => shape;

/**
 * Question marks that actually get typed.
 *
 * Latin `?`, the fullwidth form used in Chinese and Japanese, the Arabic mirror, the Greek
 * semicolon and the Armenian question mark. Interrogative *words* are deliberately not
 * matched: "what" as a word list across fifteen languages is a table that would be wrong in
 * at least four of them, and the mark is the one signal every one of them shares.
 */
const QUESTION = /[?？؟;՞]\s*$/;

/**
 * Words, and a fallback for scripts that do not use spaces.
 *
 * Chinese and Japanese arrive as one long token, so a word-overlap comparison of two
 * unrelated sentences would find them identical. Character bigrams are a crude segmenter
 * and a perfectly good similarity feature, which is all this is being asked for.
 */
function tokens(text: string): Set<string> {
  const norm = text.toLowerCase().normalize('NFKC');
  const words = norm.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  if (words.length >= 2) return new Set(words);

  const dense = norm.replace(/[^\p{L}\p{N}]+/gu, '');
  if (dense.length < 4) return new Set(words);
  const grams = new Set<string>();
  for (let i = 0; i < dense.length - 1; i++) grams.add(dense.slice(i, i + 2));
  return grams;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const x of a) if (b.has(x)) hit++;
  return hit / (a.size + b.size - hit);
}

/** Enough history to notice a loop, and short enough that it is not a record of anything. */
const KEEP = 8;
const past: { set: Set<string>; question: boolean }[] = [];

/** the same thing asked again, allowing for it being rephrased */
const REPEAT_AT = 0.5;
/** below this the subject has moved; between the two it is the same conversation drifting */
const SHIFT_BELOW = 0.12;

export function shapeOfTurn(text: string, voice: boolean, now: number): void {
  const raw = String(text ?? '');
  const set = tokens(raw);
  const question = QUESTION.test(raw.trimEnd());

  // A repeat only counts between two questions. "thanks" twice in an evening is not a
  // person going in circles, and treating it as one would put a confused face on politeness.
  const repeated = question && past.some((p) => p.question && jaccard(set, p.set) >= REPEAT_AT);

  // The subject cannot have changed on the first thing anybody says, and a message too short
  // to have a subject ("ok", "да") must not be allowed to claim one either.
  //
  // The baseline is the last turn that had a subject, not simply the last turn. Comparing
  // against the previous message would mean that one "ok" makes the next thing said
  // unjudgeable — an answer to a question can never change the subject, which is exactly
  // when people change it.
  let prev: { set: Set<string> } | undefined;
  for (let i = past.length - 1; i >= 0; i--) {
    if (past[i].set.size >= 3) {
      prev = past[i];
      break;
    }
  }
  const enough = set.size >= 3 && prev !== undefined;
  const shifted = Boolean(prev && enough && jaccard(set, prev.set) < SHIFT_BELOW);

  shape.turns++;
  shape.at = now;
  shape.chars = raw.length;
  shape.words = raw.trim() ? raw.trim().split(/\s+/).length : 0;
  shape.question = question;
  shape.repeated = repeated;
  shape.voice = voice;
  shape.shifted = shifted;
  if (shifted || !shape.topicAt) shape.topicAt = now;

  past.push({ set, question });
  if (past.length > KEEP) past.shift();
}

/** Forget the session — the chat history was cleared, so our read of it is stale too. */
export function resetConversation(): void {
  past.length = 0;
  shape.turns = 0;
  shape.at = 0;
  shape.chars = 0;
  shape.words = 0;
  shape.question = false;
  shape.repeated = false;
  shape.voice = false;
  shape.shifted = false;
  shape.topicAt = 0;
}
