// Pieces more than one page needs, plus the two escapers everything goes through.
//
// Nothing here reads a file or knows about languages: the page modules get everything
// through `ctx`, which is what keeps templates/ importable without build.mjs and
// build.mjs importable without templates/.

export const escapeHtml = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const escapeAttr = (s) => escapeHtml(s).replace(/"/g, '&quot;')

/**
 * A captured still from assets/demo, with its real pixel size so the box is reserved
 * before it arrives. Decorative unless `alt` is given: the caption beside it carries the
 * meaning.
 */
export function still(s, { cls = '', alt = '', lazy = true, attrs = '' } = {}) {
  return `<img${cls ? ` class="${cls}"` : ''} src="${s.src}" width="${s.w}" height="${s.h}" alt="${escapeAttr(alt)}"`
    + `${lazy ? ' loading="lazy"' : ''} decoding="async"${attrs}>`
}

/** a die-cut sticker cut from a capture; `cls` places and tilts it */
export function sticker(ctx, name, cls = '', lazy = true) {
  return `<span class="sticker${cls ? ` ${cls}` : ''}" aria-hidden="true">${still(ctx.demo.sticker(name), { cls: 'stk-face', lazy })}</span>`
}

/**
 * Section heading + lede, the one rhythm every block on the site keeps.
 *
 * `tail` is the last fragment of the heading and is printed lit. It arrives as its own
 * key rather than as a marker inside `title` because the emphasis of a sentence falls in
 * a different place in each of the twelve languages, and an inline convention in a JSON
 * string is a markup language nobody asked to maintain. A section with no tail simply
 * does not pass one.
 */
export function sectionHead({ T }, { label, title, tail, lede, id }) {
  return `<div class="head">
  ${label ? `<p class="eyebrow">${T(label)}</p>` : ''}
  <h2${id ? ` id="${id}"` : ''}>${T(title)}${tail ? ` <em>${T(tail)}</em>` : ''}</h2>
  ${lede ? `<p class="lede">${T(lede)}</p>` : ''}
</div>`
}

/**
 * The notify form — the honest stand-in for a download button.
 *
 * There is nothing to download on any platform, so this is what sits where a store
 * badge would go. It POSTs {email, platform} to /api/notify and reads 204 / 400 / 429;
 * assets/notify.js does the talking. Two details are deliberate:
 *
 *  - The form is hidden until the script marks the document as scripted, and a plain
 *    line of text stands in its place until then. A form that silently does nothing on
 *    submit is worse than no form.
 *  - The success message replaces the form. Nothing here ever says "saved" before the
 *    server has said 204.
 */
export function notifyForm(ctx, platform) {
  const { T, TA, t } = ctx
  const name = t.platforms[platform].name
  const id = `notify-${platform}`
  return `<section class="slab slab-peach notify" aria-labelledby="${id}-h">
  <div class="slab-in split">
  <div>
    <h2 class="notify-h" id="${id}-h">${T(t.notify.title, { platform: name })}</h2>
    <p class="notify-body">${T(t.notify.body)}</p>
  </div>
  <div>
  <p class="no-js">${T(t.notify.noJs)}</p>
  <form class="notify-form needs-js" data-platform="${TA(platform)}" novalidate>
    <div class="field">
      <label for="${id}-email">${T(t.notify.label)}</label>
      <input id="${id}-email" name="email" type="email" inputmode="email" autocomplete="email"
             spellcheck="false" required placeholder="${TA(t.notify.placeholder)}"
             aria-describedby="${id}-privacy">
    </div>
    <button class="btn btn-ink" type="submit" data-idle="${TA(t.notify.button)}" data-busy="${TA(t.notify.sending)}">${T(t.notify.button)}</button>
    <p class="notify-msg" role="status" aria-live="polite"
       data-ok="${TA(t.notify.ok)}"
       data-invalid="${TA(t.notify.errInvalid)}"
       data-rate="${TA(t.notify.errRate)}"
       data-error="${TA(t.notify.errGeneric)}"></p>
    <p class="notify-privacy" id="${id}-privacy">${T(t.notify.privacy)}</p>
  </form>
  </div>
  </div>
</section>`
}

/** the row of the other three platforms, so a wrong guess costs one click */
export function siblingPlatforms(ctx, current) {
  const { T, TA, t, urls, platforms } = ctx
  const items = platforms.filter((p) => p !== current).map((p) => (
    `<li><a href="${TA(urls.platform(p))}">${T(t.platforms[p].name)}</a></li>`
  )).join('')
  return `<nav class="siblings" aria-label="${TA(t.common.otherPlatforms)}">
  <p class="eyebrow">${T(t.common.otherPlatforms)}</p>
  <ul>${items}</ul>
</nav>`
}
