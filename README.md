# UNTOLD BRAIN v0.2

Internal AI-powered human storytelling research tool for **UNTOLD PEOPLE**, Kochi, Kerala, India.

Give it a person's name and whatever you know (company, website, public profile links, notes, optional logo/photos/documents).
It researches the public record, analyses the person's business and regional context, debates two competing storytelling
directions and produces one premium editorial PDF (8–9 pages, A4) for immediate download.

v0.2 adds what a team needs day to day: a shared **passkey**, a **history dashboard** of everyone researched, runs that
continue **in the background** (close the tab, lock the phone), and three depths: **Snapshot** (about a minute, on the fast model: a plain
summary of who this is, sourced facts, and an honest read of their potential to build a 5,000+ follower public profile
from their current role), **Brief** (5–8 minutes) and **Full edition** (12–16 minutes). "Go deeper" upgrades a snapshot
or brief without repeating the identity work.

## How it works

```
web/      React + Vite PWA (one screen: input → honest progress → PDF download)
server/   Node/Express server-side function
  src/roles/identity.js    Stage 1  Understanding identity (stops and asks for more detail when confidence is low)
  src/roles/researcher.js  Role 1   Investigative researcher (OpenAI web search, sourced findings, classifications)
  src/roles/analyst.js     Role 2   Business & regional analyst (Kochi/Kerala context, no manufactured links)
  src/roles/detective.js   Role 3   Story detective (facts vs hypotheses, gaps, interview questions)
  src/roles/council.js     Role 4   Editorial debate council (two directions, critical review, recommendation,
                                    flags insufficient evidence instead of forcing two directions)
  src/roles/creative.js    Role 5   Creative director (website logo/colour/font extraction, photograph provenance,
                                    vision description, design specification)
  src/brand.js             Public website inspection (logo candidates, colours, fonts, imagery) — no restricted scraping
  src/pdf/template.js      9-page editorial HTML template driven by the design specification
  src/pdf/render.js        HTML → PDF with headless Chromium (Playwright), bundled fonts, auto-fit
  src/pipeline.js          Orchestrates the seven stages; each stage is retryable with preserved input
  src/jobs.js              In-memory job store with TTL purge (no persistence) — server mode
  src/runs.js              Run manager: background steps, chaining, watchdog, history views
  src/store.js             Supabase store (runs table + PDF bucket); in-memory fallback for development
  src/auth.js              Shared-passkey sessions (signed HttpOnly cookie) and internal call tokens
  src/app.js               HTTP API + rate limiting + static PWA
  src/index.js             Long-lived server entry (local, Docker, Netlify Server)
  bin/run-cli.js           Internal test harness: runs the whole pipeline from the command line
api/index.mjs              Vercel Functions entry (waitUntil keeps background steps alive)
```

`server/src/runs.js` processes a run stage by stage in the background. Each step claims the run in the store, runs one
stage, saves, and schedules the next step: in-process on a long-lived server (`UNTOLD_CHAIN=inline`), or through an
internal HTTP call back into the app on Vercel (`http`), where one invocation may only last a few minutes. Long OpenAI
calls run in the Responses API's background mode and are suspended/resumed across steps. A watchdog, triggered when the
dashboard polls, restarts anything that stalls. State lives in Supabase (`untold_runs` table + `untold-pdfs` bucket; the project can be shared with other apps).

Each role is a separate module with its own prompt and strict JSON schema so it can later become an independent agent.

### Factual integrity

Every important statement carries one of `VERIFIED`, `REPORTED`, `UNKNOWN`, `INTERPRETATION`, `CREATIVE IDEA` and
source URLs. The PDF shows the classification tags, numbered source references, and a notice that the edition is preliminary
research from publicly accessible information, not a verified biography. Founder photographs are used only when they were
uploaded by the requester or their provenance ties them to the exact person (official page, named caption, Wikipedia article
with the same title) and a vision check confirms a single-person portrait. Otherwise the cover is typographic.

## API

All `/api/runs*` routes need a session cookie (from `POST /api/auth/login` with the team passkey) or the header
`x-untold-access: <passkey>`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Status, store/chain mode, whether a passkey is configured and the caller is signed in |
| `POST` | `/api/auth/login` · `/logout` · `GET /me` | Passkey session (HttpOnly cookie, 30 days) |
| `GET` | `/api/runs` | History (newest first); also triggers the watchdog |
| `POST` | `/api/runs` | JSON `{ text, tier: snapshot|brief|full, files: [{ name, type, size, dataBase64 }] }` → 202 run |
| `GET` | `/api/runs/:id` | Stages, events, needsInput, result, summary |
| `POST` | `/api/runs/:id/retry` | Resume a failed run from the failed stage |
| `POST` | `/api/runs/:id/deeper` | JSON `{ tier }`: new brief/full run seeded with this run's identity and input |
| `DELETE` | `/api/runs/:id` | Delete the run and its PDF |
| `GET` | `/api/runs/:id/pdf` | Download the edition |
| `POST` | `/api/runs/:id/advance` | Internal (HMAC header): process one step |

Submitted text is never logged. Uploaded files stay attached to their run only.

## Run locally

Requirements: Node 20+, an OpenAI API key, Chromium (installed by Playwright).

```bash
npm run install:all
npx --prefix server playwright install chromium   # once, unless CHROMIUM_PATH points to a system Chromium
cp .env.example .env                               # then set OPENAI_API_KEY
npm run build                                      # builds the PWA into web/dist
set -a; . ./.env; set +a; npm start                # http://localhost:8787
```

Development: `npm run dev:server` (port 8787, auto-restart) and `npm run dev:web` (Vite on 5173, proxies `/api`).

Command-line test of the whole pipeline (writes the PDF and intermediate JSON into a temp folder):

```bash
cd server && OPENAI_API_KEY=... UNTOLD_DEBUG=1 node bin/run-cli.js "Jose Dominic, CGH Earth, Kochi, https://www.cghearth.com"
```

## Deploy

### Vercel via GitHub (configured, live at https://untold-brain.vercel.app)

1. Vercel dashboard → **Add New → Project → Import Git Repository** → `cyra-cyrix/UNTOLD`. Framework *Other*; build
   command, output directory and function settings come from `vercel.json`.
2. **Environment variables**: `OPENAI_API_KEY`, `UNTOLD_PASSKEY` (the team passkey), `SUPABASE_URL` and
   `SUPABASE_SERVICE_KEY` (Supabase → Project Settings → API keys → secret key). Redeploy after changing them.
3. **Fluid compute** must be on (Settings → Functions; default for new projects). On a Pro plan raise `maxDuration` in
   `vercel.json` to 800 and `UNTOLD_STAGE_BUDGET_SECONDS` to 780 for fewer step hand-overs.
4. Supabase schema: `supabase/migrations/20261214_untold_runs.sql` (applied to the shared CYRA project `Ai---Interview`; the table is `untold_runs`).

Limits on this host: uploads about 3 MB per run (photographs are downscaled in the browser first), and the function has
no scheduler, so a stalled run is restarted the next time someone opens the dashboard.

### Netlify (configured)

The repo carries `netlify.toml` and `netlify/server/index.mjs`, so it runs on **Netlify Server** (long-lived Node, Early
Access) with the PWA served from `web/dist`. PDF rendering uses a Lambda-style Chromium build (`@sparticuz/chromium`) when
no system Chromium is present. Jobs are kept in memory on the single instance; the instance stays alive while a job runs
(`waitUntil`) and stops after five idle minutes.

1. In the Netlify project, set `UNTOLD_PASSKEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `UNTOLD_CHAIN=inline` and, unless the AI Gateway supplies it, `OPENAI_API_KEY` (scope: Functions/Runtime).
   Variables are fixed per deploy, so redeploy after changing them.
2. Connect the GitHub repo for push-to-deploy: Netlify project → **Project configuration → Build & deploy → Continuous
   deployment → Link repository**, choose `cyra-cyrix/UNTOLD`, production branch `claude/untold-brain-mvp-db56i1` (or
   `main` once merged). Build command and publish directory come from `netlify.toml`. Alternatively deploy with the
   Netlify CLI (`netlify deploy --prod --build`).
3. Netlify's AI Gateway supplies `OPENAI_API_KEY` automatically on credit-based plans (verified: the research stages,
   including web search, run through it). To use your own OpenAI account instead, set `OPENAI_API_KEY` yourself.

### Container (any host)

The simplest deployment is the included `Dockerfile` (Playwright base image with Chromium). Any host that runs a
container works (Fly.io, Render, Railway, Cloud Run with a 15-minute request timeout, a VM). Set `OPENAI_API_KEY` and,
`UNTOLD_PASSKEY`, `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` as secrets. The server never exposes credentials to the browser.

Why a Node server rather than a Supabase Edge Function: a full research run takes 6–12 minutes and the PDF is rendered
with headless Chromium, which Edge Functions (Deno, short wall-clock limits) cannot run. The code is organised so that
each stage can be moved behind its own function later.

## Configuration

See `.env.example`. Required in production: `OPENAI_API_KEY`, `UNTOLD_PASSKEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`.
Notable: `UNTOLD_CHAIN` (`inline` | `http`), `UNTOLD_STAGE_BUDGET_SECONDS`, `UNTOLD_MAX_CONCURRENT_JOBS`,
`UNTOLD_MODEL` / `UNTOLD_FAST_MODEL` / `UNTOLD_SNAPSHOT_MODEL` (the Snapshot tier's model, default the fast model), `UNTOLD_UPLOAD_MAX_MB`, `UNTOLD_REQUEST_MAX_MB`, `CHROMIUM_PATH`.

## Scope

v0.1: the one-screen flow, the seven-stage pipeline with five specialist roles, brand and photograph extraction with
provenance rules, the 9-page editorial PDF, retry without losing input.
v0.2: passkey sign-in, persistent history, background processing with suspend/resume, tiers and "go deeper".

Not built: user accounts, CRM, subscriptions.

## Verified in testing

Internal test runs on 9–10 December 2026 with real research (no placeholders):

- **Identity matching**: "Jose Dominic, CGH Earth, Kochi" resolved at 95% confidence; "Kochouseph Chittilappilly, V-Guard" at 99%. A deliberately vague "Thomas, Kochi" stopped before research with candidate matches and questions for the user.
- **Research quality / citations**: 31–32 findings per subject from 18–23 public sources (official sites, interviews, awards pages, registries), 16–26 web searches, every finding classified and source-referenced; namesakes explicitly excluded.
- **Narrative differentiation**: two directions with different audiences and value propositions, plus a recorded critical review and provisional recommendation.
- **Brand extraction**: logo, eight brand colours and site fonts extracted from cghearth.com and turned into the palette; graceful typographic fallback when a website is unreachable.
- **Vercel step chain, 10 December 2026** (v0.1 relay design, since replaced by the background chain that reuses the same suspend/resume mechanism): full browser run on a 390 px viewport with one request per stage: 7 stages, PDF downloaded from the browser's memory, no console errors (Jose Dominic: 708 s, 1.5 MB PDF). A second run with a deliberately short 100 s step budget: the research stage alone spanned six requests via OpenAI background mode, resumed each time, and the run finished in 946 s over 18 requests (Kochouseph Chittilappilly, 0.9 MB PDF). The ambiguous "Thomas, Kochi" request stopped after one relay step with candidates and questions. On the live Vercel deployment the same subject completed all 7 stages in 846 s, with the research stage resuming across two invocations.
- **v0.2 dashboard, 14 December 2026** (local server, HTTP step chain with a 100 s budget, in-memory store): wrong passkey rejected, sign-in, snapshot of Jose Dominic ready in 27 s with six sourced facts, navigation away and page reload mid-run, "Go deeper: Brief" producing the edition in 448 s across 11 chained steps (two per stage where the budget ran out), PDF download through the session cookie, history listing both runs. Not verified from the build session: the Supabase store itself (no key available here); the first production run after deployment confirms it.
- **Photograph selection**: a Wikipedia lead image with an exact title match was accepted as the cover portrait after a vision check; pages without a name-tied image yielded no portrait (typographic cover) rather than a guess.
- **PDF formatting**: 9 A4 pages, bundled fonts, auto-fit, no overflow.
- **Download**: end-to-end in a headless browser on a 390px mobile viewport: input → seven live stages → "Edition ready" → PDF downloaded (valid `%PDF`), no console errors. A full run took 10–17 minutes.
