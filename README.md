# UNTOLD BRAIN v0.1

Internal AI-powered human storytelling research tool for **UNTOLD PEOPLE**, Kochi, Kerala, India.

Give it a person's name and whatever you know (company, website, public profile links, notes, optional logo/photos/documents).
It researches the public record, analyses the person's business and regional context, debates two competing storytelling
directions and produces one premium editorial PDF (8–9 pages, A4) for immediate download.

One screen. No accounts, no database, no dashboard. The phone (or laptop) itself remembers: the run in progress and every
finished edition, PDF included, are kept in the browser's own storage (IndexedDB) so the team can leave while the research
runs, come back later, and re-download earlier editions. Nothing is stored on the server.

## How it works

```
web/      React + Vite PWA (one screen: input → honest progress → PDF download; src/store.js = on-device storage)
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
  src/relay.js             Relay mode: one stage per request, the browser carries the state (Vercel)
  src/app.js               HTTP API + rate limiting + static PWA
  src/index.js             Long-lived server entry (local, Docker, Netlify Server)
  bin/run-cli.js           Internal test harness: runs the whole pipeline from the command line
api/index.mjs              Vercel Functions entry (relay mode)
```

Two execution modes share the same stages (`GET /api/health` reports which one is active):

- **server** (default): `POST /api/jobs` starts a background job; the browser polls it. For hosts that keep a Node
  process alive for the 6–12 minutes a run takes (Docker, a VM, Netlify Server).
- **relay** (automatic on Vercel, or `UNTOLD_MODE=relay`): a request may only last a few minutes and no memory is shared
  between requests, so each of the seven stages runs in its own request. The server streams progress, returns the updated
  research state, and the browser sends it back for the next stage. The PDF comes back inside the last response and is
  saved on the device. Nothing is stored on the server, not even temporarily. Every AI call runs in OpenAI background
  mode and the server tells the browser the task id the moment it starts (`{"type":"resume"}` lines in the stream), so
  a step cut off by a locked phone or a closed app resumes that very task on the next attempt instead of starting the
  stage again.

### Leaving and coming back (on-device storage)

- The active run is written to IndexedDB after every step and every progress message; the request text is kept as a
  draft while typing. Opening the app again shows the run exactly where it was and continues it: in server mode it
  polls the job (which kept running on the server); in relay mode it posts the saved state, including the ids of the
  AI tasks still running, so the research carries on from the same point. When the app regains focus or the network
  returns, an interrupted relay step restarts by itself.
- A finished edition (summary, page count and the PDF file) is stored on the device under “Previous editions” on the
  home screen: download or share it again, reuse its request text, or delete it. Server-mode PDFs are fetched and
  stored as soon as the job finishes, so they outlive the server's two-hour TTL.
- The screen is kept awake while a relay run is on screen (Wake Lock, where the browser allows it).
- Storage is per browser/profile on that device. Clearing site data removes it. No Supabase, no accounts.

Each role is a separate module with its own prompt and strict JSON schema so it can later become an independent agent.

### Factual integrity

Every important statement carries one of `VERIFIED`, `REPORTED`, `UNKNOWN`, `INTERPRETATION`, `CREATIVE IDEA` and
source URLs. The PDF shows the classification tags, numbered source references, and a notice that the edition is preliminary
research from publicly accessible information, not a verified biography. Founder photographs are used only when they were
uploaded by the requester or their provenance ties them to the exact person (official page, named caption, Wikipedia article
with the same title) and a vision check confirms a single-person portrait. Otherwise the cover is typographic.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Server status, model, whether an access code is required |
| `POST` | `/api/jobs` | multipart: `text` (required), `files[]` (optional). Returns a job (202). Rate-limited. |
| `GET` | `/api/jobs/:id` | Stage-by-stage progress, events, errors, `needsInput`, result |
| `POST` | `/api/jobs/:id/retry` | Resume a failed job from the failed stage with the preserved input |
| `GET` | `/api/jobs/:id/pdf?t=<token>` | Download. Needs the 128-bit job id **and** a separate 192-bit token. |
| `POST` | `/api/relay/start` | Relay mode. multipart as above; returns `{ view, state }` without running anything. |
| `POST` | `/api/relay/step` | Relay mode. JSON `{ state }`; runs the next stage and streams NDJSON progress lines, ending with `{ type: "done", view, state }`. The final step carries the PDF as base64. A failed stage is retried by posting the same state again. |

Server mode: jobs, uploads and PDFs are kept in memory / a temp directory and purged after `UNTOLD_JOB_TTL_MINUTES`
(default 120). Relay mode: nothing is kept between requests. Nothing is written to a database on the server. Submitted
text is never logged. The browser keeps its own copy of runs and editions on the device (see above).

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

### Vercel via GitHub (configured)

The repo carries `vercel.json` and `api/index.mjs`. On Vercel the app runs in **relay mode** (see above) because a
function invocation is capped at 300 s on Hobby / 800 s on Pro, request bodies at 4.5 MB, and nothing survives between
invocations. The PWA is served by Vercel's CDN from `web/dist`; every `/api/*` request goes to the function.

1. Vercel dashboard → **Add New → Project → Import Git Repository** → choose `cyra-cyrix/UNTOLD` (install the Vercel
   GitHub app for the account if asked). Leave the framework as *Other*; build command, output directory and function
   settings come from `vercel.json`. Set the production branch to `claude/untold-brain-mvp-db56i1` (Settings → Git) or
   merge to `main` first.
2. **Environment variables**: `OPENAI_API_KEY` (required) and `UNTOLD_ACCESS_CODE` (recommended for an internal tool).
   Redeploy after changing them.
3. **Fluid compute** must be on (Settings → Functions; it is the default for new projects). It allows streaming
   responses and the 300 s duration. On a Pro plan raise `maxDuration` in `vercel.json` to 800 for more headroom: the
   research and analysis stages take 2–4 minutes each with 15–25 web searches.
4. Each push to the production branch deploys automatically; other branches get preview URLs.

Trade-offs in relay mode: the browser drives the run, so a stage only advances while the app is open (the AI task that
is running keeps going on the AI service meanwhile, and the app resumes it when reopened); uploads are limited to about
3 MB in total (photographs are downscaled in the browser first); per-IP rate limiting is per function instance, so the
access code is the real gate; and there is no server download link: the PDF is saved on the device. PDF rendering uses
the Lambda-style Chromium build (`@sparticuz/chromium`) inside the function.

### Netlify (configured)

The repo carries `netlify.toml` and `netlify/server/index.mjs`, so it runs on **Netlify Server** (long-lived Node, Early
Access) with the PWA served from `web/dist`. PDF rendering uses a Lambda-style Chromium build (`@sparticuz/chromium`) when
no system Chromium is present. Jobs are kept in memory on the single instance; the instance stays alive while a job runs
(`waitUntil`) and stops after five idle minutes.

1. In the Netlify project, set `OPENAI_API_KEY` (scope: Functions/Runtime) and optionally `UNTOLD_ACCESS_CODE`.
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
for an internal team, `UNTOLD_ACCESS_CODE` as secrets. The server never exposes credentials to the browser.

Why a Node server rather than a Supabase Edge Function: a full research run takes 6–12 minutes and the PDF is rendered
with headless Chromium, which Edge Functions (Deno, short wall-clock limits) cannot run. The code is organised so that
each stage can be moved behind its own function later.

## Configuration

See `.env.example`. Notable: `UNTOLD_MODE` (`server` | `relay`), `UNTOLD_STAGE_BUDGET_SECONDS` (relay: LLM timeout per
stage), `UNTOLD_MODEL` / `UNTOLD_FAST_MODEL`, `UNTOLD_ACCESS_CODE`, `UNTOLD_RATE_PER_IP_PER_HOUR`, `UNTOLD_MAX_CONCURRENT_JOBS`,
`UNTOLD_JOB_TTL_MINUTES`, `UNTOLD_UPLOAD_MAX_MB`, `UNTOLD_REQUEST_MAX_MB`, `CHROMIUM_PATH`.

## Scope of v0.1

Built: the one-screen PWA with on-device history and resume, the seven-stage research pipeline with five specialist
roles, brand and photograph extraction with provenance rules, the 9-page editorial PDF, retry without losing input, rate
limiting, unguessable download links, temporary-only data handling on the server.

Speed: in server mode the website inspection, photograph retrieval and vision pass start during the analysis stage
instead of after the council; the editorial council runs at medium reasoning effort; relay polling is every 2 s.

Not built on purpose: registration, authentication, CRM, dashboards, subscriptions, persistent storage.

## Verified in testing (v0.1)

Internal test runs on 9–10 December 2026 with real research (no placeholders):

- **Identity matching**: "Jose Dominic, CGH Earth, Kochi" resolved at 95% confidence; "Kochouseph Chittilappilly, V-Guard" at 99%. A deliberately vague "Thomas, Kochi" stopped before research with candidate matches and questions for the user.
- **Research quality / citations**: 31–32 findings per subject from 18–23 public sources (official sites, interviews, awards pages, registries), 16–26 web searches, every finding classified and source-referenced; namesakes explicitly excluded.
- **Narrative differentiation**: two directions with different audiences and value propositions, plus a recorded critical review and provisional recommendation.
- **Brand extraction**: logo, eight brand colours and site fonts extracted from cghearth.com and turned into the palette; graceful typographic fallback when a website is unreachable.
- **Relay mode (Vercel architecture), 10 December 2026**: full browser run on a 390 px viewport with one request per stage: 7 stages, PDF downloaded from the browser's memory, no console errors (Jose Dominic: 708 s, 1.5 MB PDF). A second run with a deliberately short 100 s step budget: the research stage alone spanned six requests via OpenAI background mode, resumed each time, and the run finished in 946 s over 18 requests (Kochouseph Chittilappilly, 0.9 MB PDF). The ambiguous "Thomas, Kochi" request stopped after one relay step with candidates and questions. Not yet verified: the actual Vercel deployment (no Vercel access from the build session); the configuration follows Vercel's documented limits.
- **Photograph selection**: a Wikipedia lead image with an exact title match was accepted as the cover portrait after a vision check; pages without a name-tied image yielded no portrait (typographic cover) rather than a guess.
- **PDF formatting**: 9 A4 pages, bundled fonts, auto-fit, no overflow.
- **Download**: end-to-end in a headless browser on a 390px mobile viewport: input → seven live stages → "Edition ready" → PDF downloaded (valid `%PDF`), no console errors. A full run took 10–17 minutes.
- **Leave and come back, 11 December 2026** (headless Chromium, 390 px, against the real server with a stubbed OpenAI endpoint and against a fast fake backend): a relay step interrupted by closing the app resumed the same background task on reopening (one task created, polled across both attempts); the run in progress, the finished edition and its PDF survived page reloads; a server-mode PDF stayed downloadable from the device after the server had forgotten the job; an unfinished job that expired on the server was reported as such with the request text kept.
