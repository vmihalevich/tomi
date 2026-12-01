// Build the public site into tomi-site/dist/.
//
// Run from inside tomi-site/:
//
//   node build.mjs            # writes dist/
//   node build.mjs --check    # verify dist/ matches the sources, exit 1 if not
//
// Plain Node ESM, no dependencies, no framework, and nothing read from outside this folder.
//
// The pages never draw Tomi. Every face on them is a recording or a still of the real app,
// made by scripts/capture-demo.mjs from the plan in demo.json and committed under
// assets/demo/. This script only places those files, and refuses to build if one the plan
// names is missing.
//
// Twelve languages × six pages come out of one template each, and the build refuses to
// write anything if a language is missing a key — so a fix to the English page cannot
// quietly skip the other eleven.
//
// And one thing this generator will not emit, for as long as it stays true: a store badge,
// a download button, or anything else shaped like something you can install. There is no
// IPA, no APK, no installer and no store listing anywhere. The honest substitutes are the
// PWA install steps and the notify form, and both are built in.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { escapeHtml, escapeAttr } from './templates/parts.mjs'
import { layout } from './templates/layout.mjs'
import { homePage } from './templates/home.mjs'
import { downloadPage } from './templates/download.mjs'
import { platformPage } from './templates/platform.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(HERE, 'dist')

const SITE = 'https://tomi.nextwell.top'
const DOMAIN = 'tomi.nextwell.top'
const APP_PATH = '/app/'
const SITE_NAME = 'Tomi'

// The social card's real size, typed once so the meta tags cannot describe another image.
const OG = { url: `${SITE}/og.png`, width: 1200, height: 630 }

// One author node for the whole estate: labs declares this same @id.
const AUTHOR = { id: 'https://mihalevich.dev/#person', name: 'Vladimir Mihalevich', url: 'https://mihalevich.dev' }

// ---------------------------------------------------------------------------
// languages
// ---------------------------------------------------------------------------

// Twelve, matching the labs site. English lives at the root, not at /en/.
const LANGS = ['en', 'ru', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'tr', 'uk', 'zh']

// Endonyms live here, not in content/: the list is identical in all twelve files.
const ENDONYM = {
  en: 'English', ru: 'Русский', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano',
  ja: '日本語', ko: '한국어', pl: 'Polski', tr: 'Türkçe', uk: 'Українська', zh: '中文',
}

// og:locale wants a language_TERRITORY pair; these are the territories the app itself uses.
const OG_LOCALE = {
  en: 'en_US', ru: 'ru_RU', de: 'de_DE', es: 'es_ES', fr: 'fr_FR', it: 'it_IT',
  ja: 'ja_JP', ko: 'ko_KR', pl: 'pl_PL', tr: 'tr_TR', uk: 'uk_UA', zh: 'zh_CN',
}

/** the app's interface languages, a wider set than this site's twelve (schema.mjs) */
const APP_LOCALES = [
  'en-US', 'zh-CN', 'fr-FR', 'de-DE', 'ja-JP', 'ko-KR', 'pl-PL', 'pt-BR',
  'ru-RU', 'es-ES', 'it-IT', 'tr-TR', 'uk-UA', 'hi-IN', 'ar-SA',
]

// The font subset a language is mostly set in — the one worth preloading. The CJK three
// have no bundled face. None of the twelve is right-to-left.
const SUBSET = {
  en: 'latin', es: 'latin', fr: 'latin', it: 'latin', de: 'latin',
  ja: null, ko: null, zh: null,
  pl: 'latin', tr: 'latin',
  ru: 'cyrillic', uk: 'cyrillic',
}

const PLATFORMS = ['ios', 'android', 'windows', 'mac']

// ---------------------------------------------------------------------------
// paths
// ---------------------------------------------------------------------------

const homeUrl = (lang) => (lang === 'en' ? '/' : `/${lang}/`)
const downloadUrl = (lang) => `${homeUrl(lang)}download/`
const platformUrl = (lang, p) => `${downloadUrl(lang)}${p}/`

/** every page of the site — the loop everything else runs over */
const PAGES = [
  { kind: 'home' },
  { kind: 'download' },
  ...PLATFORMS.map((p) => ({ kind: 'platform', platform: p })),
]

const urlFor = (lang, page) => (
  page.kind === 'home' ? homeUrl(lang)
    : page.kind === 'download' ? downloadUrl(lang)
      : platformUrl(lang, page.platform)
)

const fileFor = (lang, page) => `${urlFor(lang, page).slice(1)}index.html`

// ---------------------------------------------------------------------------
// the app's names, as plain values
//
// Catalogue keys are identifiers rather than copy: HAPPY, NEON and CAT read the same in
// every language, so they live here once instead of in twelve content files.
// ---------------------------------------------------------------------------

/** the nine screen palettes: main and accent, as the app ships them */
const THEMES = {
  NEON: ['#35f2d3', '#ff6b9d'],
  AMBER: ['#ffb648', '#ff6a4d'],
  MATRIX: ['#45ff70', '#b9ffce'],
  ICE: ['#d8edf6', '#6fb7ff'],
  SAKURA: ['#ff8fb3', '#35f2d3'],
  COBALT: ['#4d7dff', '#9dd6ff'],
  CRIMSON: ['#ff3355', '#ffd24d'],
  SKY: ['#4dd2ff', '#ff6b9d'],
  VIOLET: ['#b06bff', '#35f2d3'],
}
const GOLD = '#ffd24d'

/** the glow the app gives an expression; it colours a chip's dot and the device LED */
const GLOW = {
  HAPPY: '#ffd24d', LOVE: '#ff6b9d', SURPRISED: '#6fd9ff', WINK: '#ff8fb3',
  DIZZY: '#d06bff', SLEEPY: '#7f8cff', SINGING: '#ff8fb3',
}

/** the head shells, grouped and named as the app's interface names them */
const SHELL_GROUPS = [
  { id: 'bots', label: 'ROBOTS', names: ['CLASSIC', 'VISOR', 'DOME', 'BOXY', 'CAPSULE'] },
  { id: 'animals', label: 'ANIMALS', names: ['CAT', 'BEAR', 'BUNNY', 'FOX', 'FROG'] },
  { id: 'beings', label: 'BEINGS', names: ['DROPLET', 'SLIME', 'STAR', 'GHOST', 'CLOUD'] },
]

/** the ticker under the hero: expression names out of the catalogue */
const TICKER = [
  'HAPPY', 'LOVE', 'THINKING', 'SMUG', 'SLEEPY', 'LAUGHING', 'SHY', 'WINK',
  'PROUD', 'CURIOUS', 'DREAMY', 'TRIUMPHANT', 'MISCHIEVOUS', 'RELIEVED',
  'NOSTALGIC', 'DETERMINED', 'GRUMPY', 'ECSTATIC', 'PONDERING', 'AMAZED',
  'SKEPTICAL', 'STARSTRUCK', 'YAWNING', 'SINGING',
]

/** the reading demo's pace; its LCD prints this number */
const DEMO_WPM = 160

// ---------------------------------------------------------------------------
// the demonstration media
//
// demo.json is the plan scripts/capture-demo.mjs records from; the same file tells the
// pages what exists. Every image carries its real pixel size in the markup, read from the
// file itself, so nothing shifts when it arrives.
// ---------------------------------------------------------------------------

const PLAN = JSON.parse(fs.readFileSync(path.join(HERE, 'demo.json'), 'utf8'))
const DEMO_DIR = path.join(HERE, 'assets', 'demo')

function demoFile(name) {
  const p = path.join(DEMO_DIR, name)
  if (!fs.existsSync(p)) {
    throw new Error(`missing assets/demo/${name}\ndemo.json names it; run scripts/capture-demo.mjs (see README) to record it`)
  }
  return p
}

/** pixel size of a WebP: VP8 (lossy), VP8L (lossless) or VP8X (extended) */
function webpSize(file) {
  const b = fs.readFileSync(file)
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') throw new Error(`${file} is not a WebP`)
  const kind = b.toString('latin1', 12, 16)
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]
  if (kind === 'VP8L') {
    const bits = b.readUInt32LE(21)
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]
  }
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]
  throw new Error(`${file}: unknown WebP chunk ${kind}`)
}

const STILLS = Object.fromEntries(PLAN.stills.map((s) => {
  const [w, h] = webpSize(demoFile(`${s.id}.webp`))
  return [s.id, { src: `/assets/demo/${s.id}.webp`, w, h }]
}))

const HERO = {
  ms: PLAN.hero.ms,
  expressions: PLAN.hero.expressions,
  width: PLAN.hero.size[0],
  height: PLAN.hero.size[1],
  themes: PLAN.hero.themes.map((name) => {
    if (!THEMES[name]) throw new Error(`demo.json hero theme ${name} is not one of the app's palettes`)
    demoFile(`hero-${name}.mp4`)
    demoFile(`hero-${name}.webp`)
    return { name, video: `/assets/demo/hero-${name}.mp4`, poster: `/assets/demo/hero-${name}.webp` }
  }),
}
for (const name of HERO.expressions) {
  if (!GLOW[name]) throw new Error(`no GLOW colour for hero expression ${name} — add it beside the others`)
}

/** the media a page asks for by role; each id must be in demo.json */
const MEDIA = {
  scenes: ['scene-writing', 'scene-reading', 'scene-coffee', 'scene-asleep'],
  looks: Object.keys(THEMES).map((t) => `look-${t}`),
  shells: [['shell-cat', 'CAT'], ['shell-fox', 'FOX'], ['shell-ghost', 'GHOST']],
  download: 'page-download',
  platform: Object.fromEntries(PLATFORMS.map((p) => [p, `page-${p}`])),
  stickers: {
    hero: ['SLEEPY', 'SURPRISED', 'LOVE'],
    memory: 'WINK',
    close: ['HAPPY', 'SLEEPY', 'LOVE', 'STARSTRUCK'],
    download: 'LOVE',
  },
}
for (const id of [
  ...MEDIA.scenes, ...MEDIA.looks, ...MEDIA.shells.map(([id]) => id), MEDIA.download,
  ...Object.values(MEDIA.platform), ...Object.values(MEDIA.stickers).flat().map((n) => `sticker-${n}`),
]) {
  if (!STILLS[id]) throw new Error(`a page uses ${id}, but demo.json has no still with that id`)
}

// ---------------------------------------------------------------------------
// when a page last changed
//
// The newest mtime among the files that decide what a page says — never the clock, or a
// crawler is told all 72 pages changed on every deploy and stops reading lastmod. Edit
// nothing and rebuild, and the value does not move, which is also what --check relies on.
// ---------------------------------------------------------------------------

const mtimeOf = (...rel) => fs.statSync(path.join(HERE, ...rel)).mtimeMs

const BASE_MTIME = Math.max(
  mtimeOf('build.mjs'),
  mtimeOf('demo.json'),
  mtimeOf('templates', 'layout.mjs'),
  mtimeOf('templates', 'parts.mjs'),
  mtimeOf('templates', 'schema.mjs'),
  mtimeOf('templates', 'art.mjs'),
)

const TEMPLATE_MTIME = {
  home: mtimeOf('templates', 'home.mjs'),
  download: mtimeOf('templates', 'download.mjs'),
  platform: mtimeOf('templates', 'platform.mjs'),
}

/** W3C datetime, seconds resolution — milliseconds in a sitemap are noise */
function lastModified(lang, page) {
  const ms = Math.max(BASE_MTIME, TEMPLATE_MTIME[page.kind], mtimeOf('content', `${lang}.json`))
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

// ---------------------------------------------------------------------------
// diagrams in cells
//
// The feature icons and the install diagrams on the platform pages are outlines in rounded
// cells: where to tap, not what Tomi looks like. No face is drawn in any of them.
// ---------------------------------------------------------------------------

const MAIN = 'main', ACC = 'acc', GOLD_C = 'gold', DIM = 'dim'
const CLASS = { main: 'cm', acc: 'ca', gold: 'cg', dim: 'cd' }

const opacityAttr = (a) => (a >= 0.95 ? '' : ` opacity="${a.toFixed(2).replace(/0$/, '')}"`)

/** the shared cell: 0.82 of its slot, radius 0.26 */
const PIXEL_DEFS = '<svg class="defs" aria-hidden="true" focusable="false"><defs>'
  + '<rect id="px" x=".09" y=".09" width=".82" height=".82" rx=".26"/>'
  + '</defs></svg>'

const bitmap = (cols, rows) => ({ cols, rows, cells: new Map() })

function put(bm, i, j, colour, a = 1) {
  if (i < 0 || j < 0 || i >= bm.cols || j >= bm.rows) return
  bm.cells.set(`${i},${j}`, { i, j, c: colour, a })
}

/** an outline, one cell thick — the only way a rectangle reads at this resolution */
function frame(bm, x, y, w, h, colour, a = 1) {
  for (let i = x; i < x + w; i++) { put(bm, i, y, colour, a); put(bm, i, y + h - 1, colour, a) }
  for (let j = y; j < y + h; j++) { put(bm, x, j, colour, a); put(bm, x + w - 1, j, colour, a) }
}

function row(bm, x, y, w, colour, a = 1) {
  for (let i = x; i < x + w; i++) put(bm, i, y, colour, a)
}

function bitmapSvg(bm, cls, attrs = '') {
  const byColour = new Map()
  for (const cell of bm.cells.values()) {
    if (!byColour.has(cell.c)) byColour.set(cell.c, [])
    byColour.get(cell.c).push(`<use href="#px" x="${cell.i}" y="${cell.j}"${opacityAttr(cell.a)}/>`)
  }
  const inner = [...byColour].map(([c, uses]) => `<g class="${CLASS[c]}">${uses.join('')}</g>`).join('')
  return `<svg class="${cls}" viewBox="0 0 ${bm.cols} ${bm.rows}"${attrs}>${inner}</svg>`
}

/**
 * A small icon, written as a picture rather than as coordinates.
 *   `#` lit   `a` accent   `g` gold   `-` unlit structure   `.` nothing
 * Twelve wide and eight tall for every one of them, so a row of icons shares a baseline.
 */
function iconSvg(art, cls = 'ico') {
  const rows = art.trim().split('\n').map((r) => r.trimEnd())
  const bm = bitmap(Math.max(...rows.map((r) => r.length)), rows.length)
  const key = { '#': MAIN, a: ACC, g: GOLD_C, '-': DIM }
  // the unlit structure has to sit well under the lit part or a slider reads as a rule
  rows.forEach((r, j) => [...r].forEach((ch, i) => { if (key[ch]) put(bm, i, j, key[ch], ch === '-' ? 0.26 : 1) }))
  return bitmapSvg(bm, cls, ' aria-hidden="true" focusable="false"')
}

const ICONS = {
  voice: `
.....#......
...#.#......
...#.#.#....
.#.#.#.#.#..
.#.#.#.#.#..
...#.#.#....
...#.#......
.....#......`,
  controls: `
............
-----##-----
............
............
--##--------
............
............
--------##--`,
  company: `
############
#..........#
#..##..##..#
#..........#
#...####...#
#..........#
############
...######...`,
}

/** brackets around the one cell the reader is being sent to */
function pointAt(bm, x, y, w, h) {
  put(bm, x - 1, y - 1, DIM, 0.7); put(bm, x + w, y - 1, DIM, 0.7)
  put(bm, x - 1, y + h, DIM, 0.7); put(bm, x + w, y + h, DIM, 0.7)
}

/**
 * One diagram per platform: the device in dead cells and the single control the steps ask
 * you to press, lit. A screen grab of somebody else's browser dates the week it ships a
 * redesign; an outline with one cell lit stays true far longer.
 */
function platformArt(key) {
  if (key === 'ios' || key === 'android') {
    const bm = bitmap(21, 34)
    frame(bm, 0, 0, 21, 34, DIM, 0.4)
    if (key === 'ios') {
      row(bm, 8, 1, 5, DIM, 0.25) // speaker
      row(bm, 1, 22, 19, DIM, 0.2) // the rule above Safari's bottom bar
      // Share: an arrow leaving through the open top of a box
      for (const [x, y] of [
        [5, 24],
        [4, 25], [5, 25], [6, 25],
        [3, 26], [5, 26], [7, 26],
        [3, 27], [7, 27],
        [3, 28], [4, 28], [5, 28], [6, 28], [7, 28],
      ]) put(bm, x, y, MAIN)
      pointAt(bm, 3, 24, 5, 5)
      for (const i of [11, 14, 17]) put(bm, i, 26, DIM, 0.4) // the other four, unlit
    } else {
      row(bm, 2, 3, 12, DIM, 0.28) // the omnibox
      for (const j of [2, 3, 4]) put(bm, 17, j, MAIN) // ⋮
      pointAt(bm, 17, 2, 1, 3)
      row(bm, 1, 6, 19, DIM, 0.2)
    }
    row(bm, 8, 32, 5, DIM, 0.25) // home indicator
    return bm
  }

  const bm = bitmap(40, 26)
  frame(bm, 0, 0, 40, 26, DIM, 0.4)
  if (key === 'windows') {
    row(bm, 1, 2, 38, DIM, 0.18) // under the tab strip
    row(bm, 2, 4, 30, DIM, 0.28) // the address bar, and the icon sits at its right end
    for (const [x, y] of [[35, 3], [36, 3], [35, 4], [36, 4]]) put(bm, x, y, MAIN)
    pointAt(bm, 35, 3, 2, 2)
  } else {
    for (const i of [2, 4, 6]) put(bm, i, 1, DIM, 0.45) // traffic lights
    put(bm, 11, 1, MAIN); put(bm, 12, 1, MAIN) // File
    pointAt(bm, 11, 1, 2, 1)
    for (const i of [16, 17, 21, 22, 26, 30]) put(bm, i, 1, DIM, 0.35)
    row(bm, 1, 3, 38, DIM, 0.18) // under the menu bar
  }
  return bm
}

// ---------------------------------------------------------------------------
// content
// ---------------------------------------------------------------------------

const KNOWN_TOKENS = new Set(['domain', 'platform', 'wpm', 'shell'])

/** compare a language file against the English one, leaf by leaf, and collect everything wrong */
function checkShape(ref, got, lang, trail, problems) {
  for (const key of Object.keys(ref)) {
    if (key.startsWith('_')) continue
    const at = trail ? `${trail}.${key}` : key
    if (!(key in got)) { problems.push(`${lang}: missing ${at}`); continue }
    const r = ref[key], g = got[key]
    if (Array.isArray(r)) {
      if (!Array.isArray(g)) { problems.push(`${lang}: ${at} should be an array`); continue }
      if (r.length !== g.length) { problems.push(`${lang}: ${at} has ${g.length} entries, en has ${r.length}`); continue }
      r.forEach((item, i) => {
        if (item && typeof item === 'object') checkShape(item, g[i] ?? {}, lang, `${at}[${i}]`, problems)
        else if (typeof g[i] !== 'string' || !g[i].trim()) problems.push(`${lang}: ${at}[${i}] is empty`)
      })
    } else if (r && typeof r === 'object') {
      if (!g || typeof g !== 'object') { problems.push(`${lang}: ${at} should be an object`); continue }
      checkShape(r, g, lang, at, problems)
    } else if (typeof g !== 'string' || !g.trim()) {
      problems.push(`${lang}: ${at} is empty`)
    }
  }
  for (const key of Object.keys(got)) {
    if (!key.startsWith('_') && !(key in ref)) problems.push(`${lang}: unknown key ${trail ? `${trail}.` : ''}${key}`)
  }
}

/** an unknown {token} would otherwise ship to twelve pages as literal braces */
function checkTokens(node, lang, trail, problems) {
  if (typeof node === 'string') {
    for (const m of node.matchAll(/\{([a-zA-Z]+)\}/g)) {
      if (!KNOWN_TOKENS.has(m[1])) problems.push(`${lang}: ${trail} uses unknown token {${m[1]}}`)
    }
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => checkTokens(v, lang, `${trail}[${i}]`, problems))
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) checkTokens(v, lang, trail ? `${trail}.${k}` : k, problems)
  }
}

function loadContent() {
  const out = {}
  for (const lang of LANGS) {
    const p = path.join(HERE, 'content', `${lang}.json`)
    if (!fs.existsSync(p)) throw new Error(`missing content/${lang}.json — all ${LANGS.length} languages are required`)
    out[lang] = JSON.parse(fs.readFileSync(p, 'utf8'))
  }
  const problems = []
  for (const lang of LANGS) {
    if (lang !== 'en') checkShape(out.en, out[lang], lang, '', problems)
    checkTokens(out[lang], lang, '', problems)
    if (!out[lang].home.readingPace.includes('{wpm}')) problems.push(`${lang}: home.readingPace must contain {wpm}`)
  }
  if (problems.length) {
    throw new Error(`content is not consistent across the ${LANGS.length} languages:\n  ${problems.join('\n  ')}`)
  }
  return out
}

/** fill {tokens}; a brace that survives is a bug, not a decoration */
function fill(s, extra) {
  const vars = { domain: DOMAIN, ...extra }
  const out = String(s).replace(/\{([a-zA-Z]+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
  const left = out.match(/\{[a-zA-Z]+\}/)
  if (left) throw new Error(`unfilled token ${left[0]} in: ${s}`)
  return out
}

// ---------------------------------------------------------------------------
// generated CSS
//
// The policy is 'self' with no inline <style>, so colours the build knows are emitted as
// real classes and appended to the stylesheet.
// ---------------------------------------------------------------------------

function generatedCss() {
  const lines = [
    '',
    '/* ---- GENERATED by build.mjs — do not edit ---- */',
    '',
    `:root { --main: ${THEMES.NEON[0]}; --acc: ${THEMES.NEON[1]}; --gold: ${GOLD}; }`,
  ]
  for (const [name, [m, a]] of Object.entries(THEMES)) lines.push(`.sw-${name} { --m: ${m}; --a: ${a}; }`)
  for (const [name, c] of Object.entries(GLOW)) lines.push(`.chip-${name} { --c: ${c}; }`)
  lines.push('')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------

function collectFiles(dir, prefix, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const from = path.join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) collectFiles(from, rel, out)
    else out.set(rel, fs.readFileSync(from))
  }
}

const PRIORITY = { home: 1.0, download: 0.8, platform: 0.6 }

function sitemap(content) {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!--',
    '  Generated by build.mjs. Every lastmod is stamped from the newest SOURCE that decides',
    '  what the page says — the generator, the templates and that language\'s content file —',
    '  never from the clock. A generated site that stamps the build time claims all 72 pages',
    '  changed on every deploy, which is how a crawler learns that lastmod means nothing.',
    '',
    '  /app/ is a separate application on the same origin and is deliberately absent: it',
    '  carries noindex, and a sitemap entry would only ask a crawler to fetch a page in',
    '  order to be told to forget it.',
    '-->',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ]
  for (const page of PAGES) {
    for (const lang of LANGS) {
      // a copy still serving English text under another prefix sits one step down
      const untranslated = content[lang]._status === 'untranslated'
      out.push('  <url>')
      out.push(`    <loc>${SITE}${urlFor(lang, page)}</loc>`)
      out.push(`    <lastmod>${lastModified(lang, page)}</lastmod>`)
      for (const l of LANGS) out.push(`    <xhtml:link rel="alternate" hreflang="${l}" href="${SITE}${urlFor(l, page)}"/>`)
      out.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${urlFor('en', page)}"/>`)
      out.push('    <changefreq>monthly</changefreq>')
      out.push(`    <priority>${(PRIORITY[page.kind] - (untranslated ? 0.1 : 0)).toFixed(1)}</priority>`)
      out.push('  </url>')
    }
  }
  out.push('</urlset>', '')
  return out.join('\n')
}

function robotsTxt() {
  return [
    `# ${SITE_NAME} — ${SITE}`,
    '# A landing for a web app, in twelve languages. All of it is meant to be crawled.',
    '',
    'User-agent: *',
    'Allow: /',
    '',
    '# /app/ — the application itself — is NOT disallowed on purpose. Its own document',
    '# carries noindex, and a crawler has to be allowed to fetch a page before it can read',
    '# the tag that asks it to stay out. Block it here and the URL gets indexed anyway,',
    '# from links alone, with nothing to describe it.',
    '',
    `Sitemap: ${SITE}/sitemap.xml`,
    '',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// llms.txt
//
// The site as one file, for the engines that answer a question instead of returning a
// link: the English copy's own sentences restated as standalone facts. English only, and
// deliberately not a thirteenth page.
// ---------------------------------------------------------------------------

function llmsTxt(en, content) {
  const F = (s) => fill(s)
  const bullets = (items) => items.map((s) => `- ${F(s)}`)

  // entries are found by something about themselves, so a reordered array cannot file the
  // wrong sentence under a heading; a lookup that finds nothing stops the build
  const faq = (about) => {
    const q = en.home.faq.find((x) => x.q.toLowerCase().includes(about))
    if (!q) throw new Error(`llms.txt: no FAQ question mentions "${about}" — the copy moved`)
    return q
  }

  const platform = (key) => {
    const p = en.platforms[key]
    return [
      `### ${F(p.name)} — installs from the browser, no store listing`,
      '',
      `${F(p.lede)}`,
      '',
      `- The gesture: ${F(p.short)} ${F(p.installLede)}`,
      ...bullets(p.steps),
      `- ${F(p.installNote)}`,
      '',
    ]
  }

  const pending = LANGS.filter((l) => content[l]._status === 'untranslated')
  const catalogue = en.home.stats.map((s) => `${F(s.value)} ${F(s.label).toLowerCase()}`).join(', ')

  return [
    `# ${SITE_NAME}`,
    '',
    `> ${F(en.home.description)}`,
    '',
    `Tomi is a web app and nothing else today. The landing is ${SITE}/ and the application itself`,
    `opens at ${SITE}${APP_PATH}. There is no iOS, Android, Windows or macOS build to install: no IPA,`,
    'no APK, no installer, no DMG, no store listing and no signed binary exists anywhere. What a',
    'phone or a desktop can do is install the page itself as an app through the browser, which is',
    'a browser feature rather than a download, and each platform page below says how.',
    '',
    `A personal project by ${AUTHOR.name} (${AUTHOR.url}). The site is published in ${LANGS.length}`,
    `languages (${LANGS.join(', ')}) — English at the root, every`,
    'other language under its own prefix.',
    '',
    '## What it is',
    '',
    `${F(en.home.headline)} ${F(en.home.headlineTail)} ${F(en.home.lede)}`,
    '',
    `The catalogue: ${catalogue}. ${F(en.home.statsNote)}`,
    '',
    '## What it does when nobody is talking to it',
    '',
    `${F(en.home.aliveLede)}`,
    '',
    ...bullets(en.home.alivePoints),
    '',
    '## What it remembers',
    '',
    `${F(en.home.memoryLede)}`,
    '',
    ...bullets(en.home.memoryPoints),
    '- The notify form on every platform page takes one email address, and nothing else.',
    `  ${F(en.notify.privacy)} It is the only thing this site collects at all.`,
    '',
    '## What it costs',
    '',
    `- ${F(en.home.ctaNote)}`,
    `- ${F(faq('free').a)}`,
    '',
    '## Beyond talking',
    '',
    ...en.home.features.map((f) => `- ${F(f.title)}: ${F(f.body)}`),
    `- ${F(en.home.doesNote)}`,
    `- ${F(en.home.looksLede)}`,
    '',
    // the same questions the landing shows, in the same words
    '## Questions and answers',
    '',
    ...en.home.faq.flatMap((qa) => [`### ${F(qa.q)}`, '', F(qa.a), '']),
    '## Platforms',
    '',
    '### Web — works today',
    '',
    `${F(en.download.webBody)}`,
    '',
    ...bullets(en.download.webPoints),
    `- ${F(en.download.webNote)}`,
    '',
    ...platform('ios'),
    ...platform('android'),
    ...platform('windows'),
    ...platform('mac'),
    '## Pages',
    '',
    `- [${F(en.home.title)}](${SITE}/): the landing.`,
    `- [${F(en.download.title)}](${SITE}${downloadUrl('en')}): where it runs and how to install it.`,
    ...PLATFORMS.map((p) => `- [${F(en.platforms[p].title)}](${SITE}${platformUrl('en', p)}): ${F(en.platforms[p].description)}`),
    `- Each of those exists in all ${LANGS.length} languages: ${SITE}/{lang}/… , with English at the root`,
    `  rather than at /en/. The full list is ${SITE}/sitemap.xml.`,
    '',
    '## Notes',
    '',
    `- ${F(en.footer.note)}`,
    `- ${SITE}${APP_PATH} is the application rather than a page about it. It is served from`,
    '  this origin, it carries noindex on purpose, and it is not in the sitemap.',
    ...(pending.length
      ? [`- ${pending.length} of the ${LANGS.length} languages (${pending.join(', ')}) are still served as`,
         '  English text under their own prefix. Those pages say so at the top, and their structured',
         '  data reports inLanguage "en".']
      : [`- All ${LANGS.length} languages are translated; no page serves English under another prefix.`]),
    '- Nothing on this site has been rated or reviewed, so no page claims a rating.',
    '',
  ].join('\n')
}

function build(content) {
  const outputs = new Map()

  const still = (id) => STILLS[id]
  const demo = {
    hero: HERO,
    still,
    scenes: MEDIA.scenes.map(still),
    looks: Object.keys(THEMES).map((name) => ({ name, ...still(`look-${name}`) })),
    shells: MEDIA.shells.map(([id, name]) => ({ name, ...still(id) })),
    download: still(MEDIA.download),
    platform: Object.fromEntries(PLATFORMS.map((p) => [p, still(MEDIA.platform[p])])),
    stickers: MEDIA.stickers,
    sticker: (name) => still(`sticker-${name}`),
  }

  const art = {
    icons: Object.fromEntries(Object.entries(ICONS).map(([k, v]) => [k, iconSvg(v)])),
    platform: Object.fromEntries(PLATFORMS.map((p) => [
      p, (label) => bitmapSvg(platformArt(p), `art art-${p}`, ` role="img" aria-label="${escapeAttr(label)}"`),
    ])),
  }

  const themes = Object.keys(THEMES)

  for (const lang of LANGS) {
    const t = content[lang]
    const [wpmBefore, wpmAfter] = t.home.readingPace.split('{wpm}').map((x) => x.trim())
    const T = (s, extra) => escapeHtml(fill(s, extra))
    const TA = (s, extra) => escapeAttr(fill(s, extra))
    for (const page of PAGES) {
      const url = urlFor(lang, page)
      const ctx = {
        lang, t, T, TA, page, url, site: SITE, canonical: SITE + url,
        // F fills the {tokens} and escapes nothing: JSON-LD is raw text
        F: (s, extra) => fill(s, extra),
        siteName: SITE_NAME, author: AUTHOR, og: OG, appPath: APP_PATH, appLocales: APP_LOCALES,
        ogLocale: OG_LOCALE[lang],
        ogAlternateLocales: LANGS.filter((l) => l !== lang).map((l) => OG_LOCALE[l]),
        // until a copy is written the page serves English under its own prefix, and says so
        inLanguage: t._status === 'untranslated' ? 'en' : lang,
        modified: lastModified(lang, page),
        urls: {
          home: homeUrl(lang),
          download: downloadUrl(lang),
          platform: (p) => platformUrl(lang, p),
          app: APP_PATH,
        },
        platforms: PLATFORMS,
        demo, art, themes, shells: SHELL_GROUPS, ticker: TICKER,
        pixelDefs: PIXEL_DEFS,
        reading: { wpm: DEMO_WPM, before: wpmBefore, after: wpmAfter },
        subset: SUBSET[lang],
        untranslated: t._status === 'untranslated',
        alternates: LANGS.map((l) => ({ lang: l, href: SITE + urlFor(l, page), name: ENDONYM[l] })),
      }
      const rendered = page.kind === 'home' ? homePage(ctx)
        : page.kind === 'download' ? downloadPage(ctx)
          : platformPage(ctx, page.platform)
      outputs.set(fileFor(lang, page), layout({ ...ctx, ...rendered }))
    }
  }

  const assets = new Map()
  collectFiles(path.join(HERE, 'assets'), '', assets)
  for (const [rel, body] of assets) outputs.set(`assets/${rel}`, body)
  outputs.set('assets/site.css', outputs.get('assets/site.css').toString('utf8') + generatedCss())

  // og.png, favicon.png and apple-touch-icon.png, served from the root
  collectFiles(path.join(HERE, 'static'), '', outputs)

  outputs.set('robots.txt', robotsTxt())
  outputs.set('sitemap.xml', sitemap(content))
  outputs.set('llms.txt', llmsTxt(content.en, content))

  return outputs
}

// ---------------------------------------------------------------------------
// write, or check
// ---------------------------------------------------------------------------

function existingFiles(dir, prefix = '', out = new Set()) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) existingFiles(path.join(dir, entry.name), rel, out)
    else out.add(rel)
  }
  return out
}

const content = loadContent()
const outputs = build(content)

if (process.argv.includes('--check')) {
  const stale = []
  const present = existingFiles(DIST)
  for (const [rel, body] of outputs) {
    const target = path.join(DIST, rel)
    const want = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8')
    if (!fs.existsSync(target)) stale.push(`missing  ${rel}`)
    else if (Buffer.compare(fs.readFileSync(target), want) !== 0) stale.push(`stale    ${rel}`)
    present.delete(rel)
  }
  for (const extra of present) stale.push(`orphan   ${extra}`)
  if (stale.length) {
    console.error(`dist/ does not match the sources:\n  ${stale.slice(0, 25).join('\n  ')}`)
    if (stale.length > 25) console.error(`  … and ${stale.length - 25} more`)
    console.error('\nrun: node build.mjs')
    process.exit(1)
  }
  console.log(`dist/ matches the sources — ${outputs.size} files`)
} else {
  // Written over and orphans deleted one by one rather than removing the tree first: a dev
  // server serving dist/ holds the directory open on Windows, and EBUSY halfway through
  // leaves a half-published site.
  const before = existingFiles(DIST)
  for (const [rel, body] of outputs) {
    const target = path.join(DIST, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8'))
    before.delete(rel)
  }
  for (const orphan of before) fs.rmSync(path.join(DIST, orphan), { force: true })
  const pages = [...outputs.keys()].filter((k) => k.endsWith('.html')).length
  const waiting = LANGS.filter((l) => content[l]._status === 'untranslated')
  const media = [...outputs].filter(([k]) => k.startsWith('assets/demo/')).reduce((n, [, b]) => n + b.length, 0)
  console.log(
    `dist/ written — ${pages} pages (${LANGS.length} languages × ${PAGES.length}), ${outputs.size} files\n`
    + `  demo media: ${PLAN.stills.length} stills, ${HERO.themes.length} hero loops, ${(media / 1024).toFixed(0)} KB in assets/demo\n`
    + `  awaiting translation: ${waiting.length ? waiting.join(' ') : 'none'}`,
  )
}
