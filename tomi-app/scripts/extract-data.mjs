/**
 * One-off migration: pulls data blocks out of face-grid-prototype.html into typed TS modules.
 * Evaluates the source region so translations/emotion tables are copied byte-exact.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const proto = readFileSync(resolve(root, '../face-grid-prototype.html'), 'utf8');
const lines = proto.split('\n');
const slice = (a, b) => lines.slice(a - 1, b).join('\n'); // 1-based inclusive

const sandbox = { S: { lang: 'en' }, out: {} };
const program = [
  slice(299, 448), // i18n: base table + 7 patch batches, merged in source order
  slice(449, 456), // personas
  slice(244, 248), // themes
  slice(252, 265), // per-emotion glow map
  slice(497, 573), // eye/mouth bases, 63 emotions, transient timings
  `Object.assign(out,{I18N,LANGS,LANG_EN,PERSONAS,THEMES,EMO_GLOW,EMOTIONS,TRANSIENT,BASE,MBASE,EYE_DX});`,
].join('\n');
runInNewContext(program, sandbox);

const { I18N, LANGS, LANG_EN, PERSONAS, THEMES, EMO_GLOW, EMOTIONS, TRANSIENT, BASE, MBASE, EYE_DX } = sandbox.out;

const j = (v) => JSON.stringify(v, null, 2);
const out = (rel, body) => {
  const p = resolve(root, 'src', rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
  console.log('wrote', rel, body.length, 'bytes');
};

// ---- i18n: one file per language, English is the shape of record ----
const codes = Object.keys(I18N);
for (const code of codes) {
  const isEn = code === 'en';
  out(
    `i18n/locales/${code}.ts`,
    (isEn ? '' : `import type { Dict } from './en';\n\n`) +
      `${isEn ? 'const en' : `const ${code}: Partial<Dict>`} = ${j(I18N[code])};\n\n` +
      (isEn
        ? `/** English is the source of truth: every key must exist here. */\nexport type Dict = typeof en;\nexport default en;\n`
        : `export default ${code};\n`),
  );
}
out(
  'i18n/langs.ts',
  `export interface LangMeta { code: string; short: string; native: string; english: string }\n\n` +
    `export const LANGS: LangMeta[] = ${j(
      LANGS.map(([code, short, native]) => ({ code, short, native, english: LANG_EN[code] })),
    )};\n\n` +
    `export const LANG_CODES = LANGS.map((l) => l.code);\n`,
);

// ---- personas / themes / emotions ----
out(
  'config/personas.ts',
  `/** l = label shown in settings, p = personality line injected into the system prompt */\n` +
    `export interface Persona { l: string; p: string }\n\n` +
    `export const PERSONAS = ${j(PERSONAS)} as const satisfies Record<string, Persona>;\n\n` +
    `export type PersonaKey = keyof typeof PERSONAS;\n`,
);
out(
  'config/themes.ts',
  `export interface RGB { r: number; g: number; b: number; hex: string }\n\n` +
    `export function hex2rgb(h: string): RGB {\n` +
    `  return {\n    r: parseInt(h.slice(1, 3), 16),\n    g: parseInt(h.slice(3, 5), 16),\n    b: parseInt(h.slice(5, 7), 16),\n    hex: h,\n  };\n}\n\n` +
    `/** rgba() string from an RGB + alpha */\n` +
    `export const C = (o: RGB, a: number): string => \`rgba(\${o.r},\${o.g},\${o.b},\${a})\`;\n\n` +
    `export const THEMES = ${j(THEMES)} as const satisfies Record<string, readonly [string, string]>;\n\n` +
    `export type ThemeKey = keyof typeof THEMES;\n\n` +
    `export const GOLD = '#ffd24d';\nexport const DROP = '#7fd6ff';\n\n` +
    `/** per-emotion glow tint; null = follow theme main colour */\n` +
    `export const EMO_GLOW: Record<string, string | null> = ${j(EMO_GLOW)};\n`,
);
out(
  'face/emotion-data.ts',
  `import type { EmotionDef, FaceParams, MouthParams } from './types';\n\n` +
    `export const EYE_DX = ${EYE_DX};\n\n` +
    `export const BASE: FaceParams = ${j(BASE)};\n\n` +
    `export const MBASE: MouthParams = ${j(MBASE)};\n\n` +
    `export const GBASE = { gbx: 0, gby: 0 };\n\n` +
    `export const EMOTIONS: Record<string, EmotionDef> = ${j(EMOTIONS)};\n\n` +
    `/** states that auto-revert to neutral after N ms */\n` +
    `export const TRANSIENT: Record<string, number> = ${j(TRANSIENT)};\n\n` +
    `export const EMOTION_NAMES = Object.keys(EMOTIONS);\n`,
);

console.log(`\n${codes.length} locales, ${Object.keys(EMOTIONS).length} emotions, ${Object.keys(THEMES).length} themes`);
