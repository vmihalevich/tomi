// The landing page.
//
// The order is an argument, and the argument is not "here are our features". It is: you
// are looking at something alive (the face, recorded from the app, before a word of copy is
// spent on it) → it is bigger than it looks → it has a life of its own when you are not
// there → it remembers you and hands you the notes → you can dress it up → it does things
// besides talk, and trains your reading → it takes three steps → the questions someone
// actually asks → open it.
//
// The look is a pocket toy: the recording plays in a matte device with two keys, and each
// section after it is a slab of one flat colour. Every face on the page is a capture of the
// real app (see demo.json); none is drawn here.
//
// Catalogue keys (HAPPY, NEON, CAT) are English in every language, so each carries
// lang="en": the stylesheet changes their case, and Turkish casing would turn I into ı.
import { sectionHead, sticker, still } from './parts.mjs'
import { memoryFigure } from './art.mjs'

export function homePage(ctx) {
  const { t, T, TA, urls, demo, art, shells, ticker, reading } = ctx
  const h = t.home
  const st = demo.stickers
  const hero = demo.hero
  const first = hero.themes[0]

  // ---- 1. the hero: the product, running, before any claim about it -------------
  //
  // The headline arrives in two pieces. The second one is marked, and it is a separate
  // key rather than a marker inside the first because twelve translators put the
  // emphasis of a sentence in twelve different places.
  //
  // The screen is a recording of the app: one loop of `expressions` at `ms` each, one
  // file per palette. assets/toy.js starts it only while it is on screen and motion is
  // allowed, so the markup carries no autoplay: without a script, or under reduced motion,
  // the poster is the face. The keys, chips and swatches stay disabled until toy.js wires
  // them to seek the loop (A, a chip) or swap the palette's file (B, a swatch).
  const sectionHero = `<section class="hero" data-demo-stage>
  <div class="hero-copy">
    <p class="tape">${T(h.eyebrow)}</p>
    <h1>${T(h.headline)} <em>${T(h.headlineTail)}</em></h1>
    <p class="lede">${T(h.lede)}</p>
    <p class="ctas">
      <a class="btn btn-ink" href="${TA(urls.app)}">${T(h.ctaApp)}</a>
      <a class="btn btn-soft" href="${TA(urls.download)}">${T(h.ctaDownload)}</a>
    </p>
    <p class="note">${T(h.ctaNote)}</p>
    <ul class="spec" aria-label="${TA(h.statsNote)}">
${h.stats.map((s) => `      <li><b>${T(s.value)}</b><span>${T(s.label)}</span></li>`).join('\n')}
    </ul>
    <p class="spec-note">${T(h.statsNote)}</p>
  </div>

  <div class="stage">
    <div class="toy-wrap">
      ${sticker(ctx, st.hero[0], 'st-1', false)}
      ${sticker(ctx, st.hero[1], 'st-2', false)}
      <div class="toy">
        <div class="shell" data-shell="peach">
          <span class="loop" aria-hidden="true"></span>
          <div class="bezel">
            <figure class="panel screen" role="img" aria-label="${TA(h.faceAlt)}">
              <video class="demo" data-demo data-ms="${hero.ms}" aria-hidden="true" muted loop playsinline disablepictureinpicture
                     preload="metadata" width="${hero.width}" height="${hero.height}" poster="${first.poster}" src="${first.video}"></video>
              <span class="screen-glow" aria-hidden="true"></span>
            </figure>
          </div>
          <div class="deck">
            <span class="grille" aria-hidden="true"></span>
            <span class="lcd"><span class="led" aria-hidden="true"></span><span class="lcd-read" lang="en" data-demo-readout>${hero.expressions[0]}</span></span>
            <div class="ab">
              <button class="key key-b" type="button" data-act="theme" aria-label="${TA(h.keyColourLabel)}" disabled>B</button>
              <button class="key key-a" type="button" data-act="pose" aria-label="${TA(h.keyFaceLabel)}" disabled>A</button>
              <small aria-hidden="true">${T(h.keyColour)}</small><small aria-hidden="true">${T(h.keyFace)}</small>
            </div>
          </div>
          <button class="select" type="button" data-act="shell" aria-label="${TA(h.shellKeyLabel)}" disabled>${T(h.shellKey)}</button>
          ${sticker(ctx, st.hero[2], 'st-shell', false)}
        </div>
      </div>
      <div class="ground" aria-hidden="true"></div>
    </div>

    <div class="controls">
      <div>
        <p class="ctl-label">${T(h.stageChips)}</p>
        <ul class="chips">
${hero.expressions.map((n, i) => `          <li><button class="chip chip-${n}${i === 0 ? ' is-on' : ''}" type="button" data-cue="${i}" aria-pressed="${i === 0}" disabled><i aria-hidden="true"></i><span class="key" lang="en">${n}</span></button></li>`).join('\n')}
        </ul>
      </div>
      <div>
        <p class="ctl-label">${T(h.stageThemes)}</p>
        <ul class="swatches">
${hero.themes.map((th, i) => `          <li><button class="sw sw-${th.name}${i === 0 ? ' is-on' : ''}" type="button" data-video="${th.video}" data-poster="${th.poster}" aria-pressed="${i === 0}" disabled><span class="sw-dot" aria-hidden="true"></span><span class="sr-only" lang="en">${th.name}</span></button></li>`).join('\n')}
        </ul>
      </div>
      <p class="hero-cap">${T(h.faceCaption)}</p>
    </div>
  </div>
</section>`

  // ---- 2. the ticker ------------------------------------------------------------
  //
  // The list is names out of the catalogue and nothing else, which is why it is not in
  // content/: EYEROLL is EYEROLL in all twelve. It is printed twice because a marquee
  // that loops by translating half its own width needs the second copy to have anything
  // to show while the first one leaves.
  const strip = ticker
    .map((n, i) => `<span class="tick${i % 3 === 0 ? ' is-lit' : ''}" lang="en">${n}</span>`)
    .join('<i class="tick-dot" aria-hidden="true"></i>')
  const tickerBand = `<aside class="ticker" aria-label="${TA(h.tickerLabel)}">
  <div class="ticker-tape">
    <div class="ticker-run" aria-hidden="true">
      <div class="ticker-lane">${strip}</div>
      <div class="ticker-lane">${strip}</div>
    </div>
  </div>
</aside>`

  // ---- 3. living mode: the section that sells the feeling ------------------------
  //
  // Each scene is a little device of its own, in one of the shell colours, holding a
  // still of the app in the middle of that act, prop and all.
  const SCENE_SHELLS = ['peach', 'sage', 'lilac', 'ink']
  const alive = `<section class="slab slab-butter alive" aria-labelledby="alive-h">
  <div class="slab-in">
  <div class="alive-copy">
${sectionHead(ctx, { id: 'alive-h', label: h.aliveLabel, title: h.aliveTitle, tail: h.aliveTitleTail, lede: h.aliveLede })}
    <ul class="points">
${h.alivePoints.map((p) => `      <li>${T(p)}</li>`).join('\n')}
    </ul>
  </div>
  <ul class="scenes">
${demo.scenes.map((s, i) => `    <li class="scene">
      <figure class="mini" data-shell="${SCENE_SHELLS[i % SCENE_SHELLS.length]}">
        <span class="mini-screen">${still(s, { cls: 'shot' })}</span>
        <figcaption>
          <span class="scene-n">${T(h.aliveScenes[i].label)}</span>
          <span class="scene-c">${T(h.aliveScenes[i].cap)}</span>
        </figcaption>
      </figure>
    </li>`).join('\n')}
  </ul>
  </div>
</section>`

  // ---- 4. memory: the one claim the category does not make ----------------------
  const memory = `<section class="slab slab-peach memory" aria-labelledby="memory-h">
  <div class="slab-in">
${memoryFigure(ctx, sticker(ctx, st.memory, 'st-m'))}
  <div class="memory-copy">
${sectionHead(ctx, { id: 'memory-h', label: h.memoryLabel, title: h.memoryTitle, tail: h.memoryTitleTail, lede: h.memoryLede })}
    <ul class="points">
${h.memoryPoints.map((p) => `      <li>${T(p)}</li>`).join('\n')}
    </ul>
  </div>
  </div>
</section>`

  // ---- 5. dress it up -----------------------------------------------------------
  //
  // A palette swaps the still on the little device for a capture of the app in that
  // palette (toy.js; the first is in the markup, the rest load on a tap). Three shells are
  // shown captured too, and the rest are named the way the app names them.
  const look0 = demo.looks[0]
  const looks = `<section class="slab slab-lilac looks" data-looks aria-labelledby="looks-h">
  <div class="slab-in">
  <div class="looks-head">
${sectionHead(ctx, { id: 'looks-h', label: h.looksLabel, title: h.looksTitle, tail: h.looksTitleTail, lede: h.looksLede })}
  </div>

  <div class="looks-body">
    <div class="looks-side">
      <div class="shell shell-sm" data-shell="ink">
        <div class="bezel">
          <figure class="panel screen">${still(look0, { cls: 'shot', attrs: ' data-look-shot' })}</figure>
        </div>
        <p class="lcd lcd-sm"><span class="led" aria-hidden="true"></span><span class="lcd-read" lang="en" data-look-readout>${look0.name}</span></p>
      </div>
      <div class="palette">
        <p class="ctl-label">${T(h.looksThemes)}</p>
        <ul class="theme-row">
${demo.looks.map((l, i) => `          <li><button class="sw sw-${l.name}${i === 0 ? ' is-on' : ''}" type="button" data-look="${l.src}" data-name="${l.name}" aria-pressed="${i === 0}" disabled><span class="sw-dot" aria-hidden="true"></span><span class="sw-n" lang="en">${l.name}</span></button></li>`).join('\n')}
        </ul>
        <p class="rail-note">${T(h.looksThemesNote)}</p>
      </div>
    </div>

    <div class="shells">
      <p class="ctl-label">${T(h.looksShells)}</p>
      <ul class="shell-shots">
${demo.shells.map((sh) => `        <li><figure class="shell-shot">${still(sh, { cls: 'shot' })}<figcaption class="key" lang="en">${sh.name}</figcaption></figure></li>`).join('\n')}
      </ul>
${shells.map((g) => `      <div class="shell-group">
        <p class="shell-group-n key" lang="en">${g.label}</p>
        <ul class="shell-row">
${g.names.map((n) => `          <li class="tag key" lang="en">${n}</li>`).join('\n')}
        </ul>
      </div>`).join('\n')}
      <p class="small">${T(h.looksShellsNote)}</p>
    </div>
  </div>
  </div>
</section>`

  // ---- 6. the three things it does that are not talking -------------------------
  //
  // The icons are positional because their labels are translated, so there is nothing
  // language-independent to key them on. A
  // positional lookup silently prints "undefined" the day someone adds a fourth feature,
  // so it says so instead.
  const FEATURE_ICONS = ['voice', 'controls', 'company']
  if (h.features.length !== FEATURE_ICONS.length) {
    throw new Error(
      `home.features has ${h.features.length} entries and there are ${FEATURE_ICONS.length} icons for them. `
      + 'Add the matching icon to ICONS in build.mjs and to FEATURE_ICONS here, in the same order.',
    )
  }
  const FEATURE_SHELLS = ['coral', 'sage', 'butter']

  const does = `<section class="plain does" aria-labelledby="does-h">
${sectionHead(ctx, { id: 'does-h', label: h.doesLabel, title: h.doesTitle, tail: h.doesTitleTail })}
  <div class="feat-grid">
${h.features.map((f, i) => `    <article class="feat">
      <span class="feat-ico" data-shell="${FEATURE_SHELLS[i]}">${art.icons[FEATURE_ICONS[i]]}</span>
      <p class="feat-label">${T(f.label)}</p>
      <h3>${T(f.title)}</h3>
      <p>${T(f.body)}</p>
    </article>`).join('\n')}
  </div>
  <p class="small does-note">${T(h.doesNote)}</p>
</section>`

  // ---- 7. the reading trainer ----------------------------------------------------
  //
  // One screen, two of the trainer's views: word by word, and a highlight moving through
  // the line. Without a script the screen holds the first word and the line shows the
  // fourth chunk lit; assets/toy.js runs the words at the pace on the LCD, only while the
  // gadget is on screen. Chinese and Japanese chunks are joined without spaces.
  const joiner = ctx.lang === 'ja' || ctx.lang === 'zh' ? '' : ' '
  const chunks = h.readingSample.map((w, i) => `<span${i === 3 ? ' class="on"' : ''}>${T(w)}</span>`)
  const lcdWpm = `${reading.before ? `<span>${T(reading.before)}</span> ` : ''}<b>${reading.wpm}</b>${reading.after ? ` <span>${T(reading.after)}</span>` : ''}`
  const readingSec = `<section class="slab slab-sage reading" aria-labelledby="reading-h">
  <div class="slab-in">
  <div class="reading-copy">
${sectionHead(ctx, { id: 'reading-h', label: h.readingLabel, title: h.readingTitle, tail: h.readingTitleTail, lede: h.readingLede })}
    <ul class="points">
${h.readingPoints.map((p) => `      <li>${T(p)}</li>`).join('\n')}
    </ul>
    <p class="small">${T(h.readingNote)}</p>
  </div>
  <div class="reader" data-reader data-wpm="${reading.wpm}">
    <div class="gadget shell" data-shell="butter">
      <div class="g-screen" data-screen aria-hidden="true">
        <p class="rsvp" data-word>${T(h.readingSample[0])}</p>
        <p class="hl" data-line>${chunks.join(joiner)}</p>
      </div>
      <div class="g-deck">
        <div class="seg needs-js" role="group" aria-label="${TA(h.readingModesLabel)}">
          <button type="button" aria-pressed="true" data-mode="word">${T(h.readingModeWord)}</button>
          <button type="button" aria-pressed="false" data-mode="line">${T(h.readingModeLine)}</button>
        </div>
        <p class="g-mode no-js">${T(h.readingModeWord)}</p>
        <p class="g-lcd">${lcdWpm}</p>
      </div>
    </div>
    <div class="quiz">
      <p class="quiz-q">${T(h.readingQuestion)}</p>
      <ul data-right="${TA(h.readingRight)}" data-wrong="${TA(h.readingWrong)}">
${h.readingOptions.map((o, i) => `        <li><button type="button" class="opt"${i === 1 ? ' data-right' : ''} disabled>${T(o)}<span class="verdict"></span></button></li>`).join('\n')}
      </ul>
    </div>
  </div>
  </div>
</section>`

  // ---- 8. three steps, and the first one is a link -------------------------------
  const STEP_KEYS = ['butter', 'sage', 'coral']
  const steps = `<section class="plain how" aria-labelledby="steps-h">
${sectionHead(ctx, { id: 'steps-h', label: h.stepsLabel, title: h.stepsTitle, tail: h.stepsTitleTail })}
  <ol class="how-row">
${h.steps.map((s, i) => `    <li class="how-step">
      <p class="how-n" data-key="${STEP_KEYS[i % STEP_KEYS.length]}">${T(s.n)}</p>
      <h3>${T(s.title)}</h3>
      <p class="how-b">${T(s.body)}</p>
    </li>`).join('\n')}
  </ol>
</section>`

  // ---- 9. the questions, answered so one line can be lifted out of the page ------
  const faq = `<section class="plain faq" aria-labelledby="faq-h">
${sectionHead(ctx, { id: 'faq-h', label: h.faqLabel, title: h.faqTitle, lede: h.faqLede })}
  <div class="qa">
${h.faq.map((qa, i) => `    <details class="q"${i === 0 ? ' open' : ''}>
      <summary><span>${T(qa.q)}</span></summary>
      <p>${T(qa.a)}</p>
    </details>`).join('\n')}
  </div>
</section>`

  const close = `<section class="close">
  <div class="st-row" role="img" aria-label="${TA(h.stickersAlt)}">
${st.close.map((n, i) => `    ${sticker(ctx, n, `st-c${i}`)}`).join('\n')}
  </div>
  <h2>${T(h.closeTitle)} <em>${T(h.closeTitleTail)}</em></h2>
  <p class="lede">${T(h.closeLede)}</p>
  <p class="ctas">
    <a class="btn btn-butter" href="${TA(urls.app)}">${T(h.ctaApp)}</a>
    <a class="btn btn-ghost" href="${TA(urls.download)}">${T(h.ctaDownload)}</a>
  </p>
  <p class="note">${T(h.closeNote)}</p>
</section>`

  return {
    title: t.home.title,
    description: t.home.description,
    main: [sectionHero, tickerBand, alive, memory, looks, does, readingSec, steps, faq, close].join('\n'),
  }
}
