# CSCP Route — project guide

A cross-device study tracker + spaced-repetition app for the ASCM CSCP exam.
Built for the owner, who can also copy their deck to other signed-in users.
Installed as a PWA on iPhone. This repository is public: no secrets in it.

## Stack
- Next.js 14, App Router. Pages are client components ("use client"); the only
  server code is `app/api/`.
- Supabase: email OTP auth (8-digit code — NOT magic links; they break inside
  the installed iOS PWA), Postgres with RLS on every table, Storage bucket `media`
- Claude API (`@anthropic-ai/sdk`) for the AI features, server-side only
- Deployed on Vercel via GitHub (push to main = deploy). Served at both
  cscp.clashapp.online and cscp.tuckertracker.com; neither redirects.
- PWA: `public/manifest.json` + `public/sw.js` (service worker never intercepts
  Supabase requests; bump its VERSION string when changing cached routes)

## Layout
- `app/` — one thin page per route, each rendering a component:
  `/` (Route dashboard), `/dock` (full-screen card review), `/audio`, `/notes`,
  `/generate`, `/practice`, `/readiness`, `/plan`, `/how-it-works`,
  `/settings` (owner only)
- `app/api/` — `generate-cards`, `generate-quiz`, `explain-card`, `tag-notes`
  (these call Claude); `today` (read-only feed for the Notes app, authorised by
  a shared secret)
- `lib/` — constants (modules, phases, SRS steps, ADMIN_EMAIL), todayEngine,
  readiness, aiAccess (sign-in and daily limit for the AI routes), storage (media bucket),
  noteOutline (notes in course order, numbered),
  reviewSaves (every card review is saved through it, so a failure is shown), menu, supabaseClient, useSession
  - Generate from a whole lesson: savedPage and lessonFile (read a saved `.mhtml`
    page in the browser; nothing in it may run or load), pictures (shrink and
    redraw), lessonParts (split into requests that fit the AI route and Vercel's
    4.5 MB body limit)
  - Generate a whole module: courseLesson (places a lesson in the course from its
    own page, plans cards, spreads out new ones), droppedFiles (every file in a dropped
    folder), lessonDrafts (unsaved lessons, kept in the browser)
  - backup: one file with every row and picture; restoring adds back only what is gone
- `scripts/release-db.mjs` — runs new `supabase/` files as part of a production deploy
- `tests/` — Vitest, for `lib/` logic, access to the AI routes and the release checks
- `components/AppBar.js` and `lib/menu.js` are copies of files in the Tracker
  and Health repositories. Change them all together.
- The menu shows the owner's names (January 2027), not the ones in the code: Jot
  (notes), Tick (tasks), Build (projects), Job Hunt (opportunities), Coin (money),
  Sketch (boards), Dates (calendar), Huddle (meetings), Crew (people), Recap
  (review), Snag (tracker), Pulse (health), Tucker (tucker). Menu keys,
  addresses and repositories keep the old names. On screen, the whole site at
  www.clashapp.online and signing in to it are "ClashApp", and Jot is the notes app
  inside it; this guide and the code still say Notes for that site. This app is
  still CSCP, and its own study notes are still Notes.

## Data model (all tables RLS-scoped to auth.uid() = user_id)
- `settings` — start_date, exam_date, target_hours (one row per user)
- `modules_progress` — status per module 1–8: todo | progress | done
- `sessions` — granular study log: module_id, minutes, logged_at
- `cards` — flashcards: front, back, image_path, step (0–6), due_date, topic,
  functional_area, session (the lesson; null on cards made before January 2027), exam_priority (high | medium | low), context (saved answers).
  due_date is a calendar date where the user is: a new day starts at midnight on
  their device, wherever they travel. Get dates from `dayStr`, never from UTC.
  SRS intervals: STEP_DAYS = [1,3,7,14,30,60,120]; Again→0, Good→+1, Easy→+2
  image_path is `{user_id}/cards/…` when the picture shows with the question and
  `{user_id}/answers/…` when it shows only with the answer (`showImage` in `lib/storage.js`).
  Every card and note has its own copy of a picture: deleting one deletes its file,
  except when a module's earlier content is replaced: a backup may need it back.
- `notes` — title, content, module_id (null = General), image_paths[],
  functional_area, session, deleted_at (soft delete: set = in Trash)
- `quiz_scores` — score 0–100 per module + functional area
- `ai_usage` — AI requests per user per UTC day; only `use_ai_call()` writes it
- `share_deck()` — copies the owner's deck to another user. Its admin email must
  match ADMIN_EMAIL in `lib/constants.js`.

Schema changes: add the next `supabase/schema_vN.sql` after the highest number
there, and never edit one that has run. The production deploy runs it, once, just
before the new version goes live. Nobody runs it by hand, and Claude never needs
the database password.
- New tables need RLS and an owner policy. The release stops without RLS.
- Add first, remove later: the live version runs against the new database for a
  moment, and again after a rollback. Remove a column or table in a later
  release, once nothing reads it.
- Anything that can lose or rewrite data stops the release until the file has an
  `-- approved: <what, and why it is safe>` line. Ask the owner before adding
  one, and have a backup first. Never add it unasked.

## Course content (the owner's decisions, January 2027)
- The course outline is `MODULES` in `lib/constants.js`. It matches the ASCM site.
  Content goes under its real module, functional area and lesson, never a guess,
  and a card's topic is one of the topic headings on the lesson's own page.
- Each lesson has one note, with a section per topic, and about 10 to 15 cards.
  New cards arrive at most 15 a day.
- Earlier content is replaced one module at a time, after a backup and the
  owner's yes. Cards and notes the owner wrote are kept.
- Saved lesson pages are course material: never put them in this repository.

## Conventions
- Dark maritime theme: CSS vars in `app/globals.css` (--bg, --panel, --amber,
  --teal...). Fonts: Space Grotesk (headings), Inter (body), JetBrains Mono.
- No CSS framework; plain global CSS classes.
- Respect iOS safe areas (env(safe-area-inset-*)) — body and Dock already do.
- Keep client-side data access direct via supabase-js; RLS is the security layer.
- The AI features are for every signed-in user. Each call costs the owner money,
  so every route that calls Claude starts with `refuseAiAccess(request)`, which
  checks sign-in and a daily limit per user (AI_DAILY_LIMIT; the owner has
  none). A test fails if a new AI route is missing from its list.

## Environment
- `.env.local.example` lists every variable. `.env.local` is never committed;
  the same variables are set in Vercel. `MIGRATION_DATABASE_URL` is only ever in
  Vercel, for Production: it can change or delete everything.
- Owner is on Windows; prefer cross-platform commands.

## Validate before pushing
- `npm run build` must pass. It runs the tests first (`npm test` runs them
  alone). Placeholder Supabase values in `.env.local` are fine for building.
- Work on a branch and merge to main when ready: main deploys straight to
  production. Vercel runs `npm run vercel-build`: the same build, then the new
  `supabase/` files. If either fails, the live version and the database stay as
  they were; the build log says why on a line starting `[database] STOPPED`.
- `/ship` runs the whole routine. Update this file when a change makes it untrue.
