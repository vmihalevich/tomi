# Tomi

*Русская версия: [README_ru.md](README_ru.md)*

An AI companion: a pixel face on a canvas that lives on a phone and opens in a browser on a
big screen. The model drives more than the text — it sets emotions, turns widgets and screens
on, changes settings, remembers facts about the user.

## What it is made of

| Folder | What it is | Port |
|---|---|---|
| `tomi-app/` | Web client. Vite + TypeScript, no framework. PWA. | 5173 |
| `tomi-backend/` | API: auth, provider proxy, token accounting, credits, limits. Node + Express + Postgres. | 3580 |
| `admin-app/` | Admin panel: usage analytics, AI spend, users, limits, model prices, memory. | 5174 |
| `face-grid-prototype.html` | The reference prototype, 2819 lines in a single file. Do not touch — the port is checked against it. | — |

The older experiments were moved out to `../labs/projects/tomi/` as versions v1–v5 (v6 is
this project).

## Bring it all up

```sh
# 1. database and backend
cd tomi-backend
cp .env.example .env          # fill in JWT_SECRET and the provider keys
npm install
npm run db:up                 # Postgres in Docker, port 5433
npm run migrate
npm run create-admin -- you@example.com 'a long password'
npm run dev

# 2. client
cd ../tomi-app && npm install && npm run dev

# 3. admin panel
cd ../admin-app && npm install && npm run dev
```

Without the backend the client still opens, but it does not talk: provider keys live on the
server only. For solo debugging there is `DEV_DIRECT_KEYS` in the debug CLI — it works on
localhost only and keeps a warning on the screen.

There is one client, and it is this web app: in a browser, installed as a PWA, and — planned —
wrapped with Capacitor as the Android and iOS apps.

## Checks

There is no hosted CI — no GitHub Actions, no GitLab CI. The checks run locally, before a
commit:

```sh
cd tomi-backend
npm run typecheck
npm run smoke                  # PGlite in-process, no Docker
npm run smoke:pg               # the vector half against real pgvector; needs npm run db:up

cd ../tomi-app
npm run build                  # tsc --noEmit + vite build
npm run check:catalogs         # the server's prompt catalogs match the client modules
npm run check:reading          # reading trainer: word timing and speed progression rules
npm run check:flow             # emotion flow: how one feeling moves into the next
npm run check:life             # own life: room listening and what Tomi schedules for itself
npm run check:mind             # local affect model and the history window
npm run check:alive            # eyes, delivery, waiting looks, goodbyes and the mood of the day
npm run check:face             # face probes: every emotion, stroke floor, blends of emotion pairs
npm run check:face:full        # ~5 min: every variant pair; run before a large face change
npm run check:dead             # knip: unused files, exports and dependencies (knip.ts)

cd ../admin-app && npm run build
cd ../tomi-site && node build.mjs     # the landing and its localized trees

# after touching a Dockerfile, from the repository root
docker build tomi-backend
docker build -f tomi-site/Dockerfile .
docker build admin-app
```

## One face, drawn in one place

The face exists only in the app. The landing page does not draw one: it shows recordings of the
real app (see `tomi-site/README.md`), so there is no second renderer to keep in step. Its geometry
is held by `check:face` (stroke floor, blends, mouth shapes); how it *looks* is still checked by
eye against `face-grid-prototype.html` and the `?emocycle` harness.

## Two decisions worth understanding before reading the code

**There is deliberately no framework on the client.** 85% of the app is drawing on a canvas,
not a DOM tree. React would be managing four panels and getting in the way of the 60 fps game
loop. Modularity comes from Vite, not from a framework.

**The server picks the model and writes the prompt, not the client.** The browser used to
send `provider`, `model` and the whole system prompt, and the server executed them. While the
keys sat in the browser it did not matter — everyone paid for themselves; the moment they
moved to the server, all of that became a way to burn somebody else's money — right up to
replacing the persona wholesale. The client now sends text and parameters (language, persona,
profile), and the prompt is assembled on the server out of catalogs generated from the client
modules (`npm run gen:catalogs`). The user may pick any chat model the owner has enabled; the
choice is stored on the server, and without one the default model answers.

**One set of limits for every account.** Every feature is available to everyone: tools, deep
memory, server voice. What keeps the owner's provider bill in check is a monthly credit
allowance, requests per minute and per day — one row, edited in the admin panel — plus an
"unlimited" flag for trusted accounts.

**Memory lives on the server and is read back.** Typed facts with validity windows: a cheap
model extracts them in windows of a few messages, deduplication runs on embeddings without a
second model call, a contradiction supersedes the old fact instead of deleting it, and
retrieval is a hybrid of vector and full-text search with confidence decay. The user sees
everything that was remembered about them and can pin, correct or forget any fact.

## How to recover

The database is the only thing here that is not rebuilt from sources. Dumps are made by the
`tomi-backup` sidecar (`deploy/backup.sh`): the same image as `tomi-db`, so the `pg_dump`
version always matches the server. A dump on container start and once a day after that, into
a separate `tomi-backups` volume; 7 daily copies are kept, the Sunday ones for another 4
weeks.

Every command below is run from `../_infra`: the stack is assembled there as a single compose
project.

Check that backups are actually happening:

```sh
docker compose ps tomi-backup          # healthy = a dump younger than 26 hours and over 8 KB is in place
docker compose logs --tail=20 tomi-backup
docker compose exec tomi-backup ls -l /var/backups/tomi
```

`unhealthy` means exactly one thing: there is no fresh dump. That is a reason to open the
logs, not to restart the container — a restart fixes neither a full disk nor a wrong password.

Restoring:

```sh
# 1. pull the dump you need out of the volume and make sure it can be read at all
docker compose cp tomi-backup:/var/backups/tomi/tomi-2026-08-06.dump ./tomi.dump
docker compose cp ./tomi.dump tomi-db:/tmp/tomi.dump
docker compose exec tomi-db pg_restore --list /tmp/tomi.dump | head

# 2. stop everything that writes to the database
docker compose stop tomi-backend tomi-backup

# 3. restore alongside, into an empty database, not over the live one
docker compose exec tomi-db createdb -U tomi tomi_restore
docker compose exec tomi-db pg_restore -U tomi -d tomi_restore /tmp/tomi.dump
docker compose exec tomi-db psql -U tomi -d tomi_restore -c 'select count(*) from users'

# 4. only now swap the live database (a rename, not a drop: the broken database stays
#    next to it until it is clear that the new one is alive)
docker compose exec tomi-db psql -U tomi -d postgres -c 'alter database tomi rename to tomi_broken'
docker compose exec tomi-db psql -U tomi -d postgres -c 'alter database tomi_restore rename to tomi'

# 5. bring it back up; tomi-migrate catches up on the migrations added after the dump —
#    the _migrations table is inside the dump, so only the new ones are applied
docker compose up -d tomi-backend tomi-backup
```

What this procedure does not cover: the dumps sit on the same host as the database and do not
save you from losing the server. The copy that leaves the host is `rclone` from the host
(`TOMI_BACKUP_REMOTE`, see the header of `deploy/backup.sh`); the database image has no
`rclone`, so the sidecar does not make it.

Walk through all of this by hand once, before you need it. An untested dump is a file, not a
backup.

## Not done yet

- Email confirmation (credits are granted right after signup).
- Voice: VAD and server-side STT (speech output already goes through the backend, but the TTS
  model is off until its price has been verified — it is switched on in the admin panel).
- Social login, password recovery.
- Android and iOS apps: the web client wrapped with Capacitor — not started.

Details are in the README of each part.
