// UNTOLD BRAIN v0.1 — HTTP app. Two execution modes share the same seven stages:
//   server: POST /api/jobs starts a background job, GET /api/jobs/:id polls it, GET /api/jobs/:id/pdf downloads (long-lived hosts).
//   relay:  POST /api/relay/start prepares the input, POST /api/relay/step runs ONE stage per request and streams
//           progress; the browser carries the state and receives the PDF in the final step (Vercel and similar).
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { createJob, getJob, publicView, runningCount } from './jobs.js';
import { runPipeline, prepareRetry } from './pipeline.js';
import { prepareUploads } from './uploads.js';
import { createRelayState, relayView, relayStateOut, parseRelayState, runRelayStep } from './relay.js';
import { readJsonBody, filesFromJson } from './http.js';

const serverDir = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Trust one reverse-proxy hop by default (container hosts); set UNTOLD_TRUST_PROXY=0 when exposed directly.
  const trustProxy = process.env.UNTOLD_TRUST_PROXY ?? '1';
  app.set('trust proxy', trustProxy === 'true' ? true : Number(trustProxy));

  app.use((req, res, next) => (req.path.startsWith('/api/relay/') ? next() : express.json({ limit: '200kb' })(req, res, next)));

  // --- minimal security headers ---
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  // --- rate limiting (per IP, sliding hour; per instance) ---
  const hits = new Map();
  function rateLimited(ip) {
    const now = Date.now();
    const list = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
    if (list.length >= config.rateLimit.perIpPerHour) { hits.set(ip, list); return true; }
    list.push(now);
    hits.set(ip, list);
    return false;
  }
  setInterval(() => { const now = Date.now(); for (const [ip, l] of hits) { const f = l.filter((t) => now - t < 3600_000); if (f.length) hits.set(ip, f); else hits.delete(ip); } }, 600_000).unref();

  function requireAccess(req, res, next) {
    if (!config.accessCode) return next();
    const given = req.get('x-untold-access') || req.body?.accessCode || '';
    if (given === config.accessCode) return next();
    res.status(401).json({ error: 'Access code required.' });
  }

  /** Hosts that stop idle instances (Netlify Server) register a waitUntil hook via globalThis.__untoldKeepAlive. */
  function keepAlive(promise) {
    try { globalThis.__untoldKeepAlive?.(promise); } catch (e) { console.warn('[keepAlive]', e.message); }
  }

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.uploadMaxBytes, files: config.uploadMaxFiles } });

  function validateText(req, res) {
    const raw = String(req.body?.text || '').trim();
    if (raw.length < 3) { res.status(400).json({ error: 'Please enter at least a name.' }); return null; }
    if (raw.length > 8000) { res.status(400).json({ error: 'Input is too long (8000 characters max).' }); return null; }
    const total = (req.files || []).reduce((n, f) => n + f.size, 0) + raw.length;
    if (total > config.requestMaxBytes) { res.status(413).json({ error: `Files are too large for this host: keep the total under ${Math.round(config.requestMaxBytes / 1048576)} MB.` }); return null; }
    if (rateLimited(req.ip)) { res.status(429).json({ error: 'Too many research requests from this network in the last hour. Please try again later.' }); return null; }
    return raw;
  }

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      version: '0.1.0',
      mode: config.mode,
      model: config.model,
      aiConfigured: config.openaiKeyPresent,
      accessCodeRequired: Boolean(config.accessCode),
      maxFileMb: Math.round(config.uploadMaxBytes / 1048576),
      maxRequestMb: Math.round(config.requestMaxBytes / 1048576),
      stageBudgetSeconds: config.stageBudgetMs / 1000,
    });
  });

  // ---------------- server mode: background jobs ----------------
  const serverOnly = (req, res, next) => (config.mode === 'server' ? next() : res.status(404).json({ error: 'Background jobs are not available on this host; use the relay endpoints.' }));

  app.post('/api/jobs', serverOnly, requireAccess, upload.array('files', config.uploadMaxFiles), async (req, res) => {
    try {
      const raw = validateText(req, res);
      if (raw === null) return;
      if (runningCount() >= config.rateLimit.maxConcurrentJobs) return res.status(503).json({ error: 'UNTOLD BRAIN is busy with other research right now. Please try again in a few minutes.' });
      const uploads = await prepareUploads(req.files || []);
      const job = createJob({ raw, region: config.defaultRegion, uploads });
      console.log(`[job ${job.id}] created (${raw.length} chars, ${uploads.length} files)`); // no content logged
      keepAlive(runPipeline(job).catch((e) => console.error(`[job ${job.id}] pipeline crashed`, e)));
      res.status(202).json(publicView(job));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/jobs/:id', serverOnly, (req, res) => {
    const job = getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found or expired.' });
    res.json(publicView(job));
  });

  app.post('/api/jobs/:id/retry', serverOnly, requireAccess, (req, res) => {
    const job = getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found or expired.' });
    if (job.status !== 'failed') return res.status(409).json({ error: 'Only failed jobs can be retried.' });
    if (runningCount() >= config.rateLimit.maxConcurrentJobs) return res.status(503).json({ error: 'Busy; retry in a few minutes.' });
    prepareRetry(job);
    keepAlive(runPipeline(job).catch((e) => console.error(`[job ${job.id}] pipeline crashed`, e)));
    res.status(202).json(publicView(job));
  });

  // Unguessable: 128-bit job id AND a separate 192-bit download token.
  app.get('/api/jobs/:id/pdf', serverOnly, (req, res) => {
    const job = getJob(req.params.id);
    if (!job || !job.result || req.query.t !== job.downloadToken) return res.status(404).json({ error: 'Not found.' });
    res.setHeader('Cache-Control', 'no-store');
    res.download(job.result.pdfPath, job.result.filename);
  });

  // ---------------- relay mode: one stage per request ----------------
  // JSON, not multipart: { text, files: [{ name, type, size, dataBase64 }] }. Serverless hosts may pre-read the body,
  // which breaks stream-based multipart parsing; a JSON body is safe either way.
  app.post('/api/relay/start', requireAccess, async (req, res) => {
    try {
      const body = await readJsonBody(req, config.requestMaxBytes * 1.4 + 65536);
      if (config.accessCode && !req.get('x-untold-access') && body?.accessCode !== config.accessCode) return res.status(401).json({ error: 'Access code required.' });
      req.body = { text: body?.text };
      req.files = filesFromJson(body?.files, { maxFiles: config.uploadMaxFiles, maxFileBytes: config.uploadMaxBytes });
      const raw = validateText(req, res);
      if (raw === null) return;
      const uploads = await prepareUploads(req.files);
      const job = createRelayState({ raw, region: config.defaultRegion, uploads });
      console.log(`[relay ${job.id}] started (${raw.length} chars, ${uploads.length} files)`); // no content logged
      res.status(202).json({ view: relayView(job), state: relayStateOut(job) });
    } catch (e) {
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Unexpected server error.' });
    }
  });

  // Streams NDJSON: {"type":"event",...} lines while the stage runs, {"type":"resume",...} control lines carrying the
  // ids/results of AI tasks (so an interrupted step can be resumed), a heartbeat every 10 s, then
  // {"type":"done","view":…,"state":…}. The response starts immediately so host idle timeouts never trip.
  app.post('/api/relay/step', requireAccess, async (req, res) => {
    let job;
    try {
      const body = await readJsonBody(req, config.requestMaxBytes * 1.4 + 2 * 1048576);
      job = parseRelayState(body?.state);
    } catch (e) { return res.status(e.status || 400).json({ error: e.status ? e.message : 'Unexpected server error.' }); }
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const write = (o) => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n'); };
    const heartbeat = setInterval(() => write({ type: 'ping', at: Date.now() }), 10_000);
    const stage = job.stages && Object.keys(job.stages).find((k) => job.stages[k].state !== 'done');
    console.log(`[relay ${job.id}] step ${stage || 'finish'}`);
    try {
      await runRelayStep(job, (e) => {
        // llm_pending / llm_done are control messages for the browser's resume logic, not log lines.
        if (e.type === 'llm_pending' || e.type === 'llm_done') { write({ type: 'resume', stage, event: e }); return; }
        const ev = { at: Date.now(), ...e }; job.events.push(ev); if (job.events.length > 200) job.events.splice(0, job.events.length - 200); job.updatedAt = Date.now(); write({ type: 'event', event: ev });
      });
      write({ type: 'done', view: relayView(job), state: relayStateOut(job) });
    } catch (e) {
      console.error(`[relay ${job.id}] step crashed`, e);
      write({ type: 'error', error: 'Unexpected server error during this step.' });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  // Multer / body / generic errors
  app.use((err, req, res, next) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Each file must be under ${Math.round(config.uploadMaxBytes / 1048576)} MB.` });
    if (err?.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: `At most ${config.uploadMaxFiles} files.` });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The research state is too large for this host. Remove large uploads and try again.' });
    console.error(err);
    res.status(500).json({ error: 'Unexpected server error.' });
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
  return app;
}
