// UNTOLD BRAIN v0.2 — HTTP app: passkey session, run history, background processing, PDF downloads.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { store } from './store.js';
import { prepareUploads } from './uploads.js';
import { readJsonBody, filesFromJson } from './http.js';
import { authConfigured, requireAuth, requireInternal, issueSession, clearSession, hasValidSession, checkPasskey } from './auth.js';
import { createRun, retryRun, deeperRun, deleteRun, advance, watchdog, runView, keepAlive } from './runs.js';
import { TIER_STAGES } from './jobs.js';

const serverDir = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  const trustProxy = process.env.UNTOLD_TRUST_PROXY ?? '1';
  app.set('trust proxy', trustProxy === 'true' ? true : Number(trustProxy));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Base URL of this deployment, for chain calls back into the app.
  const baseUrlOf = (req) => config.selfUrl || `${req.get('x-forwarded-proto') || req.protocol}://${req.get('x-forwarded-host') || req.get('host')}`;
  const json = (req, limit = 256 * 1024) => readJsonBody(req, limit);
  const fail = (res, e) => res.status(e.status || 500).json({ error: e.status ? e.message : 'Unexpected server error.' });

  // Login attempts: small per-IP budget per hour (per instance).
  const attempts = new Map();
  function tooManyAttempts(ip) {
    const t = Date.now();
    const list = (attempts.get(ip) || []).filter((x) => t - x < 3600_000);
    attempts.set(ip, list);
    if (list.length >= 20) return true;
    list.push(t);
    return false;
  }

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      version: '0.2.0',
      chain: config.chain,
      store: store.kind,
      model: config.model,
      aiConfigured: config.openaiKeyPresent,
      passkeyConfigured: authConfigured(),
      authenticated: hasValidSession(req),
      maxFileMb: Math.round(config.uploadMaxBytes / 1048576),
      maxRequestMb: Math.round(config.requestMaxBytes / 1048576),
      tiers: Object.keys(TIER_STAGES),
    });
  });

  // ---------------- auth ----------------
  app.post('/api/auth/login', async (req, res) => {
    try {
      if (!authConfigured()) return res.status(503).json({ error: 'UNTOLD_PASSKEY is not configured on the server.' });
      if (tooManyAttempts(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in an hour.' });
      const body = await json(req, 4096);
      if (!checkPasskey(body?.passkey)) return res.status(401).json({ error: 'That passkey is not right.' });
      issueSession(res, req);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });
  app.post('/api/auth/logout', (req, res) => { clearSession(res); res.json({ ok: true }); });
  app.get('/api/auth/me', (req, res) => res.json({ authenticated: hasValidSession(req), passkeyConfigured: authConfigured() }));

  // ---------------- runs ----------------
  app.get('/api/runs', requireAuth, async (req, res) => {
    try {
      const rows = await store.list({ limit: 300 });
      keepAlive(watchdog(baseUrlOf(req)));
      res.json({ runs: rows.map((r) => runView(r)) });
    } catch (e) { fail(res, e); }
  });

  // JSON: { text, tier, files: [{ name, type, size, dataBase64 }] }
  app.post('/api/runs', requireAuth, async (req, res) => {
    try {
      const body = await json(req, config.requestMaxBytes * 1.4 + 65536);
      const raw = String(body?.text || '').trim();
      const tier = TIER_STAGES[body?.tier] ? body.tier : 'full';
      if (raw.length < 3) return res.status(400).json({ error: 'Please enter at least a name.' });
      if (raw.length > 8000) return res.status(400).json({ error: 'Input is too long (8000 characters max).' });
      const files = filesFromJson(body?.files, { maxFiles: config.uploadMaxFiles, maxFileBytes: config.uploadMaxBytes });
      if (files.reduce((n, f) => n + f.size, 0) > config.requestMaxBytes) return res.status(413).json({ error: `Files are too large: keep the total under ${Math.round(config.requestMaxBytes / 1048576)} MB.` });
      const uploads = await prepareUploads(files);
      const row = await createRun({ raw, uploads, tier, baseUrl: baseUrlOf(req) });
      res.status(202).json(runView(row, { detail: true }));
    } catch (e) { fail(res, e); }
  });

  app.get('/api/runs/:id', requireAuth, async (req, res) => {
    try {
      const row = await store.get(req.params.id);
      if (!row) return res.status(404).json({ error: 'Run not found.' });
      if (['queued', 'running'].includes(row.status)) keepAlive(watchdog(baseUrlOf(req)));
      res.json(runView(row, { detail: true }));
    } catch (e) { fail(res, e); }
  });

  app.post('/api/runs/:id/retry', requireAuth, async (req, res) => {
    try {
      const row = await retryRun(req.params.id, baseUrlOf(req));
      if (!row) return res.status(404).json({ error: 'Run not found.' });
      res.status(202).json(runView(row, { detail: true }));
    } catch (e) { fail(res, e); }
  });

  app.post('/api/runs/:id/deeper', requireAuth, async (req, res) => {
    try {
      const body = await json(req, 4096);
      const tier = body?.tier === 'brief' ? 'brief' : 'full';
      const row = await deeperRun(req.params.id, tier, baseUrlOf(req));
      if (!row) return res.status(404).json({ error: 'Run not found.' });
      res.status(202).json(runView(row, { detail: true }));
    } catch (e) { fail(res, e); }
  });

  app.delete('/api/runs/:id', requireAuth, async (req, res) => {
    try {
      const ok = await deleteRun(req.params.id);
      res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Run not found.' });
    } catch (e) { fail(res, e); }
  });

  app.get('/api/runs/:id/pdf', requireAuth, async (req, res) => {
    try {
      const row = await store.get(req.params.id);
      if (!row || !row.pdf_path) return res.status(404).json({ error: 'No PDF for this run.' });
      const buf = await store.getPdf(row.pdf_path);
      if (!buf) return res.status(404).json({ error: 'PDF not found in storage.' });
      const name = (row.summary?.filename || row.state?.result?.filename || 'UNTOLD-edition.pdf').replace(/[^\w.-]+/g, '-');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${name}"`);
      res.send(buf);
    } catch (e) { fail(res, e); }
  });

  // Internal: one processing step. Responds at once; the work continues in the background of this invocation.
  app.post('/api/runs/:id/advance', requireInternal, async (req, res) => {
    let body = {};
    try { body = (await json(req, 4096)) || {}; } catch { /* no body */ }
    res.status(202).json({ ok: true });
    keepAlive(advance(req.params.id, body.baseUrl || baseUrlOf(req)));
  });

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Unexpected server error.' });
  });

  // --- static frontend (built PWA); on Vercel the CDN serves web/dist and only /api/* reaches this app ---
  const dist = path.resolve(serverDir, '../../web/dist');
  if (!config.onVercel && fs.existsSync(dist)) {
    app.use(express.static(dist, { index: 'index.html', maxAge: '1h', setHeaders: (res, p) => { if (p.endsWith('sw.js') || p.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
    app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
  } else if (!config.onVercel) {
    app.get('/', (req, res) => res.type('text').send('UNTOLD BRAIN API running. Build the web app (cd web && npm run build) to serve the UI.'));
  }

  if (!config.openaiKeyPresent) console.warn('[warn] OPENAI_API_KEY is not set; research requests will fail.');
  if (!authConfigured()) console.warn('[warn] UNTOLD_PASSKEY is not set; the app is locked until it is.');
  return app;
}
