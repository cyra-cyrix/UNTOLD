# UNTOLD BRAIN — deployment handoff

Everything in this repository is built and tested; only the hosting step is left. Pick ONE host.
Branch with the finished code: `claude/untold-brain-mvp-db56i1` (merge it into `main` first if the host
only imports the default branch; `main` currently holds just the initial commit).

## Option A — Vercel (fastest, free Hobby plan works)

The app runs in "relay" mode on Vercel: one request per stage, nothing stored on the server.

1. https://vercel.com/new → **Import Git Repository** → `cyra-cyrix/UNTOLD` (install Vercel's GitHub app if asked).
   Framework **Other**. Do not change build settings: `vercel.json` has them.
2. If the code is not on `main` yet: after the first deploy go to **Settings → Git → Production Branch** and set
   `claude/untold-brain-mvp-db56i1`, then **Deployments → Redeploy**.
3. **Settings → Environment Variables**: add `OPENAI_API_KEY` (required). Add `UNTOLD_ACCESS_CODE` only if access
   should be restricted (the UI then asks for it). Redeploy after changing variables.
4. **Settings → Functions**: Fluid compute must be on (default). Pro plan: raise `maxDuration` in `vercel.json` to 800.
5. Check `https://<project>.vercel.app/api/health` → `"ok":true`, `"mode":"relay"`, `"aiConfigured":true`.
6. Test with: `Jose Dominic, CGH Earth, Kochi, https://www.cghearth.com`. A run takes roughly 10–15 minutes. The app can
   be left and reopened: progress is saved on the device and the research resumes where it stopped (the stage only
   advances while the app is open). The PDF is saved on the device and listed under “Previous editions”.

If the last stage reports that no Chromium could be found, set `CHROMIUM_PACK_URL` to the `.tar` pack of the
`@sparticuz/chromium` release that matches the version in `package.json` (GitHub: Sparticuz/chromium → Releases).

## Option B — Netlify (background jobs: the research keeps running on the server while the phone is locked or the app is closed; AI Gateway supplies the OpenAI key)

1. Netlify team must have usage allowance left (the free team used it up on 10 Dec 2026).
2. Existing project `untold-brain` → **Project configuration → Build & deploy → Continuous deployment →
   Link repository** → `cyra-cyrix/UNTOLD`, production branch `claude/untold-brain-mvp-db56i1`.
   Settings come from `netlify.toml`. Or create a new project from the repo with the same settings.
3. Env vars: none required on credit-based plans (AI Gateway sets `OPENAI_API_KEY`); otherwise set it.
   Optional `UNTOLD_ACCESS_CODE`.
4. Check `https://<site>.netlify.app/api/health` → `"mode":"server"`.

## Option C — any Docker host (Render, Railway, Fly.io, Cloud Run, a VM)

`Dockerfile` at the root; port 8787; set `OPENAI_API_KEY` (and optional `UNTOLD_ACCESS_CODE`). Give the
container at least 1 GB RAM (Chromium renders the PDF) and a request timeout of 60 s or more. Runs in server mode.

## What to tell testers

Public information only; results are preliminary research, not a verified biography. Each run costs OpenAI
usage (roughly one long research session), rate-limited to 5 runs per IP per hour and 2 at a time.
