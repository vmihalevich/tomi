/*
 * The notify form.
 *
 * It exists because there is nothing to download on any platform, so the form that says
 * "tell me when there is" has to actually work.
 *
 * Loaded from <head> without `defer` on purpose: the first thing it does is mark the
 * document as scripted, and that has to happen before first paint, or the "this form
 * needs JavaScript" line flashes on every page for every visitor who has it.
 *
 * The contract with tomi-backend:
 *
 *   POST /api/notify  { email, platform }
 *   204  saved — and saved the same way for an address that was already on the list
 *   400  malformed body
 *   429  rate limited
 *
 * The one rule: nothing here says the address was saved unless the server said 204.
 */
document.documentElement.classList.add('js')

;(function () {
  'use strict'

  var ENDPOINT = '/api/notify'
  var TIMEOUT_MS = 15000

  // Deliberately loose. The server decides what a valid address is; this only catches
  // the typo that would otherwise cost a round trip and come back as a red 400.
  var LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn)
    else fn()
  }

  function wire(form) {
    var input = form.querySelector('input[name="email"]')
    var button = form.querySelector('button[type="submit"]')
    var message = form.querySelector('.notify-msg')
    var platform = form.getAttribute('data-platform')
    var busy = false

    function say(kind) {
      message.textContent = message.getAttribute('data-' + kind) || ''
      message.classList.toggle('is-ok', kind === 'ok')
      message.classList.toggle('is-bad', kind !== 'ok')
    }

    function setBusy(state) {
      busy = state
      button.disabled = state
      button.textContent = button.getAttribute(state ? 'data-busy' : 'data-idle')
    }

    input.addEventListener('input', function () {
      input.removeAttribute('aria-invalid')
      if (message.textContent && !message.classList.contains('is-ok')) {
        message.textContent = ''
        message.classList.remove('is-bad')
      }
    })

    form.addEventListener('submit', function (event) {
      event.preventDefault()
      if (busy) return

      var email = input.value.trim()
      if (!LOOKS_LIKE_EMAIL.test(email)) {
        input.setAttribute('aria-invalid', 'true')
        say('invalid')
        input.focus()
        return
      }

      setBusy(true)
      message.textContent = ''
      message.classList.remove('is-ok', 'is-bad')

      // A request that never returns would leave the button disabled forever, which
      // reads as "it worked" to nobody and as "it is broken" to everyone.
      var controller = typeof AbortController === 'function' ? new AbortController() : null
      var timer = controller ? setTimeout(function () { controller.abort() }, TIMEOUT_MS) : null

      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, platform: platform }),
        signal: controller ? controller.signal : undefined,
      }).then(function (response) {
        if (timer) clearTimeout(timer)
        setBusy(false)
        if (response.status === 204) {
          say('ok')
          // The form goes away rather than inviting a second identical submission.
          form.classList.add('is-done')
          return
        }
        if (response.status === 400) {
          input.setAttribute('aria-invalid', 'true')
          say('invalid')
        } else if (response.status === 429) {
          say('rate')
        } else {
          say('error')
        }
      }).catch(function () {
        if (timer) clearTimeout(timer)
        setBusy(false)
        say('error')
      })
    })
  }

  ready(function () {
    var forms = document.querySelectorAll('.notify-form')
    for (var i = 0; i < forms.length; i++) wire(forms[i])
  })
}())
