# UNTOLD BRAIN — deployment handoff

Everything in this repository is built and tested; only the hosting step is left. Pick ONE host.
Branch with the finished code: `claude/untold-brain-mvp-db56i1` (merge it into `main` first if the host
only imports the default branch; `main` currently holds just the initial commit).

## Option A — Vercel (fastest, free Hobby plan works)

Runs are processed in the background as a chain of short function invocations; history and PDFs live in Supabase.

1. https://vercel.com/new → **Import Git Repository** → `cyra-cyrix/UNTOLD` (install Vercel's GitHub app if asked).
   Framework **Other**. Do not change build settings: `vercel.json` has them.
2. If the code is not on `main` yet: after the first deploy go to **Settings → Git → Production Branch** and set
   `claude/untold-brain-mvp-db56i1`, then **Deployments → Redeploy**.
3. **Settings → Environment Variables** (all required): `OPENAI_API_KEY`; `UNTOLD_PASSKEY` (the team passkey everyone
   signs in with); `SUPABASE_URL` = `https://nbqrhjajkpgwsmzhyqrf.supabase.co`; `SUPABASE_SERVICE_KEY` = the secret key
   from Supabase → project `Ai---Interview` (organization CYRA) → Project Settings → API Keys (starts with `sb_secret_`; the legacy
   `service_role` JWT also works). Redeploy after changing variables.
4. **Settings → Functions**: Fluid compute must be on (default). Pro plan: raise `maxDuration` in `vercel.json` to 800.
5. Check `https://<project>.vercel.app/api/health` → `"ok":true`, `"store":"supabase"`, `"passkeyConfigured":true`,
   `"aiConfigured":true`.
6. Sign in with the passkey, start a **Snapshot** for `Jose Dominic, CGH Earth, Kochi, https://www.cghearth.com`
   (about a minute), then "Go deeper". You can close the tab; results appear in History.

If the last stage reports that no Chromium could be found, set `CHROMIUM_PACK_URL` to the `.tar` pack of the
`@sparticuz/chromium` release that matches the version in `package.json` (GitHub: Sparticuz/chromium → Releases).

## Option B — Netlify (background jobs: the phone can lock mid-run; AI Gateway supplies the OpenAI key)

1. Netlify team must have usage allowance left (the free team used it up on 10 Dec 2026).
2. Existing project `untold-brain` → **Project configuration → Build & deploy → Continuous deployment →
   Link repository** → `cyra-cyrix/UNTOLD`, production branch `claude/untold-brain-mvp-db56i1`.
   Settings come from `netlify.toml`. Or create a new project from the repo with the same settings.
3. Env vars: `UNTOLD_PASSKEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`; `OPENAI_API_KEY` unless the AI Gateway
   supplies it. Set `UNTOLD_CHAIN=inline`.
4. Check `https://<site>.netlify.app/api/health` → `"chain":"inline"`, `"store":"supabase"`.

## Option C — any Docker host (Render, Railway, Fly.io, Cloud Run, a VM)

`Dockerfile` at the root; port 8787; set `OPENAI_API_KEY`, `UNTOLD_PASSKEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`. Give the
container at least 1 GB RAM (Chromium renders the PDF) and a request timeout of 60 s or more. Runs in server mode.

## What to tell testers

Public information only; results are preliminary research, not a verified biography. Each full run costs OpenAI
usage (roughly one long research session); a snapshot about a twentieth of that. Two runs process at a time; others queue.
