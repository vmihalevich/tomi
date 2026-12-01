// The document shell every page shares: head, header, language switcher, footer.
//
// Two things here are load-bearing and easy to undo by accident.
//
// `<html lang>` always carries the language of the URL, because that is what the
// hreflang set promises a crawler. When the copy for that language has not been written
// yet the page still serves the English text, so the wrapper around it carries
// `lang="en"` — otherwise a screen reader announces English words in a Japanese voice.
// The notice that says so is in the page's own language.
//
// The language switcher is a <details>, not a <select>: it needs no JavaScript and is
// keyboard-operable out of the box.
import { escapeHtml, escapeAttr } from './parts.mjs'
import { schemaScript } from './schema.mjs'

// One sentence, in each of the ten languages still waiting for their copy. It lives here
// rather than in content/ because a finished translation deletes it, and a file that has
// to delete its own placeholder is a file that will forget to.
const NOT_TRANSLATED = {
  de: 'Diese Seite ist noch nicht auf Deutsch übersetzt. Der Text unten ist Englisch.',
  es: 'Esta página aún no está traducida al español. El texto de abajo está en inglés.',
  fr: "Cette page n'est pas encore traduite en français. Le texte ci-dessous est en anglais.",
  it: 'Questa pagina non è ancora tradotta in italiano. Il testo qui sotto è in inglese.',
  ja: 'このページはまだ日本語に翻訳されていません。以下の文章は英語です。',
  ko: '이 페이지는 아직 한국어로 번역되지 않았습니다. 아래 내용은 영어입니다.',
  pl: 'Ta strona nie została jeszcze przetłumaczona na polski. Poniższy tekst jest po angielsku.',
  tr: 'Bu sayfa henüz Türkçeye çevrilmedi. Aşağıdaki metin İngilizcedir.',
  uk: 'Цю сторінку ще не перекладено українською. Текст нижче — англійською.',
  zh: '本页面尚未翻译成中文。以下内容为英文。',
}

function head(ctx) {
  const {
    canonical, title, description, alternates, subset, og, ogLocale,
    ogAlternateLocales, author, t, TA, T,
  } = ctx
  const alts = alternates
    .map((a) => `<link rel="alternate" hreflang="${a.lang}" href="${escapeAttr(a.href)}">`)
    .join('\n')
  const xDefault = alternates.find((a) => a.lang === 'en')
  // og:locale wants a language_TERRITORY pair, not a bare code: Facebook, Slack and
  // Telegram all silently drop a bare language. The pairs are in build.mjs.
  const ogAlts = ogAlternateLocales
    .map((l) => `<meta property="og:locale:alternate" content="${l}">`)
    .join('\n')
  // The headline face and the text face, in the one subset this language mostly reads;
  // the rest arrive on demand through unicode-range. The CJK three have no bundled face.
  const preload = subset
    ? [`nunito-${subset}-900`, `golos-${subset}-400`]
      .map((f) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/fonts/${f}.woff2">`)
      .join('\n')
    : ''

  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${T(title)}</title>
<meta name="description" content="${TA(description)}">
<meta name="author" content="${escapeAttr(author.name)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#fbf4e6">
<link rel="canonical" href="${escapeAttr(canonical)}">
${alts}
<link rel="alternate" hreflang="x-default" href="${escapeAttr(xDefault.href)}">
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Tomi">
<meta property="og:locale" content="${escapeAttr(ogLocale)}">
${ogAlts}
<meta property="og:url" content="${escapeAttr(canonical)}">
<meta property="og:title" content="${TA(title)}">
<meta property="og:description" content="${TA(description)}">
<meta property="og:image" content="${escapeAttr(og.url)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${og.width}">
<meta property="og:image:height" content="${og.height}">
<meta property="og:image:alt" content="${TA(t.meta.imageAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:url" content="${escapeAttr(canonical)}">
<meta name="twitter:title" content="${TA(title)}">
<meta name="twitter:description" content="${TA(description)}">
<meta name="twitter:image" content="${escapeAttr(og.url)}">
<meta name="twitter:image:alt" content="${TA(t.meta.imageAlt)}">
${preload}
<link rel="stylesheet" href="/assets/site.css">
<script src="/assets/notify.js"></script>
<script src="/assets/reveal.js" defer></script>
${ctx.page.kind === 'home' ? '<script src="/assets/toy.js" defer></script>\n' : ''}${schemaScript(ctx)}`
}

function header(ctx) {
  const { lang, t, T, TA, urls, alternates, page } = ctx
  const langs = alternates.map((a) => {
    const current = a.lang === lang ? ' aria-current="true"' : ''
    return `<li><a href="${escapeAttr(a.href)}" hreflang="${a.lang}" lang="${a.lang}"${current}>${escapeHtml(a.name)}</a></li>`
  }).join('')
  const here = page.kind !== 'home' ? ' aria-current="page"' : ''
  const now = alternates.find((a) => a.lang === lang).name

  // The wordmark is the brand in Latin letters on every page; the mark beside it is the
  // app's own icon, the same one an installed Tomi gets. The localized name is in the copy.
  return `<header class="top">
  <a class="brand" href="${TA(urls.home)}">
    <span class="brand-key" aria-hidden="true"><img class="brand-face" src="/assets/brand.png" width="64" height="64" alt=""></span>
    <span class="brand-word" lang="en">tomi</span>
    <span class="brand-tag">${T(t.nav.tagline)}</span>
  </a>
  <nav class="top-nav" aria-label="${TA(t.nav.label)}">
    <a class="lnk" href="${TA(urls.download)}"${here}>${T(t.nav.download)}</a>
    <a class="btn btn-ink btn-sm" href="${TA(urls.app)}"><span class="cta-full">${T(t.nav.app)}</span><span class="cta-short" aria-hidden="true">${T(t.nav.appShort)}</span></a>
  </nav>
  <details class="lang">
    <summary><svg class="lang-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/></svg><span class="lang-now">${escapeHtml(now)}</span><span class="sr-only"> — ${T(t.nav.language)}</span></summary>
    <ul class="lang-menu">${langs}</ul>
  </details>
</header>`
}

function footer(ctx) {
  const { t, T, TA, urls, page } = ctx
  // On the landing page the footer is the bottom half of the dark closing slab.
  const joined = page.kind === 'home' ? ' is-joined' : ''
  return `<footer class="foot${joined}">
  <p class="foot-rule">${T(t.footer.note)}</p>
  <nav class="foot-nav" aria-label="${TA(t.nav.footerLabel)}">
    <a href="${TA(urls.home)}">${T(t.nav.home)}</a>
    <a href="${TA(urls.download)}">${T(t.nav.download)}</a>
    <a href="${TA(urls.app)}">${T(t.nav.app)}</a>
    <a href="https://mihalevich.dev" rel="me">mihalevich.dev</a>
  </nav>
  <p class="foot-made">${T(t.footer.made)}</p>
</footer>`
}

export function layout(ctx) {
  const { lang, untranslated, pixelDefs, T, t, page } = ctx
  const notice = untranslated && NOT_TRANSLATED[lang]
    ? `<p class="i18n-note" lang="${lang}">${escapeHtml(NOT_TRANSLATED[lang])}</p>`
    : ''
  const wrapLang = untranslated ? ' lang="en"' : ''

  return `<!doctype html>
<html lang="${lang}">
<head>
${head(ctx)}
</head>
<body class="page-${page.kind}">
${pixelDefs}
<div class="wrap"${wrapLang}>
<a class="skip" href="#main">${T(t.nav.skip)}</a>
${header(ctx)}
${notice}
<main id="main">
${ctx.main}
</main>
${footer(ctx)}
</div>
</body>
</html>
`
}
