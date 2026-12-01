/*
 * Gentle scroll reveals. Only blocks that start below the fold are hidden, and only once
 * this script is running, so a visitor with no script or with reduced motion never sees
 * anything held back. Siblings in one row arrive a beat apart; a sticker inside a block
 * wobbles once as it lands.
 */
;(function () {
  'use strict'

  if (!('IntersectionObserver' in window)) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  var SELECTOR = [
    'main > section > .head', '.slab-in > .head',
    '.alive-copy', '.memory-copy', '.reading-copy', '.looks-head', '.looks-body',
    '.scene', '.tapes', '.reader', '.feat', '.how-step', '.q',
    '.card-grid > li', '.install-art', '.install-steps', '.st-row',
    'main > section.close > h2', '.notify .slab-in',
  ].join(',')
  var STAGGER_MS = 70

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn)
    else fn()
  }

  ready(function () {
    var fold = window.innerHeight
    var nodes = Array.prototype.filter.call(document.querySelectorAll(SELECTOR), function (el) {
      return el.getBoundingClientRect().top > fold * 0.9
    })
    if (!nodes.length) return

    var io = new IntersectionObserver(function (entries) {
      var batch = entries.filter(function (e) { return e.isIntersecting })
      batch.forEach(function (e, i) {
        var el = e.target
        el.style.transitionDelay = Math.min(i, 5) * STAGGER_MS + 'ms'
        el.classList.add('is-in')
        // a sticker wobbles once, on the reveal of whatever it is stuck to
        Array.prototype.forEach.call(el.querySelectorAll('.sticker'), function (st) { st.classList.add('wob') })
        io.unobserve(el)
        // .rv replaces the element's own transitions (hover colours), so it leaves once done
        el.addEventListener('transitionend', function done(ev) {
          if (ev.target !== el || ev.propertyName !== 'opacity') return
          el.removeEventListener('transitionend', done)
          el.classList.remove('rv', 'is-in')
          el.style.transitionDelay = ''
        })
      })
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 })

    nodes.forEach(function (el) {
      el.classList.add('rv')
      io.observe(el)
    })
  })
})()
