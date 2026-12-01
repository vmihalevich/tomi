// The platform overview.
//
// This page used to be a status board: one green pill on the web app and four grey ones
// on the native clients, under a heading that said none of them had shipped. It was
// accurate and it was addressed to nobody — a person who wants Tomi on their phone is
// asking "how", not "what is the build status". So the page answers "how", four times,
// and the fact that there is no store listing is carried by what the page offers instead
// of by a pill saying so: install steps, and a form that will write once if a native
// client ever lands.
//
// The picture at the top is a still of the app itself in the device shell — the thing
// you would be installing, rather than a badge promising a listing that does not exist.
import { sectionHead, sticker, still } from './parts.mjs'

export function downloadPage(ctx) {
  const { t, T, TA, urls, platforms, demo } = ctx
  const d = t.download

  const intro = `<section class="page-head">
  <div class="head">
    <p class="tape">${T(d.eyebrow)}</p>
    <h1>${T(d.headline)} <em>${T(d.headlineTail)}</em></h1>
    <p class="lede">${T(d.lede)}</p>
    <p class="ctas">
      <a class="btn btn-ink" href="${TA(urls.app)}">${T(d.webCta)}</a>
    </p>
  </div>
  <div class="page-art">
    <div class="shell shell-art" data-shell="sage">
      <div class="bezel"><figure class="panel screen">${still(demo.download, { cls: 'shot', alt: ctx.F(d.deviceAlt), lazy: false })}</figure></div>
    </div>
    ${sticker(ctx, demo.stickers.download, 'st-art', false)}
  </div>
</section>`

  const web = `<section class="slab slab-sage web" aria-labelledby="web-h">
  <div class="slab-in split">
  <div>
    <p class="eyebrow">${T(d.webLabel)}</p>
    <h2 id="web-h">${T(d.webTitle)}</h2>
    <p class="lede">${T(d.webBody)}</p>
  </div>
  <div>
    <ul class="points">
${d.webPoints.map((p) => `      <li>${T(p)}</li>`).join('\n')}
    </ul>
    <p class="small">${T(d.webNote)}</p>
  </div>
  </div>
</section>`

  // The line under each platform's name is the gesture it takes — "Four taps in Safari."
  // It is the most useful thing the card can carry and it is also the honest one: a
  // platform whose answer is a browser gesture is a platform with no app in a store, and
  // saying "four taps" says that without spending a sentence on it.
  const CARD_SHELLS = ['coral', 'sage', 'butter', 'lilac']
  const cards = platforms.map((p, i) => {
    const pl = t.platforms[p]
    return `    <li><a class="card" data-shell="${CARD_SHELLS[i % CARD_SHELLS.length]}" href="${TA(urls.platform(p))}">
      <span class="card-name">${T(pl.name)}</span>
      <span class="card-short">${T(pl.short)}</span>
      <span class="card-go">${T(d.cardCta)}</span>
    </a></li>`
  }).join('\n')

  const pick = `<section class="plain native" aria-labelledby="native-h">
${sectionHead(ctx, { id: 'native-h', label: d.pickLabel, title: d.pickTitle, lede: d.pickLede })}
  <ul class="card-grid">
${cards}
  </ul>
  <p class="small pick-note">${T(d.pickNote)}</p>
</section>`

  return {
    title: d.title,
    description: d.description,
    main: [intro, web, pick].join('\n'),
  }
}
