import { S } from '@/settings/store';
import { langTag } from '@/i18n';

/**
 * The dictionaries are generated from the prototype and keep its all-caps labels in every
 * language, so sentence case is produced here, at display time, instead of by editing data
 * that must stay byte-identical to its source.
 */

/** Kept as written: acronyms, and the units and names that read wrong in lower case. */
const KEEP = new Set([
  'AI', 'KI', 'IA', 'ИИ', 'ШІ', 'FPS', 'CLI', 'API', 'CRT', 'TTS', 'STT', 'UI', 'WPM', 'RSVP',
  'LCD', 'RGB', 'ID', 'PNG', 'JSON', 'URL', 'OK', 'GPS', 'PIN', 'PWA', 'HD',
]);
const NAMES: Record<string, string> = { TOMI: 'Tomi', 'TOMİ': 'Tomi', 'ТОМИ': 'Томи', 'ТОМІ': 'Томі' };

/** German capitalises its nouns; with no part-of-speech data, every word but these is one. */
const DE_LOWER = new Set([
  'und', 'oder', 'für', 'mit', 'im', 'in', 'am', 'an', 'auf', 'aus', 'bei', 'beim', 'zu', 'zum',
  'zur', 'von', 'vom', 'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einer',
  'nicht', 'ohne', 'über', 'überm', 'nach', 'wenn', 'ich', 'du', 'es', 'wir', 'mich', 'mir',
  'dich', 'dir', 'mein', 'meine', 'dein', 'deine', 'nur', 'auch', 'wie', 'was', 'wer', 'sich',
  'ist', 'bin', 'bist', 'als', 'je', 'pro', 'so', 'noch', 'schon', 'mehr', 'kann',
]);

const WORD = /[\p{L}\p{M}\p{N}'’]+/gu;
/** a word after one of these starts a new phrase */
const BREAK = /[·.!?:•|→]/;

function word(w: string, first: boolean, lang: string, de: boolean): string {
  if (/\p{N}/u.test(w) || KEEP.has(w)) return w;
  if (NAMES[w]) return NAMES[w];
  // English capitalises its first person anywhere in a sentence
  if (w === 'I' && lang.startsWith('en')) return w;
  const low = w.toLocaleLowerCase(lang);
  if (!first && !(de && !DE_LOWER.has(low))) return low;
  const head = low.charAt(0).toLocaleUpperCase(lang);
  return head + low.slice(1);
}

/** Canvas scenes ask for the same few labels every frame. */
const memo = new Map<string, string>();

/** Sentence case for a string that has no lower-case letter at all; anything else is left alone. */
export function soften(s: string): string {
  if (!/\p{Lu}/u.test(s) || /\p{Ll}/u.test(s)) return s;
  const hit = memo.get(s);
  if (hit !== undefined) return hit;
  const out = recase(s);
  if (memo.size > 256) memo.clear();
  memo.set(s, out);
  return out;
}

function recase(s: string): string {
  const lang = langTag();
  const de = S.lang === 'de';
  // the prototype's decorations: "/// FACTORY RESET ///", "[ CLOSE ]"
  const bare = s.replace(/^\s*(?:\/{2,}|\[)\s*/, '').replace(/\s*(?:\/{2,}|\])\s*$/, '');
  let first = true;
  let last = 0;
  return bare.replace(WORD, (w, at: number) => {
    if (BREAK.test(bare.slice(last, at))) first = true;
    last = at + w.length;
    const out = word(w, first, lang, de);
    first = false;
    return out;
  });
}

/** Inside running text: a shouted label name ("the MEMORY tab") becomes a capitalised one. */
function softenWords(s: string): string {
  if (!/\p{Ll}/u.test(s)) return soften(s);
  const lang = langTag();
  return s.replace(WORD, (w) =>
    w.length >= 3 && !/\p{Ll}|\p{N}/u.test(w) && /\p{Lu}/u.test(w) ? word(w, true, lang, false) : w);
}

/** Text inside these is somebody's data, not ours to restyle. */
const RAW = 'input,textarea,[data-raw]';

function fix(n: Text, words: boolean): void {
  const v = n.data;
  if (!v.trim() || n.parentElement?.closest(RAW)) return;
  const out = words ? softenWords(v) : soften(v);
  if (out !== v) n.data = out;
}

function sweep(root: Node, words: boolean): void {
  if (root.nodeType === Node.TEXT_NODE) return fix(root as Text, words);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = it.nextNode(); n; n = it.nextNode()) fix(n as Text, words);
}

/**
 * Keep `root` in sentence case as its contents change. `words` also softens shouted words
 * inside mixed text — safe only where every string is ours (the settings panel), not where
 * a model's quick replies may write an acronym on purpose.
 */
export function watchCase(root: HTMLElement, words = false): void {
  sweep(root, words);
  // the rewrite leaves a string with lower-case letters, so it never triggers itself again
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') sweep(m.target, words);
      else m.addedNodes.forEach((n) => sweep(n, words));
    }
  }).observe(root, { childList: true, characterData: true, subtree: true });
}
