// Relay mode: for hosts that cap a request at a few minutes and share no memory between requests (Vercel).
// The seven stages run one request at a time; the browser carries the research state between requests and
// receives the finished PDF in the last response. Nothing is stored on the server — not the input, not the PDF.
import crypto from 'node:crypto';
import { STAGES, addEvent } from './jobs.js';
import { config } from './config.js';
import { nextStage, runStage, finishIfComplete, prepareRetry } from './pipeline.js';

const STAGE_STATES = new Set(['pending', 'running', 'done', 'failed', 'skipped']);
const STATUSES = new Set(['queued', 'running', 'needs_input', 'failed', 'done']);
const UPLOAD_KINDS = new Set(['image', 'pdf', 'text']);

export function createRelayState(input) {
  return {
    id: crypto.randomBytes(16).toString('hex'),
    relay: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: 'queued',
    currentStage: null,
    stages: Object.fromEntries(STAGES.map((s) => [s.key, { state: 'pending', startedAt: null, endedAt: null, note: '' }])),
    events: [],
    ctx: { input },
    result: null,
    error: null,
    needsInput: null,
  };
}

/** What the browser renders. The opaque `state` travels separately. */
export function relayView(job) {
  return {
    id: job.id,
    mode: 'relay',
    status: job.status,
    currentStage: job.currentStage,
    stages: STAGES.map((s) => ({ key: s.key, label: s.label, ...job.stages[s.key] })),
    events: job.events.slice(-40),
    error: job.error,
    needsInput: job.needsInput,
    result: job.result
      ? { filename: job.result.filename, pages: job.result.pages, bytes: job.result.bytes, summary: job.result.summary }
      : null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

/** The state sent back to the browser: the PDF (if any) rides along as base64. */
export function relayStateOut(job) {
  const { result, ctx, ...rest } = job;
  const out = { ...rest, result: result ? { filename: result.filename, pages: result.pages, bytes: result.bytes, summary: result.summary, pdfBase64: result.pdfBase64 } : null };
  if (job.status !== 'done') out.ctx = ctx; // once the edition is rendered the research context is no longer needed
  return out;
}

const isDataImage = (v) => typeof v === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v);
const bad = (m) => { const e = new Error(m); e.status = 400; throw e; };

/** Validate a state object posted by the browser. Shape only: the content is the requester's own research. */
export function parseRelayState(raw) {
  if (!raw || typeof raw !== 'object') bad('Missing research state.');
  if (typeof raw.id !== 'string' || !/^[a-f0-9]{32}$/.test(raw.id)) bad('Invalid research state.');
  if (!STATUSES.has(raw.status)) bad('Invalid research state.');
  if (!raw.stages || typeof raw.stages !== 'object') bad('Invalid research state.');
  const stages = {};
  for (const { key } of STAGES) {
    const s = raw.stages[key] || {};
    if (!STAGE_STATES.has(s.state)) bad('Invalid research state.');
    stages[key] = { state: s.state === 'running' ? 'pending' : s.state, startedAt: s.startedAt ?? null, endedAt: s.endedAt ?? null, note: String(s.note || '').slice(0, 400) };
    // Suspended / cached LLM work for a stage that spans several requests.
    if (s.llm && typeof s.llm === 'object' && s.state !== 'done') {
      const pending = {}; const completed = {}; const startedAt = {};
      for (const [k, v] of Object.entries(s.llm.pending || {})) if (typeof v === 'string' && /^resp_[A-Za-z0-9_-]{8,}$/.test(v) && k.length < 80) pending[k] = v;
      for (const [k, v] of Object.entries(s.llm.completed || {})) if (v && typeof v === 'object' && v.data && v.meta && k.length < 80) completed[k] = v;
      for (const [k, v] of Object.entries(s.llm.startedAt || {})) if (Number.isFinite(v) && k.length < 80) startedAt[k] = v;
      stages[key].llm = { pending, completed, startedAt };
    }
  }
  const ctx = raw.ctx;
  if (!ctx || typeof ctx !== 'object' || !ctx.input || typeof ctx.input.raw !== 'string') bad('Invalid research state.');
  if (ctx.input.raw.length > 8000) bad('Input is too long.');
  const uploads = [];
  for (const u of Array.isArray(ctx.input.uploads) ? ctx.input.uploads.slice(0, config.uploadMaxFiles) : []) {
    if (!u || !UPLOAD_KINDS.has(u.kind)) continue;
    const base = { name: String(u.name || 'file').slice(0, 120), mime: String(u.mime || '').slice(0, 80), size: Number(u.size) || 0, kind: u.kind };
    if (u.kind === 'image') { if (!isDataImage(u.dataUrl)) continue; uploads.push({ ...base, dataUrl: u.dataUrl }); }
    else uploads.push({ ...base, text: String(u.text || '').slice(0, 20000) });
  }
  // Design assets are embedded into the PDF HTML: accept only image data URLs.
  if (ctx.design?.assets) {
    const a = ctx.design.assets;
    if (a.logo && !isDataImage(a.logo.dataUrl)) a.logo = null;
    if (a.portrait && !isDataImage(a.portrait.dataUrl)) a.portrait = null;
    if (Array.isArray(a.company)) a.company = a.company.filter((c) => isDataImage(c?.dataUrl));
  }
  const events = Array.isArray(raw.events) ? raw.events.slice(-200).filter((e) => e && typeof e === 'object') : [];
  return {
    id: raw.id,
    relay: true,
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Date.now(),
    status: raw.status,
    currentStage: null,
    stages,
    events,
    ctx: { ...ctx, input: { raw: ctx.input.raw, region: String(ctx.input.region || config.defaultRegion).slice(0, 120), uploads } },
    result: null,
    error: raw.error && typeof raw.error === 'object' ? { stage: String(raw.error.stage || ''), message: String(raw.error.message || '').slice(0, 300) } : null,
    needsInput: null,
  };
}

/** Run the next stage of a relayed job. Resolves when the stage has finished (any outcome). */
export async function runRelayStep(job, onEvent) {
  if (job.status === 'done') return job;
  if (job.status === 'failed') prepareRetry(job);
  job.status = 'running';
  job.error = null;
  job.needsInput = null;
  const key = nextStage(job);
  if (!key) { finishIfComplete(job); return job; }
  const outcome = await runStage(job, key, onEvent);
  if (outcome === 'continue') { if (!finishIfComplete(job)) job.status = 'running'; }
  return job; // 'pending' → running (same stage next step), 'stop' → needs_input, 'failed' → failed (set by runStage)
}
