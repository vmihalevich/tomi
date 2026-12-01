// The one diagram with words in it.
//
// The other diagrams on this site are drawn in cells by build.mjs, but this one is
// built out of HTML boxes, and that is a deliberate split: a label inside an <svg> cannot
// wrap, and these labels are written twelve times over — the German for "kept, dated,
// still readable" is half as long again as the English. So SVG draws only what has no
// words in it — the action glyphs — and everything a translator touches can reflow.

/**
 * One fact, contradicted.
 *
 * The point the picture has to make is that the old fact is still there. So both labels
 * stay on the page: the old one struck through but legible, tagged as kept, and the new
 * one below it with the three things the memory screen lets you do to a line. The action
 * glyphs are drawn, not buttons — nothing on this page can edit a memory.
 */
export function memoryFigure(ctx, stickerHtml = '') {
  const { T, t } = ctx
  const d = t.home.memoryDiagram
  // where "now" and "current" are one word, the tag would only repeat the date label
  const sameWord = d.current.toLowerCase() === d.axisTo.toLowerCase()
  const glyph = (dPath) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${dPath}"/></svg>`
  return `<figure class="tapes">
  ${stickerHtml}
  <figcaption class="ctl-label">${T(d.title)}</figcaption>
  <div class="fact fact-old">
    <p class="fact-head"><span class="when">${T(d.axisFrom)}</span><span class="fact-tag">${T(d.kept)}</span></p>
    <p class="dymo dymo-old">${T(d.fact1)}</p>
    <p class="said">${T(d.said1)}</p>
  </div>

  <p class="supersede"><span class="arrow-glyph" aria-hidden="true"></span>${T(d.supersede)}</p>

  <div class="fact fact-new">
    <p class="fact-head"><span class="when">${T(d.axisTo)}</span>${sameWord ? '' : `<span class="fact-tag is-on">${T(d.current)}</span>`}
      <span class="acts" aria-hidden="true">${glyph('M9 3h6l-1 6 4 4H6l4-4zM12 13v8')}${glyph('M4 20h4L19 9l-4-4L4 16zM13 7l4 4')}${glyph('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13')}</span></p>
    <p class="dymo dymo-new">${T(d.fact2)}</p>
    <p class="said">${T(d.said2)}</p>
  </div>

  <p class="fig-note">${T(d.caption)}</p>
</figure>`
}
