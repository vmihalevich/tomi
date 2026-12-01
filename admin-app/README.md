# Tomi Admin

*Русская версия: [README_ru.md](README_ru.md)*

The panel: analytics, money, users, model prices, usage limits, server health.
Vite + TypeScript, vanilla DOM without a framework. The only runtime dependencies are
[CoreUI 5](https://coreui.io) (a CSS layer on Bootstrap 5) and [Chart.js 4](https://www.chartjs.org).
Nothing is loaded from a CDN: both the styles and the charts are built into the bundle.

## Running it

```sh
npm install
npm run dev      # http://localhost:5174
npm run build    # tsc --noEmit + vite build
```

By default requests go to the **same origin** (`/api/...`) — that is how the panel works in
production, where the static files sit next to the backend. In dev the same path is proxied to
the backend:

```sh
cp .env.example .env
# VITE_DEV_API=http://localhost:3580   where to proxy /api in dev
# VITE_API=https://api.example.com     if the backend is on another origin (usually empty)
```

## Signing in

An admin is only created from the server shell — the `admin` role cannot be obtained through
the API:

```sh
cd ../tomi-backend
npm run create-admin -- you@example.com 'a long password'
```

## Sections

The analytics sections (the first four) work inside the **date window** selected in the
header; presets of 7/30/90 days or an arbitrary range. The window is remembered between
visits.

**Overview** — tiles with the delta against the previous window of equal length (active, new,
visitors, sessions, messages, calls, money, tokens), a chart of activity and spend by day, the
error rate and latencies, and warning banners: unverified prices, estimated charges, stale
reservations, database size.

**Engagement** — DAU/WAU/MAU, cohort retention as a heat grid (by week or by month), a
histogram of returns, session duration, the "arrived → signed up → wrote → came back" funnel
and a day-of-week × hour activity map in your own time zone.

**Geography** — countries with their shares, a top-10 bar list, platforms as a ring, referrers.
There is deliberately no world map: it would require either external tiles or heavy geometry.

**AI & costs** — spend by model, tokens along the axes (input, output, cache reads and writes —
the cache has been written to the log since migration 004 and was never shown anywhere before),
spend by kind of work, latencies, a table of errors, and prices with a staleness mark.

**Memory** — how many facts are alive, how many were superseded and expired, a breakdown by
kind, embedding coverage, the share of facts that proved useful at least once, and the cost of
extraction over a month.

**Users** — search, the unlimited flag for trusted accounts (owner, testers: no balance check and
no rate limit), granting and deducting credits, blocking. Blocking and a role
change take effect at once: the user's tokens are torn up without waiting for them to expire.

**Activity** — the latest calls with filters and a live mode (polling every 5 s).

**Ledger** — credit movements: who, to whom, how much and for what reason.

**Models & limits** — what serves each of the four jobs (chat, memory, speech in, speech out),
which providers this server can talk to and whether each one's key is set, every model row with
its price and response cap, a form to add a model, and the limits shared by every account: the
monthly credits each balance is topped up to on the 1st, and requests per minute and per day.

Adding a model used to mean writing a migration. It does not any more: pick a provider, type the
id the provider spells it with, put in the price you just read off their page, and the row is
inserted **switched off and never as the default**. Enabling it is a second click, on purpose —
a row arrives with whatever price was typed and starts charging real credits the moment it is
on. Three things are refused rather than accepted: a provider this server has no chat dialect
for cannot be given the chat job, a provider that does not answer at its vendor's own address
(Groq, ElevenLabs, anything self-hosted) must carry a base URL, and a provider and model id
that already have a row cannot have a second one.

Provider keys live in `tomi-backend/.env` on the server and never reach the panel — the Key
column is one boolean, not a masked value. It is worth looking at, because an enabled model
whose provider has no key answers every user with "the model is unavailable right now".

**System** — database size and the heaviest tables, stale reservations, uptime, Node version,
resident memory.

## Two flags worth watching

**A red mark in the "Checked" column.** The price has either never been checked or was checked
more than a month ago. Every spend figure is exactly as correct as that price is. Check it on
the provider's page and press "Verified".

**The `est` mark next to a cost.** The provider did not return the token usage, so it was
computed from an estimate. Such rows are overstated on purpose: quietly undercounting is worse
than visibly overcounting.

## Worth knowing when making changes

- Money arrives as whole micro-dollars and is divided by 1e6 exactly once — in `format.ts`, on
  output. No arithmetic in dollars before that.
- Every string from the server goes through `esc()`.
- Mutations go through `mutate()` from `ui.ts`: a failed PATCH shows a toast and does **not**
  redraw the table, so that a value the server rejected is not left on the screen.
- Charts live in the `charts.ts` registry. Before a section change, `disposeView()` kills the
  Chart.js instances and the timers — otherwise they stay hanging on discarded `<canvas>`
  elements.
- Chart colors are read from CSS variables (`--ad-*`) declared separately for the light and the
  dark theme. Chart.js bakes the color in at creation time, so switching the theme redraws the
  whole section.
