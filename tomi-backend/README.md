# Tomi Backend v2

*Русская версия: [README_ru.md](README_ru.md)*

Provider proxy, auth, token accounting, credits, limits, admin API.
Node + Express 5 + Postgres + TypeScript.

## Running it

```sh
cp .env.example .env      # fill in JWT_SECRET and the provider keys
npm install
npm run db:up             # Postgres in Docker, port 5433
npm run migrate
npm run create-admin -- you@example.com 'a long password'
npm run dev               # http://localhost:3580
npm run smoke             # 779 checks with no Docker, on an embedded Postgres
npm run eval              # scripted dialogues against the prompt, offline
npm run eval -- --live    # the price of asking a real model; add --yes to pay it, --cap=0.25 stops it, --only=^m- picks
npm run dev:stub          # the whole server with a scripted model: no key, no Docker, no cost
```

The admin panel comes up separately: `cd ../admin-app && npm run dev` (port 5174).

## The main point: the client no longer picks the model

`/api/chat` used to accept `provider` and `model` from the client and execute them. While the
keys sat in the browser this did not matter — everyone paid for themselves. Once the keys
moved to the server, the server's owner pays, and any registered user could name the most
expensive model on the market.

The model is chosen on the server. The user may pick any chat model the owner has enabled
(`GET /api/models`, `POST /api/models/select`, stored in `users.preferred_model_pk`); otherwise
the global default (`models.is_default`) answers, and a pick that has since been disabled
silently falls back to it. `/api/chat` itself never accepts `provider`, `model` or `system`.
Changing the default for everyone at once is a single action in the admin panel, with no
restart.

## Money

Everything is in **micro-dollars** (whole millionths of a USD). Not a single float anywhere
near the balance.

Every call goes through a **reservation**:

1. In one transaction under a per-user lock: rate-limit check → debit of the worst possible
   cost → insert of a `usage_events` row with status `pending`.
2. The provider call.
3. Debit of the real cost, refund of the difference.

This is not done out of love for complexity. The naive scheme (check the balance → call →
debit) does not survive concurrent requests: while the provider is thinking the ledger is
empty, and twenty simultaneous calls from a zero balance all go through. The reservation makes
the race impossible by construction — that is verified in `npm run smoke`.

A crashed process would leave the credits reserved forever — `sweepStaleReservations` sweeps
them once an hour.

**Limits** are one set for every account, a single `usage_limits` row edited in the admin
panel:

- `monthly_credits_micros` — on the first use in a calendar month the account's balance is
  raised to this amount (raised, not added to);
- `rpm_limit` / `rpd_limit` — requests per minute / per day over the user-facing kinds
  (`chat`, `initiative`, `stt`, `tts`); background kinds (`embed`, `extract`, `summary`) get
  their own window at 3× these limits.

`users.unlimited` marks a trusted account (the owner, testers): no balance check and no rate
limit. Per-kind daily caps (16 initiative turns, 20 web searches) still apply.

Token usage is taken off the provider's response; every provider keeps it in its own place
(`usage.input_tokens` / `usage.prompt_tokens` / `usageMetadata.promptTokenCount`).
If the provider returned no usage — we count by estimate and **mark the row `estimated`**, so
that the admin panel shows which numbers can be trusted.

## Prices

They live in the `models` table, not in the code. A hardcoded price turns every report into a
quiet lie: prices change, promo rates expire. Every row has a `price_checked_at` — the admin
panel paints red anything older than 30 days or never checked at all.

Right now only the Anthropic prices are verified in the seed (2026-07-12, the official page).
The rest are marked `UNVERIFIED` — **check them before you enable a model**.

Separately: Sonnet 5 runs at the introductory price of $2/$10, but from 1 September 2026 it
becomes $3/$15. That is plus 50% to the spend in a single day.

## API

| Method | Path | What it does |
|---|---|---|
| POST | /api/auth/register · /login | {email,password} → {token, profile, balance} |
| POST | /api/auth/password | password change; revokes every token |
| GET/PATCH | /api/me | profile, `unlimited`, `credits_micros`, `spent_this_month_micros`, `limits: {rpm, rpd, monthly_micros}`, `next_refill_at`, `server: {tts, stt}`; PATCH {memory_mode} |
| GET | /api/models | chat models the owner enabled, the default and the user's pick |
| POST | /api/models/select | pick a chat model (`null` returns to the default) |
| POST | /api/chat | **{messages, lang, persona, tz?, …}** — no provider, no model, no system; answers `{raw, usage, tools, reminders_changed, …}` |
| GET/DELETE | /api/sessions(/:id) | listing and deleting sessions |
| POST | /api/sessions/:id/summarize | summarization; billed as `summary`, rate-limited |
| GET/PATCH | /api/profile | the user's profile (see below); PATCH is partial, `''`/`null` clears |
| GET/POST/DELETE | /api/memory(/:id) | long-term memory notes |
| GET/PATCH/DELETE | /api/memory/facts(/:id) | remembered facts: list, pin, correct, forget |
| GET | /api/memory/export | everything stored about the user, profile included |
| DELETE | /api/memory/all | erase profile, facts, sessions, summaries, notes, reminders |
| GET | /api/reminders | open reminders, soonest first: `{reminders: [{id, text, due_at, created_at, source}]}` |
| GET | /api/reminders?due=1&within=N | only those due now, or within the next N minutes (0–1440) |
| POST | /api/reminders/:id/done | mark fired; 404 if it is not your open reminder |
| DELETE | /api/reminders/:id | cancel; 404 if it is not your open reminder |
| GET | /api/admin/stats · /usage/* | summary, spend by day and by model |
| GET/PATCH | /api/admin/users(/:id) | `unlimited`, `role`, `disabled` |
| POST | /api/admin/users/:id/credits | grant or deduct |
| GET/PATCH | /api/admin/models(/:id) | prices, response cap, on/off |
| POST | /api/admin/models/:id/default | switch the model for everyone |
| GET/PATCH | /api/admin/limits | monthly allowance, rpm, rpd |

## Memory and profile

**The profile lives on the server** (`user_profiles`, migration 019): name, gender, birth
date or stated age, occupation, city, timezone, language, "about" and up to 20 custom fields.
`/api/chat` still accepts the old per-request `profile` from the app: server fields win, and a
user with no profile row yet gets the client's copy adopted silently on their first turn.

`GET/PATCH /api/profile` answers
`{ profile: {…fields, custom, updated_at}, effective_age, audience, audience_source }`;
`audience` is also in `/api/me`. Each field remembers who last wrote it: what the person typed
is never overwritten by the memory extractor.

**Audience** is derived from age: under 13 child, 13–17 teen, 65+ senior, otherwise adult;
unknown stays unknown (and the prompt then stays suitable for a younger user). A stated age is
advanced by the years since it was stated. An explicit `audience` overrides it. The prompt
carries a short tone-and-safety block per audience.

**The extractor fills the profile in the same call** that extracts facts — an optional
`profile` object in its JSON, strictly validated, never clearing anything. It also produces
`style` facts (how the user writes and wants to be talked to).

**Deep memory**, for every account: a 2–4 sentence summary of every session with at least 4
user turns, written when the session closes (billed as `summary`); the last three in the prompt
as "previous conversations"; a doubled budget for recalled facts.

**Transcripts** on the default `summary` mode are dropped as soon as the session is closed —
after the final extraction and the summary.

## Tools

The model can call functions in the middle of a turn (`ai/tool-loop.ts`, `ai/tools/`). One
code path for all three API dialects — OpenAI-compatible `tools`/`tool_calls`, Anthropic
`tool_use`/`tool_result`, Google `functionDeclarations`/`functionCall`. With no tools offered
the request body is byte-for-byte what it was before.

Every account gets every tool:

| Tool | What it does |
|---|---|
| `memory_search`, `memory_remember`, `memory_edit`, `memory_forget` | read and write facts through the same code as the extractor; an edit supersedes, a forget closes — nothing is deleted |
| `update_user_profile` | profile fields as source `tool`; never `audience` or `about`; for a child never the city or the age |
| `get_time_info`, `calculate` | local time in the user's zone; a hand-written arithmetic parser (no eval) |
| `chat_search` | past sessions: summaries plus retained messages |
| `get_weather` | the widget's weather cache; a city via the Open-Meteo geocoder. A child only by a named city |
| `reminders_create` / `_list` / `_cancel` | reminders the device fires on its own |
| `search_web` | Tavily (the owner's account), only while `TAVILY_API_KEY` is set; never for a child; 20 a day per user |

The memory tools (and `chat_search`, and the profile tool) disappear when `memory_mode` is `off`.

**Limits.** At most 3 model calls per turn (two tool rounds and the answer), at most 3 tools
run per round (extra calls get an error result), each result capped at 1500 characters. The
last allowed call goes out with `tool_choice: none`, so the model has to answer in the JSON
contract. A tool never throws at the model: every failure is
`{"type":"tool_error","error":"<code>","message":"…"}` in our own words. Web results arrive
wrapped as `untrusted_web_results` with a note that they are data, not instructions.

**Reservation.** One reservation per turn for the worst case of all steps (the prompt grows by the
model's tool calls and the capped results each step), one settle with the summed tokens — one
`usage_events` row per turn, so rate limits count turns. If the balance covers a plain reply
but not the tool reservation, the turn goes out without tools instead of a 402. Embeddings a
memory tool needs are billed as `embed`, like everywhere else. A turn that fails after a
finished step is billed for that step. The whole turn fits in one `PROVIDER_TIMEOUT_MS`, which
the reservation sweeper tolerates plus 30 s.

**Reminders** are stored here (migration 020) and fired by the app with a local phrase; there is
no model call at fire time. `due` is a local time in the user's zone (the profile's, else the
`tz` the app sends with `/api/chat`), or `in_minutes`; the past and more than a year ahead are
refused; at most 50 open per user.

**Response.** `/api/chat` adds `tools: [{name, ok}]` (names only) and `reminders_changed`
(re-read `/api/reminders` when true). The JSON contract in the prompt also gained optional
`choices` — up to 4 answer buttons.

## Security: what is closed

- **Provider keys** — on the server only, in `.env` only.
- **Model choice** — server only, from the models the owner enabled.
- **Races on the balance and on the rate limit** — reservation + advisory lock.
- **The balance never goes negative** — `CHECK (credits_micros >= 0)` at the database level.
- **The provider's error text does not reach the client** — OpenAI quotes chunks of your key
  inside it.
- **The timing oracle on login** — the comparison always runs against a real bcrypt hash, so a
  non-existent email answers in the same ~400 ms as an existing one.
- **The admin role** — only through the shell (`npm run create-admin`), it cannot be obtained
  from the API.
- **Blocking and a role change** take effect immediately: `token_version` tears up every token
  already issued.
- **Registration** is rate-limited by IP — every account gets free credits, which means it
  costs real money.
- **A timeout** on every provider call.

## What is missing so far

- Email confirmation. Credits are granted right after signup and nobody verifies the address —
  the only protection is the per-IP limit. This has to be closed before a public launch,
  otherwise the bonuses get farmed through proxies.
- Password recovery (needs SMTP), social login.
- The speech proxy: TTS still goes to the provider directly from the frontend and works on
  localhost only.
- HTTPS and a reverse proxy — that belongs to the deployment.
