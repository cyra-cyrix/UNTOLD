# UNTOLD BRAIN v0.1

Internal AI-powered human storytelling research tool for **UNTOLD PEOPLE**, Kochi, Kerala, India.

Give it a person's name and whatever you know (company, website, public profile links, notes, optional logo/photos/documents).
It researches the public record, analyses the person's business and regional context, debates two competing storytelling
directions and produces one premium editorial PDF (8–9 pages, A4) for immediate download.

One screen. No accounts, no database, no dashboard.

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
  src/jobs.js              In-memory job store with TTL purge (no persistence)
  src/index.js             HTTP API + rate limiting + static PWA
  bin/run-cli.js           Internal test harness: runs the whole pipeline from the command line
```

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

Jobs, uploads and PDFs are kept in memory / a temp directory and purged after `UNTOLD_JOB_TTL_MINUTES` (default 120).
Nothing is written to a database. Submitted text is never logged.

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

See `.env.example`. Notable: `UNTOLD_MODEL` / `UNTOLD_FAST_MODEL`, `UNTOLD_ACCESS_CODE`, `UNTOLD_RATE_PER_IP_PER_HOUR`,
`UNTOLD_MAX_CONCURRENT_JOBS`, `UNTOLD_JOB_TTL_MINUTES`, `CHROMIUM_PATH`.

## Scope of v0.1

Built: the one-screen PWA, the seven-stage research pipeline with five specialist roles, brand and photograph extraction
with provenance rules, the 9-page editorial PDF, retry without losing input, rate limiting, unguessable download links,
temporary-only data handling.

Not built on purpose: registration, authentication, CRM, dashboards, subscriptions, persistent storage.

## Verified in testing (v0.1)

Internal test runs on 9–10 December 2026 with real research (no placeholders):

- **Identity matching**: "Jose Dominic, CGH Earth, Kochi" resolved at 95% confidence; "Kochouseph Chittilappilly, V-Guard" at 99%. A deliberately vague "Thomas, Kochi" stopped before research with candidate matches and questions for the user.
- **Research quality / citations**: 31–32 findings per subject from 18–23 public sources (official sites, interviews, awards pages, registries), 16–26 web searches, every finding classified and source-referenced; namesakes explicitly excluded.
- **Narrative differentiation**: two directions with different audiences and value propositions, plus a recorded critical review and provisional recommendation.
- **Brand extraction**: logo, eight brand colours and site fonts extracted from cghearth.com and turned into the palette; graceful typographic fallback when a website is unreachable.
- **Photograph selection**: a Wikipedia lead image with an exact title match was accepted as the cover portrait after a vision check; pages without a name-tied image yielded no portrait (typographic cover) rather than a guess.
- **PDF formatting**: 9 A4 pages, bundled fonts, auto-fit, no overflow.
- **Download**: end-to-end in a headless browser on a 390px mobile viewport: input → seven live stages → "Edition ready" → PDF downloaded (valid `%PDF`), no console errors. A full run took 10–17 minutes.
