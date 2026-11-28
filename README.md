# Abumusa AI

Professional AI video generation in the browser, powered by **Google Veo 3.1 Lite**
through a secure server-side API. Describe a scene, pick 4, 6 or 8 seconds, and
Abumusa AI renders a cinematic clip you can play, keep and download.

![Abumusa AI](https://img.shields.io/badge/AI%20video-Veo%203.1%20Lite-f2c14e) ![Node](https://img.shields.io/badge/node-%E2%89%A520-1d4ed8)

---

## Features

| Area | What you get |
| --- | --- |
| **Studio** | Prompt box with idea chips, 4 / 6 / 8 second duration picker, Generate Video button, live progress timeline, built-in player and download |
| **Usage limit** | 3 generations per visitor per hour, enforced on the server with a countdown to reset |
| **Accounts** | Email + password sign up and sign in, secure http-only cookie sessions, profile page |
| **History** | Every clip you make, filterable, with player, download and delete |
| **Admin dashboard** | All users, per-user hourly limits, roles, block/unblock, usage statistics and recent activity |
| **Design** | Responsive blue, red and gold interface for phones, tablets and desktop |
| **Safety** | `GEMINI_API_KEY` and the Supabase service key never reach the browser |

## Tech stack

- **Server** — Node.js + Express, serving the JSON API and the built client from one process
- **Client** — React 19 + React Router, built with Vite
- **Database & auth** — Supabase (Postgres, Auth, Storage) via the service role key
- **Video model** — Google Veo 3.1 fast tier (`veo-3.1-fast-generate-preview`) over the Gemini API

> **Zero-config fallback:** if Supabase is not connected, Abumusa AI stores accounts and
> videos on the server (`./data`) so the app is fully usable immediately. Add Supabase
> credentials and the same code switches to Postgres, Supabase Auth and Storage.

---

## Quick start (local)

```bash
npm install
cp .env.example .env      # then fill in the values you have
npm run build             # builds the React client into dist/
npm start                 # http://localhost:3000
```

For development with hot reload, run the API and the Vite dev server together:

```bash
npm run dev:api   # API on :3000
npm run dev       # client on :5173, proxies /api to :3000
```

Run the functional test suite (no external services required):

```bash
npm test
```

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | **yes** for real video | Google AI Studio key with Veo access. Server-side only. |
| `SUPABASE_URL` | for Supabase mode | Project URL (`https://xxxx.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | for Supabase mode | Server key — never expose it in the browser |
| `SUPABASE_ANON_KEY` | optional | Used for Supabase Auth sign-in |
| `SUPABASE_STORAGE_BUCKET` | optional | Defaults to `abumusa-videos` |
| `DEFAULT_HOURLY_LIMIT` | optional | Signed-in limit, default `3` |
| `GUEST_HOURLY_LIMIT` | optional | Guest limit, default `3` |
| `ADMIN_EMAILS` | optional | Comma-separated emails promoted to admin on sign-in |
| `SESSION_SECRET` | recommended | 32+ character cookie signing secret |
| `VEO_MODEL` | optional | Override the model id |
| `VEO_DEMO_MODE` | optional | `true` renders placeholder clips without a Gemini key |
| `PORT` | platform | Port the server listens on |

## Supabase setup

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor**, paste [`supabase/schema.sql`](supabase/schema.sql) and run it.
   This creates `profiles`, `generations`, indexes, row-level security policies,
   the private `abumusa-videos` storage bucket and a trigger that creates a profile
   for every new signup.
3. Copy **Project URL**, **anon key** and **service_role key** from
   **Settings → API** into `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY`.
4. Restart the app. The header badge and `/api/config` now report Supabase mode.

### Becoming an administrator

The **first account created** is automatically an administrator, so you can sign up
immediately and open `/admin`. To promote another account either:

- set `ADMIN_EMAILS=you@example.com` before that account signs in, or
- run `update public.profiles set role = 'admin' where email = 'you@example.com';`

## Getting a Gemini API key with Veo access

1. Visit [Google AI Studio](https://aistudio.google.com/apikey) and create an API key.
2. Enable billing / Veo access for the project if your account requires it.
3. Add the key as `GEMINI_API_KEY` in your environment (never in client code).
4. Generate a test clip in the Studio. If the provider rejects the request the app
   shows the provider's reason and stores it on the generation record.

## How the generation flow works

```
Browser ──POST /api/generate──▶ Express
                                 │ 1. validate prompt + duration
                                 │ 2. enforce hourly quota (3/hour)
                                 │ 3. insert generation row (status=queued)
                                 │ 4. return 201 immediately
                                 ▼
                       background worker (server only)
                                 │ startVideoGeneration → Veo 3.1 Lite
                                 │ poll operation until done
                                 │ download MP4 → Supabase Storage or disk
                                 ▼
                       generation row → status=ready + playbackUrl
Browser ──GET /api/generations/:id (poll)──▶ player
```

Status values: `queued → rendering → downloading → ready`, or `failed` with a
human-readable error. The client polls every few seconds and shows the progress
timeline, so users always know what is happening.

## API reference

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/config` | Public configuration: model, durations, limits, mode |
| `GET` | `/api/auth/me` | Current user, quota and app config |
| `POST` | `/api/auth/signup` | `{ email, password, displayName }` |
| `POST` | `/api/auth/login` | `{ email, password }` |
| `POST` | `/api/auth/logout` | Clears the session |
| `PATCH` | `/api/auth/profile` | `{ displayName }` |
| `GET` | `/api/auth/quota` | Remaining generations this hour |
| `POST` | `/api/generate` | `{ prompt, duration }` → 201 `{ generation, quota }` |
| `GET` | `/api/generations?limit=100` | History for the current visitor |
| `GET` | `/api/generations/:id` | Status of one generation (used for polling) |
| `DELETE` | `/api/generations/:id` | Delete a generation and its file |
| `GET` | `/api/media/:id` | Streams the MP4 (supports HTTP range requests) |
| `GET` | `/api/admin/overview` | Admin only: stats, users, activity, settings |
| `PATCH` | `/api/admin/users/:id` | Admin only: `{ hourlyLimit, role, isBlocked }` |

## Rate limiting

Limits are counted from the `generations` table for the current rolling hour:
3 per guest visitor (tracked by a signed visitor cookie) and 3 per signed-in account
by default. Administrators can raise or lower any account's limit from the dashboard;
`0` blocks generation for that account. When the limit is reached the API returns
`429` with the exact reset time and the UI shows a live countdown.

## Deploying

### AppJet hosting

1. Push the repository to GitHub (AppJet saves automatically).
2. In **Settings → Environment variables** add `GEMINI_API_KEY`, `SUPABASE_URL`,
   `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET` and optionally
   `ADMIN_EMAILS`.
3. Deploy. The included `Dockerfile` builds the client, installs production
   dependencies and starts `node server/index.js` on `0.0.0.0:$PORT` as a non-root user.

### Docker anywhere

```bash
docker build -t abumusa-ai .
docker run -p 3000:3000 --env-file .env abumusa-ai
```

### Any Node host

```bash
npm ci --omit=dev && npm run build && npm start
```

The server serves `dist/` with SPA fallback, so client routes such as `/history`,
`/profile` and `/admin` work on a hard refresh.

## Project structure

```
client/                 React client (Vite)
  src/pages/            Studio, History, Profile, Admin, AuthPage
  src/session.jsx       Session + quota context
  src/api.js            Typed fetch wrapper
server/
  index.js              Express app, static hosting, error handling
  routes/               auth, studio, admin
  lib/                  env, store (Supabase/local), veo, quota, auth, errors
supabase/schema.sql     Database, RLS, storage bucket, signup trigger
scripts/smoke.mjs       End-to-end API test (npm test)
```

## Security notes

- `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are read only by the server;
  the client bundle contains no secrets (verify with `grep -r "GEMINI" dist/`).
- Session cookies are `httpOnly`, `sameSite=lax` and `secure` behind HTTPS.
- Every generation, media and history request is ownership-checked; admins can
  review all records.
- Prompts are length-limited and durations are validated against the allow-list.
- Supabase tables use row-level security so anon-key reads can only see the
  visitor's own rows.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Video generation is not connected yet" | Add `GEMINI_API_KEY` to the server environment and restart |
| "You have used all 3 video generations for this hour" | Wait for the countdown, or raise the limit in the admin dashboard |
| Provider error on generate | Check the Gemini key, Veo access and quota for the project; the error text is stored on the generation |
| Admin page says no access | The first account is admin; otherwise set `ADMIN_EMAILS` or update `profiles.role` |
| Videos disappear after redeploy | Connect Supabase (Storage + Postgres) for durable storage; local mode writes to the container filesystem |
