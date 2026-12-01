/*
 * The landing page's toy parts: the recorded hero loop and the keys that steer it, the
 * palette stills in the looks section, the loops that must sleep when nobody can see them,
 * and the reading demo.
 *
 * The hero video is one loop of expressions at a fixed beat (data-ms), one file per screen
 * palette, all cut to the same length. So an expression is a time in the loop and a palette
 * is a file: A and the chips seek, B and the swatches swap the file at the same moment.
 * It plays only while on screen on a visible tab, and never under reduced motion, where the
 * poster stays and a press lands on the settled face instead of the start of the move.
 */
;(function () {
  'use strict'

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  var hasIO = 'IntersectionObserver' in window

  /** toggle .is-paused on `el` while `target` is off screen or the tab is hidden */
  function sleepWhenHidden(el, target) {
    var seen = true
    var sync = function () { el.classList.toggle('is-paused', !seen || document.hidden) }
    if (hasIO) {
      new IntersectionObserver(function (es) {
        seen = es[es.length - 1].isIntersecting
        sync()
      }).observe(target || el)
    }
    document.addEventListener('visibilitychange', sync)
  }

  function enable(list) {
    for (var i = 0; i < list.length; i++) list[i].disabled = false
  }

  function press(list, on) {
    for (var i = 0; i < list.length; i++) {
      list[i].classList.toggle('is-on', list[i] === on)
      list[i].setAttribute('aria-pressed', String(list[i] === on))
    }
  }

  function demo() {
    var stage = document.querySelector('[data-demo-stage]')
    if (!stage) return
    var video = stage.querySelector('[data-demo]')
    var shell = stage.querySelector('.shell')
    var readout = stage.querySelector('[data-demo-readout]')
    var chips = stage.querySelectorAll('[data-cue]')
    var swatches = stage.querySelectorAll('[data-video]')
    var beat = Number(video.getAttribute('data-ms')) / 1000
    var SHELLS = ['peach', 'butter', 'sage', 'ink']
    var seen = !hasIO
    var cue = 0

    function sync() {
      if (seen && !document.hidden && !reduced) {
        var p = video.play()
        // a browser that refuses autoplay (iOS low-power mode) keeps the poster, which is fine
        if (p && p.catch) p.catch(function () {})
      } else {
        video.pause()
      }
    }

    function show(i) {
      cue = i
      press(chips, chips[i])
      readout.textContent = chips[i].textContent
      stage.style.setProperty('--glow', getComputedStyle(chips[i]).getPropertyValue('--c'))
    }

    function at(i) { return (i + (reduced ? 0.9 : 0)) * beat }

    function whenReady(fn) {
      if (video.readyState >= 1) fn()
      else video.addEventListener('loadedmetadata', function once() {
        video.removeEventListener('loadedmetadata', once)
        fn()
      })
    }

    function seek(i) {
      show(i)
      whenReady(function () { video.currentTime = at(i) })
    }

    function palette(b) {
      if (b.classList.contains('is-on')) return
      press(swatches, b)
      var t = reduced ? at(cue) : video.currentTime
      video.poster = b.getAttribute('data-poster')
      video.src = b.getAttribute('data-video')
      whenReady(function () {
        video.currentTime = t
        sync()
      })
    }

    function nextSwatch() {
      for (var i = 0; i < swatches.length; i++) {
        if (swatches[i].classList.contains('is-on')) return swatches[(i + 1) % swatches.length]
      }
      return swatches[0]
    }

    video.addEventListener('timeupdate', function () {
      var i = Math.floor(video.currentTime / beat) % chips.length
      if (i !== cue) show(i)
    })

    stage.addEventListener('click', function (e) {
      var b = e.target.closest('button')
      if (!b || b.disabled) return
      if (b.hasAttribute('data-cue')) seek(Number(b.getAttribute('data-cue')))
      else if (b.hasAttribute('data-video')) palette(b)
      else if (b.getAttribute('data-act') === 'pose') seek((cue + 1) % chips.length)
      else if (b.getAttribute('data-act') === 'theme') palette(nextSwatch())
      else if (b.getAttribute('data-act') === 'shell') {
        shell.setAttribute('data-shell', SHELLS[(SHELLS.indexOf(shell.getAttribute('data-shell')) + 1) % SHELLS.length])
      }
    })
    enable(stage.querySelectorAll('button[disabled]'))
    show(0)

    if (hasIO) {
      new IntersectionObserver(function (es) {
        seen = es[es.length - 1].isIntersecting
        sync()
      }).observe(video)
    }
    document.addEventListener('visibilitychange', sync)
    sync()

    sleepWhenHidden(stage, stage.querySelector('.toy-wrap'))
  }

  function looks() {
    var sec = document.querySelector('[data-looks]')
    if (!sec) return
    var shot = sec.querySelector('[data-look-shot]')
    var readout = sec.querySelector('[data-look-readout]')
    var all = sec.querySelectorAll('[data-look]')
    sec.addEventListener('click', function (e) {
      var b = e.target.closest('[data-look]')
      if (!b) return
      press(all, b)
      shot.src = b.getAttribute('data-look')
      readout.textContent = b.getAttribute('data-name')
      sec.style.setProperty('--glow', getComputedStyle(b).getPropertyValue('--m'))
    })
    enable(all)
  }

  function ticker() {
    var band = document.querySelector('.ticker')
    if (band) sleepWhenHidden(band)
  }

  /** the letter the eye fixes on, about a third into the word, as the trainer marks it */
  function fixation(word) {
    var chars = Array.from(word)
    var core = chars.length
    while (core > 1 && /[.,!?;:…»"'”。、！？]/.test(chars[core - 1])) core--
    return Math.floor((core - 1) * 0.35)
  }

  function reading() {
    var reader = document.querySelector('[data-reader]')
    if (!reader) return
    var screen = reader.querySelector('[data-screen]')
    var wordEl = reader.querySelector('[data-word]')
    var spans = reader.querySelectorAll('[data-line] span')
    var words = Array.prototype.map.call(spans, function (s) { return s.textContent })
    var beat = 60000 / (Number(reader.getAttribute('data-wpm')) || 160)
    var idx = 0
    var timer = 0
    var seen = false

    function show() {
      var w = words[idx]
      var chars = Array.from(w)
      var f = fixation(w)
      var b = document.createElement('b')
      b.textContent = chars[f]
      wordEl.textContent = chars.slice(0, f).join('')
      wordEl.appendChild(b)
      wordEl.appendChild(document.createTextNode(chars.slice(f + 1).join('')))
      for (var i = 0; i < spans.length; i++) spans[i].classList.toggle('on', i === idx)
    }
    function tick() {
      timer = 0
      if (!seen || document.hidden) return
      idx = (idx + 1) % words.length
      show()
      var long = Array.from(words[idx]).length > 6
      timer = setTimeout(tick, idx === words.length - 1 ? beat * 2.4 : beat * (long ? 1.3 : 1))
    }
    function wake() { if (seen && !document.hidden && !timer) timer = setTimeout(tick, beat) }

    show()
    if (!reduced && hasIO) {
      new IntersectionObserver(function (es) {
        seen = es[es.length - 1].isIntersecting
        wake()
      }).observe(screen)
      document.addEventListener('visibilitychange', wake)
    }

    var seg = reader.querySelector('.seg')
    seg.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mode]')
      if (!b) return
      var modes = seg.querySelectorAll('[data-mode]')
      for (var i = 0; i < modes.length; i++) modes[i].setAttribute('aria-pressed', String(modes[i] === b))
      screen.classList.toggle('mode-line', b.getAttribute('data-mode') === 'line')
    })

    var list = reader.querySelector('.quiz ul')
    var opts = list.querySelectorAll('.opt')
    for (var j = 0; j < opts.length; j++) opts[j].disabled = false
    list.addEventListener('click', function (e) {
      var b = e.target.closest('.opt')
      if (!b) return
      var right = b.hasAttribute('data-right')
      b.classList.add(right ? 'ok' : 'no')
      b.querySelector('.verdict').textContent = list.getAttribute(right ? 'data-right' : 'data-wrong')
    })
  }

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn)
    else fn()
  }

  ready(function () {
    demo()
    looks()
    ticker()
    reading()
  })
})()
