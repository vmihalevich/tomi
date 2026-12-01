// Record the demonstration media the landing shows, out of the running app.
//
// A dev tool, never part of `node build.mjs`: the build only reads what this writes.
// Everything is described by ../demo.json; this script drives the real app at that plan
// and writes assets/demo/*.mp4|webp, assets/brand.png and static/{og,favicon,apple-touch-icon}.png.
//
//   # once, anywhere outside this folder:
//   npm i --prefix <tools> playwright-core ffmpeg-static sharp
//   # serve a production build of tomi-app (vite preview), then:
//   node scripts/capture-demo.mjs --tools <tools> [--app http://127.0.0.1:8767/app/]
//                                 [--chrome <chrome executable>] [--only hero|stills|icons]
//                                 [--id scene-asleep,look-NEON]   # retake a few stills
//
// The app is reached over HTTP only, the way a visitor reaches it. Each capture starts with
// clean settings (onboarding done, split layout off, no sound, the local rule layer quiet)
// and uses the app's own ?emocycle harness, which holds or walks expressions on a fixed clock.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PLAN = JSON.parse(fs.readFileSync(path.join(HERE, 'demo.json'), 'utf8'))
const OUT = path.join(HERE, 'assets', 'demo')

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const tools = arg('tools')
if (!tools) throw new Error('--tools <dir> is required: the folder where playwright-core, ffmpeg-static and sharp are installed')
const req = createRequire(path.join(path.resolve(tools), 'package.json'))
const { chromium } = req('playwright-core')
const ffmpeg = req('ffmpeg-static')
const sharp = req('sharp')

const APP = arg('app', 'http://127.0.0.1:8767/app/')
const ONLY = arg('only')
const IDS = arg('id')?.split(',')

function findChrome() {
  const given = arg('chrome')
  if (given) return given
  const root = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
      : path.join(os.homedir(), '.cache', 'ms-playwright')
  const tail = process.platform === 'win32' ? ['chrome-win64', 'chrome.exe']
    : process.platform === 'darwin' ? ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium']
      : ['chrome-linux', 'chrome']
  const found = fs.existsSync(root) && fs.readdirSync(root)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .map((d) => path.join(root, d, ...tail))
    .find((p) => fs.existsSync(p))
  if (!found) throw new Error('no Playwright Chromium found; pass --chrome <path>')
  return found
}

const VP = PLAN.viewport
const browser = await chromium.launch({ executablePath: findChrome() })

async function openApp({ query = '', theme = 'NEON', head = 'none' }) {
  const ctx = await browser.newContext({ viewport: { width: VP.width, height: VP.height }, deviceScaleFactor: VP.scale })
  await ctx.addInitScript(([theme, head]) => {
    localStorage.setItem('tomi_settings_v1', JSON.stringify({
      onboarded: true, toured: true, split: false, theme, head, lang: 'en',
      soundsOn: false, proactive: false, idleEmotes: false, autoSleep: false, selfActivity: false, pointerGaze: false,
    }))
  }, [theme, head])
  const page = await ctx.newPage()
  await page.goto(APP + query)
  await page.waitForSelector('#cvGrid')
  // only the canvas is the face; the app's own buttons, LCD and the harness HUD stay out of frame
  await page.addStyleTag({ content: 'body > :not(canvas) { visibility: hidden !important; }' })
  return { page, close: () => ctx.close() }
}

const run = (args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args])

// ---- the hero loop ----------------------------------------------------------------

async function recordCanvas(page, seconds) {
  return page.evaluate(async (seconds) => {
    const canvas = document.getElementById('cvGrid')
    const hud = document.body.lastElementChild
    const changes = []
    let last = ''
    let done = false
    const watch = () => {
      const m = /^\d+\/\d+\s+(\S+)/.exec(hud.textContent)
      if (m && m[1] !== last) { last = m[1]; changes.push([performance.now(), last]) }
      if (!done) requestAnimationFrame(watch)
    }
    const rec = new MediaRecorder(canvas.captureStream(60), { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 25e6 })
    const chunks = []
    rec.ondataavailable = (e) => chunks.push(e.data)
    const stopped = new Promise((ok) => { rec.onstop = ok })
    let t0 = 0
    rec.onstart = () => { t0 = performance.now() }
    rec.start(1000)
    requestAnimationFrame(watch)
    await new Promise((ok) => setTimeout(ok, seconds * 1000))
    rec.stop()
    done = true
    await stopped
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return { b64: btoa(bin), changes: changes.map(([t, n]) => [(t - t0) / 1000, n]) }
  }, seconds)
}

async function hero() {
  const H = PLAN.hero
  const n = H.expressions.length
  const ms = H.ms
  const loop = (n * ms) / 1000
  const c = PLAN.crops[H.crop]
  const s = VP.scale
  for (const theme of H.themes) {
    const { page, close } = await openApp({ theme, query: `?emocycle=${ms}&only=${H.expressions.join(',')}` })
    await page.waitForTimeout(2000)
    const { b64, changes } = await recordCanvas(page, loop * 2 + 2)
    await close()

    // The HUD that names the step repaints every 100 ms, so each change is seen up to 100 ms
    // late. The walk itself runs on an exact interval: the earliest sighting fixes its phase.
    const first = changes.findIndex(([t]) => t >= 0)
    const seen = changes.slice(first)
    const phase = Math.min(...seen.map(([t], k) => t - (k * ms) / 1000))
    const start = seen.findIndex(([, name]) => name === H.expressions[0])
    if (start < 0) throw new Error(`${theme}: ${H.expressions[0]} never came up — is the app at ${APP}?`)
    const order = Array.from({ length: n }, (_, k) => seen[start + k]?.[1])
    if (order.join() !== H.expressions.join()) {
      throw new Error(`${theme}: the app walked ${order.join(', ')}; list hero.expressions in that order`)
    }
    const from = phase + (start * ms) / 1000

    const raw = path.join(os.tmpdir(), `tomi-hero-${theme}.webm`)
    fs.writeFileSync(raw, Buffer.from(b64, 'base64'))
    const mp4 = path.join(OUT, `hero-${theme}.mp4`)
    const vf = `crop=${c.w * s}:${c.h * s}:${c.x * s}:${c.y * s},scale=${H.size[0]}:${H.size[1]}:flags=lanczos,fps=30`
    run(['-i', raw, '-ss', from.toFixed(3), '-t', loop.toFixed(3), '-vf', vf,
      '-c:v', 'libx264', '-preset', 'veryslow', '-tune', 'animation', '-crf', String(H.crf),
      '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.0', '-movflags', '+faststart', '-an', mp4])
    // the poster is the loop's first expression just before it hands over, fully settled
    const png = path.join(os.tmpdir(), `tomi-hero-${theme}.png`)
    run(['-ss', ((ms * 0.9) / 1000).toFixed(3), '-i', mp4, '-frames:v', '1', png])
    await sharp(png).webp({ quality: 82 }).toFile(path.join(OUT, `hero-${theme}.webp`))
    fs.rmSync(raw)
    fs.rmSync(png)
    console.log(`hero-${theme}.mp4  ${(fs.statSync(mp4).size / 1024).toFixed(0)} KB`)
  }
}

// ---- stills -----------------------------------------------------------------------

const luma = async (buf) => (await sharp(buf).greyscale().stats()).channels[0].mean

async function still(spec) {
  const c = PLAN.crops[spec.crop]
  const query = spec.query ?? `?emocycle=600000&only=${spec.pose}`
  const { page, close } = await openApp({ query, theme: spec.theme, head: spec.head })
  // `at` counts from a moment after load, which is when an act's beats can be read off
  await page.waitForTimeout(800 + (spec.at ?? 2.4) * 1000)
  // three frames a beat apart, keep the brightest: a blink is the only thing that darkens one
  let best = null
  for (let i = 0; i < 3; i++) {
    const buf = await page.screenshot({ clip: { x: c.x, y: c.y, width: c.w, height: c.h } })
    const l = await luma(buf)
    if (!best || l > best.l) best = { buf, l }
    await page.waitForTimeout(120)
  }
  await close()
  const file = path.join(OUT, `${spec.id}.webp`)
  await sharp(best.buf).resize(c.out[0], c.out[1], { kernel: 'lanczos3' }).webp({ quality: 84 }).toFile(file)
  console.log(`${spec.id}.webp  ${(fs.statSync(file).size / 1024).toFixed(1)} KB`)
}

// ---- icons and the social card ----------------------------------------------------

async function icons() {
  const fetchIcon = async (name) => Buffer.from(await (await fetch(new URL(`icons/${name}`, APP))).arrayBuffer())
  const big = await fetchIcon('icon-512.png')
  const STATIC = path.join(HERE, 'static')
  fs.mkdirSync(STATIC, { recursive: true })
  await sharp(big).resize(180, 180).png({ compressionLevel: 9 }).toFile(path.join(STATIC, 'apple-touch-icon.png'))
  await sharp(big).resize(48, 48).png({ compressionLevel: 9 }).toFile(path.join(STATIC, 'favicon.png'))
  await sharp(big).resize(64, 64).png({ compressionLevel: 9 }).toFile(path.join(HERE, 'assets', 'brand.png'))

  // og.png: the hero poster on the app's own dark, the wordmark under it in the site's face
  const poster = fs.readFileSync(path.join(OUT, `hero-${PLAN.hero.themes[0]}.webp`))
  const font = fs.readFileSync(path.join(HERE, 'assets', 'fonts', 'nunito-latin-900.woff2'))
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 } })
  const page = await ctx.newPage()
  await page.setContent(`<style>
    @font-face { font-family: N; src: url(data:font/woff2;base64,${font.toString('base64')}); }
    html, body { margin: 0; width: 1200px; height: 630px; background: #121016; }
    body { display: grid; justify-items: center; align-content: center; gap: 6px; }
    img { width: 880px; height: 495px; border-radius: 28px; }
    b { font: 900 76px/1 N; letter-spacing: -.03em; color: #fbf4e6; }
  </style><img src="data:image/webp;base64,${poster.toString('base64')}"><b>tomi</b>`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(STATIC, 'og.png') })
  await ctx.close()
  console.log('static/og.png, static/favicon.png, static/apple-touch-icon.png, assets/brand.png')
}

fs.mkdirSync(OUT, { recursive: true })
try {
  if (!ONLY || ONLY === 'hero') await hero()
  if (!ONLY || ONLY === 'stills') for (const s of PLAN.stills) if (!IDS || IDS.includes(s.id)) await still(s)
  if (!ONLY || ONLY === 'icons') await icons()
} finally {
  await browser.close()
}
