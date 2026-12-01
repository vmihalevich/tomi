// One page per platform: how to put Tomi on that device, what you get once it is there,
// and a form to be told if a native client ever arrives.
//
// The section this page used to open with was headed "Where it actually stands" and read
// "Not 'coming soon'. Not started, in any sense that would produce a file." True, and a
// strange thing to say to somebody who came here to install something. It is gone. What
// replaced it is the install block — which was already the useful half of the page — and
// a short list of what running Tomi on this device is actually like.
//
// Nothing dishonest was gained by the swap. There is still no store badge on this page
// and no download button, because there is still nothing to download; the notify form at
// the bottom says as plainly as the old section did that a native client is not out yet,
// and it does something for the reader besides.
//
// The install block is the only thing on this site that is a sequence, so it is the only
// thing numbered. The steps sit beside a picture of the device with the one control they
// ask for lit and everything else on it unlit — because "tap Share" is a sentence you can
// only follow if you already know which of the five icons that is.
//
// That picture is a diagram, not a screenshot. A screen grab of somebody else's browser
// dates the moment that browser ships a redesign, and cannot say which version it was
// taken from; an outline with one cell lit stays true for longer. The device at the top of
// the page is the other kind of picture: a still captured from the app itself.
import { notifyForm, siblingPlatforms, still } from './parts.mjs'

// Each platform's devices wear their own shell colour, so the four pages are told apart
// at a glance and the colour follows the visitor from the overview card.
const SHELL = { ios: 'coral', android: 'sage', windows: 'butter', mac: 'lilac' }

export function platformPage(ctx, key) {
  const { t, T, TA, urls, demo, art } = ctx
  const p = t.platforms[key]

  const intro = `<section class="page-head">
  <div class="head">
    <p class="eyebrow"><a href="${TA(urls.download)}">${T(t.download.eyebrow)}</a> <span aria-hidden="true">/</span> ${T(p.name)}</p>
    <h1>${T(p.headline)} <em>${T(p.headlineTail)}</em></h1>
    <p class="lede">${T(p.lede)}</p>
  </div>
  <div class="page-art">
    <div class="shell shell-art" data-shell="${SHELL[key]}" aria-hidden="true">
      <div class="bezel"><figure class="panel screen">${still(demo.platform[key], { cls: 'shot', lazy: false })}</figure></div>
    </div>
  </div>
</section>`

  const install = `<section class="slab slab-butter install" aria-labelledby="install-h">
  <div class="slab-in">
  <div class="install-head">
    <p class="eyebrow">${T(p.installLabel)}</p>
    <h2 id="install-h">${T(p.installTitle)}</h2>
    <p class="lede">${T(p.installLede)}</p>
  </div>
  <div class="install-art shell" data-shell="${SHELL[key]}"><div class="art-screen">${art.platform[key](ctx.F(p.stepsAlt))}</div></div>
  <div class="install-steps">
    <ol class="steps">
${p.steps.map((s) => `      <li>${T(s)}</li>`).join('\n')}
    </ol>
    <p class="small">${T(p.installNote)}</p>
    <p class="ctas">
      <a class="btn btn-ink" href="${TA(urls.app)}">${T(t.download.webCta)}</a>
    </p>
  </div>
  </div>
</section>`

  const get = `<section class="plain get" aria-labelledby="get-h">
  <div class="split">
  <div>
    <p class="eyebrow">${T(p.getLabel)}</p>
    <h2 id="get-h">${T(p.getTitle)}</h2>
  </div>
  <div>
    <ul class="points">
${p.getPoints.map((item) => `      <li>${T(item)}</li>`).join('\n')}
    </ul>
  </div>
  </div>
</section>`

  return {
    title: p.title,
    description: p.description,
    main: [intro, install, get, notifyForm(ctx, key), siblingPlatforms(ctx, key)].join('\n'),
  }
}
