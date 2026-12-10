// UNTOLD BRAIN v0.1 — server. One research endpoint, one status endpoint, one protected PDF download.
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { createJob, getJob, publicView, runningCount } from './jobs.js';
import { runPipeline, prepareRetry } from './pipeline.js';
import { prepareUploads } from './uploads.js';
import { closeBrowser } from './pdf/render.js';

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
// Trust one reverse-proxy hop by default (container hosts); set UNTOLD_TRUST_PROXY=0 when exposed directly.
const trustProxy = process.env.UNTOLD_TRUST_PROXY ?? '1';
app.set('trust proxy', trustProxy === 'true' ? true : Number(trustProxy));
app.use(express.json({ limit: '200kb' }));

// --- minimal security headers ---
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

// --- rate limiting (per IP, sliding hour) ---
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

app.get('/api/health', (req, res) => {
  res.json({ ok: true, version: '0.1.0', model: config.model, aiConfigured: config.openaiKeyPresent, accessCodeRequired: Boolean(config.accessCode) });
});

app.post('/api/jobs', requireAccess, upload.array('files', config.uploadMaxFiles), async (req, res) => {
  try {
    const raw = String(req.body?.text || '').trim();
    if (raw.length < 3) return res.status(400).json({ error: 'Please enter at least a name.' });
    if (raw.length > 8000) return res.status(400).json({ error: 'Input is too long (8000 characters max).' });
    if (rateLimited(req.ip)) return res.status(429).json({ error: 'Too many research requests from this network in the last hour. Please try again later.' });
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

app.get('/api/jobs/:id', (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found or expired.' });
  res.json(publicView(job));
});

app.post('/api/jobs/:id/retry', requireAccess, (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found or expired.' });
  if (job.status !== 'failed') return res.status(409).json({ error: 'Only failed jobs can be retried.' });
  if (runningCount() >= config.rateLimit.maxConcurrentJobs) return res.status(503).json({ error: 'Busy; retry in a few minutes.' });
  prepareRetry(job);
  keepAlive(runPipeline(job).catch((e) => console.error(`[job ${job.id}] pipeline crashed`, e)));
  res.status(202).json(publicView(job));
});

// Unguessable: 128-bit job id AND a separate 192-bit download token.
app.get('/api/jobs/:id/pdf', (req, res) => {
  const job = getJob(req.params.id);
  if (!job || !job.result || req.query.t !== job.downloadToken) return res.status(404).json({ error: 'Not found.' });
  res.setHeader('Cache-Control', 'no-store');
  res.download(job.result.pdfPath, job.result.filename);
});

// Multer / generic errors
app.use((err, req, res, next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Each file must be under ${Math.round(config.uploadMaxBytes / 1048576)} MB.` });
  if (err?.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: `At most ${config.uploadMaxFiles} files.` });
  console.error(err);
  res.status(500).json({ error: 'Unexpected server error.' });
});

// --- static frontend (built PWA) ---
const dist = path.resolve(serverDir, '../../web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: 'index.html', maxAge: '1h', setHeaders: (res, p) => { if (p.endsWith('sw.js') || p.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  app.get('/', (req, res) => res.type('text').send('UNTOLD BRAIN API running. Build the web app (cd web && npm run build) to serve the UI.'));
}

if (!config.openaiKeyPresent) console.warn('[warn] OPENAI_API_KEY is not set; research requests will fail.');
const server = app.listen(config.port, () => console.log(`UNTOLD BRAIN listening on http://localhost:${config.port} (model ${config.model})`));
server.setTimeout(0);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await closeBrowser(); server.close(() => process.exit(0)); });
