# Tomi v3 — frontend

*Русская версия: [README_ru.md](README_ru.md)*

The port of `face-grid-prototype.html` (2819 lines in a single file) onto Vite + TypeScript + modules.
There is deliberately no framework: 85% of the app is drawing on a canvas, the DOM here belongs to four panels only.

## Running it

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # tsc --noEmit + vite build
npm run typecheck
```

The backend comes up separately: `cd ../tomi-backend && npm run dev` (port 3580, CORS is already open).

## How it works

The frame pipeline is a single pass over four canvas layers:

```
src   ← the face, the scenes and the text are drawn here in logical 480×270 coordinates
  ↓     downsample into a cols×rows grid, measure the brightness of every cell
pix   ← cells redrawn as pixels (circle/square/rounded)
  ↓     glow, chromatic aberration, glitch, scanlines, noise, vignette
out   ← the visible canvas
txtL  ← crisp text on top of the grid (never pixelated)
```

Two pixelation paths: below 160 columns — a path call per cell (the pixel shapes only work
that way); from 160 up — a blit through `ImageData` (otherwise it is tens of thousands of
paths per frame).

The face is 17 springs per eye plus the mouth and the gaze. An emotion sets spring targets,
not frames; the transition falls out on its own. `morph` in the settings scales the stiffness.

## Structure

```
src/
  core/       engine: canvas layers, springs, grid, effects, layout, rAF loop
  face/       66 emotions, eye and mouth rendering, particles, props
  scenes/     registry: 7 widgets, 4 apps, 2 games, 5 screens
  ai/         client, response protocol, system prompt, applying settings
  ui/         chat, settings panel, debug CLI, typography, onboarding
  settings/   schema, storage, defaults
  memory/     local notes + sync with the server
  audio/      procedural sounds, TTS, speech recognition
  i18n/       15 languages, one file per language; en is the source of truth for the Dict type
  config/     themes, fonts, providers, personas
  platform/   battery and other browser APIs
  dev/        debug harnesses
```

The largest hand-written file is 430 lines (the debug CLI). It used to be 2819 in one.

## Checking the port

```
http://localhost:5173/?emocycle        # a run through all 66 emotions, 1.5 s each
http://localhost:5173/?emocycle=800    # faster
```

Space pauses, the arrows step by hand. `face-grid-prototype.html` (the reference) is opened
next to it and compared by eye. There are no automated tests for the facial animation — the
comparison is manual.

## Reviewing the whole inventory

Seven quick taps on the face reveal the debug CLI (or Alt+D once it is loaded). Its **CATALOG**
tab lists every emotion and rendition, act, overlay, widget, app, game, screen, self-activity,
sound, theme and head shell. Each row plays through the same doors the model uses (the face
arbiter at `ai` priority, `showScene`), so what you see is what a reply would get.

`←`/`→` step, `K` marks KEEP, `X` marks CUT, space replays, AUTO walks the list. `UNLOCK_ALL`
switches on every overlay family, acts, sounds and face feature, and switching it off restores
your settings. EXPORT downloads the marks as JSON — the list of what to delete.

## What changed against the prototype

**Provider keys no longer sit in the browser.** `useBackend: true` by default, requests go
through `/api/chat`, the keys live on the server only.

The consequence to be aware of: without signing in, chat does not work. By default the
prototype sent requests straight to `api.anthropic.com` with a key out of localStorage — that
was the hole. A new user now has two paths: sign in (then the keys are on the server), or turn
on `DEV_DIRECT_KEYS` in the debug CLI → AI. The second mode refuses to work anywhere but
localhost and keeps a warning on the screen. Speech output (TTS) still goes to the provider
directly and is therefore also available in dev mode only — there is no backend proxy for it
yet.

**Not a single external runtime dependency.** GSAP from npm, fourteen fonts through `@fontsource` —
all of it in the bundle. The app opens with no network.

**PWA.** The service worker caches the shell; `/api/*` is marked NetworkOnly — model responses
are never cached.

**Scenes instead of a chain of ifs.** There used to be 20 branches of
`if (scene === 'snake') … else if …` in the main loop. A scene is now an object with
`draw`/`enter`/`exit`/`tap` in a registry; adding a scene means adding a file, not editing the
loop.

**The model is confined to an allowlist.** `SETTABLE` in `ai/settings-apply.ts` lists what the
AI is entitled to change. Provider keys, the token and the backend address are not in there —
a model response cannot reroute the traffic or walk off with the account. Unknown emotions,
scenes and sounds are dropped in `ai/protocol.ts` instead of reaching the engine.

**i18n was rebuilt out of the rubble.** In the prototype the translations sat in a base object
plus seven patch batches `I18N_EXT2..7` applied through `Object.assign`. Now it is a file per
language, `en` defines the type — a missing key is caught by the compiler.

The data (translations, 66 emotions, themes) was ported by the `scripts/extract-data.mjs`
script: it executes the corresponding chunks of the prototype and prints typed modules.
One-shot, kept around for reproducibility.

## Not done yet

- The speech proxy in the backend (TTS currently works on localhost only).
- Automatic session summarization, memory search through pgvector.
- Social login, rate limiting, HTTPS on the backend.
