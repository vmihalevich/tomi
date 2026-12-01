// The machine-readable half of every page: one JSON-LD `@graph` per document.
//
// The same rule the rest of this folder runs on applies here twice over, because a
// crawler cannot see the page to check: EVERY VALUE IN THE GRAPH IS A STRING THE PAGE
// ALREADY SAYS, or a number read out of the app's own data. Nothing is written for the
// machines alone — a description here that the visible copy does not back up is a claim
// nobody would ever notice was wrong.
//
// Three things this file will not emit, and the reasons are not stylistic:
//
//   `aggregateRating` / `review` — nobody has rated Tomi. A rating in the markup is a
//     rich-result violation and, more to the point, a lie told to a search engine.
//   `downloadUrl` / `installUrl` / any store id — there is no file to install anywhere.
//     The whole site is built around saying so; the graph does not get to disagree.
//
// `@id` conventions match the rest of the estate: entities that belong to a page hang
// off that page's own URL as fragments (`#page`, `#breadcrumbs`), entities that belong to
// one localized copy of the site hang off that copy's root (`#website`, `#app`), and the
// author is the one `@id` shared across every project — https://mihalevich.dev/#person,
// the same node labs and Idea to Life point at.

/** the page's own node, plus what it is part of and what it is about */
function webPage(ctx, ids) {
  const { canonical, title, description, inLanguage, modified, F, author, og, t } = ctx
  return {
    '@type': 'WebPage',
    '@id': ids.page,
    url: canonical,
    name: F(title),
    description: F(description),
    inLanguage,
    // Stamped from the newest source that feeds this page, the same value its <url>
    // in sitemap.xml carries — so the two can never tell a crawler different stories.
    dateModified: modified,
    isPartOf: { '@id': ids.website },
    author: { '@id': author.id },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: og.url,
      width: og.width,
      height: og.height,
      // The same sentence the page's og:image:alt carries, in the page's own language.
      caption: F(t.meta.imageAlt),
    },
  }
}

/**
 * The application itself.
 *
 * `operatingSystem: 'Any'` is the honest answer and not a hedge: Tomi is a page, it runs
 * wherever a current browser runs, and the four native clients that would justify naming
 * an OS do not exist. The single offer at price 0 is how schema.org says "free".
 */
function application(ctx, ids) {
  const { t, F, site, appPath, appLocales, author, og, siteName } = ctx
  return {
    '@type': ['SoftwareApplication', 'WebApplication'],
    '@id': ids.app,
    name: siteName,
    description: F(t.home.description),
    url: ids.home,
    image: og.url,
    applicationCategory: 'CommunicationApplication',
    applicationSubCategory: 'AI companion',
    operatingSystem: 'Any',
    browserRequirements: 'Requires a current browser with JavaScript enabled',
    isAccessibleForFree: true,
    // The roster the app exports, not the twelve this site is written in — the two sets
    // are different on purpose and the app's is the one that answers "can I use it in".
    availableLanguage: appLocales,
    featureList: t.home.features.map((f) => F(f.title)),
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url: site + appPath,
    },
    author: { '@id': author.id },
    isPartOf: { '@id': ids.website },
  }
}

/** one node per localized copy of the site, which is what `inLanguage` is describing */
function webSite(ctx, ids) {
  const { t, F, inLanguage, author, siteName } = ctx
  return {
    '@type': 'WebSite',
    '@id': ids.website,
    name: siteName,
    url: ids.home,
    description: F(t.home.description),
    inLanguage,
    isAccessibleForFree: true,
    author: { '@id': author.id },
    publisher: { '@id': author.id },
  }
}

/**
 * The trail, and only where there is one.
 *
 * It restates the eyebrow the platform pages already show — "Platforms / iOS" — rather
 * than inventing a hierarchy: site → platforms → one platform is the structure the URLs
 * and the links both have. The landing is the root and gets no trail of its own.
 */
function breadcrumbs(ctx, ids) {
  const { t, F, page, site, urls, canonical, siteName } = ctx
  if (page.kind === 'home') return null
  const trail = [
    { name: siteName, item: ids.home },
    { name: F(t.download.eyebrow), item: site + urls.download },
  ]
  if (page.kind === 'platform') trail.push({ name: F(t.platforms[page.platform].name), item: canonical })
  return {
    '@type': 'BreadcrumbList',
    '@id': ids.breadcrumbs,
    itemListElement: trail.map((step, i) => ({
      '@type': 'ListItem', position: i + 1, name: step.name, item: step.item,
    })),
  }
}

/**
 * The landing page's questions, and only its questions.
 *
 * The one rule this node has to keep is that every string in it is ALREADY ON THE PAGE,
 * word for word: it reads `home.faq`, which is the same array `templates/home.mjs`
 * renders into the visible <details> list. There is no second copy to drift, and a
 * question answered here and nowhere on the page is exactly the mismatch this format is
 * policed for. It is emitted for the landing alone — the platform pages carry no FAQ, and
 * repeating one under four other URLs is the same claim made five times.
 */
function faqPage(ctx, ids) {
  const { t, F, page, inLanguage } = ctx
  if (page.kind !== 'home' || !t.home.faq?.length) return null
  return {
    '@type': 'FAQPage',
    '@id': ids.faq,
    inLanguage,
    isPartOf: { '@id': ids.page },
    mainEntity: t.home.faq.map((qa) => ({
      '@type': 'Question',
      name: F(qa.q),
      acceptedAnswer: { '@type': 'Answer', text: F(qa.a) },
    })),
  }
}

export function graph(ctx) {
  const { site, urls, canonical, author, page } = ctx
  const home = site + urls.home
  const ids = {
    home,
    website: `${home}#website`,
    app: `${home}#app`,
    page: `${canonical}#page`,
    breadcrumbs: `${canonical}#breadcrumbs`,
    faq: `${canonical}#faq`,
  }

  const crumbs = breadcrumbs(ctx, ids)
  const faq = faqPage(ctx, ids)
  const self = webPage(ctx, ids)
  // The landing is about the application; every other page is about it too, but its own
  // subject is that platform's status, so the link is `about` rather than `mainEntity`.
  self[page.kind === 'home' ? 'mainEntity' : 'about'] = { '@id': ids.app }
  if (crumbs) self.breadcrumb = { '@id': ids.breadcrumbs }

  return {
    '@context': 'https://schema.org',
    '@graph': [
      webSite(ctx, ids),
      self,
      ...(crumbs ? [crumbs] : []),
      ...(faq ? [faq] : []),
      application(ctx, ids),
      { '@type': 'Person', '@id': author.id, name: author.name, url: author.url },
    ],
  }
}

/**
 * Serialize for a <script> body.
 *
 * Every `<` leaves as its escape, so a `</script>` inside a translated string cannot end
 * the element early — still the same JSON to a parser, no longer a way out of the block.
 * The JSON.parse is the point of the function: a graph with a trailing comma or a stray
 * NaN fails silently in the wild, where nothing is checking, so it fails loudly here.
 */
export function serializeGraph(g) {
  const json = JSON.stringify(g, null, 2)
  JSON.parse(json)
  return json.replace(/</g, '\\u003c')
}

/** the whole <script> element, ready to drop into the head */
export function schemaScript(ctx) {
  return `<script type="application/ld+json">\n${serializeGraph(graph(ctx))}\n</script>`
}
