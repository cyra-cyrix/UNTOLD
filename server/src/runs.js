// Run manager: creates runs, processes them stage by stage in the background, and keeps the history.
// A run's full state (stages, events, research context) lives in the store; each step claims the run, runs ONE
// stage and saves. On a long-lived server the next step follows in-process; on Vercel the step triggers the next
// invocation over HTTP. Long OpenAI calls are suspended/resumed across steps (background mode, see llm.js).
import crypto from 'node:crypto';
import { STAGES, STAGE_LABEL, TIER_STAGES, addEvent } from './jobs.js';
import { config } from './config.js';
import { store } from './store.js';
import { nextStage, runStage, finishIfComplete, prepareRetry } from './pipeline.js';
import { internalToken } from './auth.js';
import { netFetch } from './net.js';

const now = () => new Date().toISOString();

/** Hosts that stop idle instances register a waitUntil hook via globalThis.__untoldKeepAlive. */
export function keepAlive(promise) {
  promise.catch((e) => console.error('[runs] background task failed:', e));
  try { globalThis.__untoldKeepAlive?.(promise); } catch (e) { console.warn('[keepAlive]', e.message); }
}

function newState({ id, tier, raw, region, uploads, inherit }) {
  const order = TIER_STAGES[tier];
  const state = {
    id,
    tier,
    chained: true,
    stageOrder: order,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: 'queued',
    currentStage: null,
    stages: Object.fromEntries(order.map((k) => [k, { state: 'pending', startedAt: null, endedAt: null, note: '' }])),
    events: [],
    ctx: { input: { raw, region, uploads }, depth: tier === 'snapshot' ? 'snapshot' : tier === 'brief' ? 'brief' : 'full' },
    result: null,
    error: null,
    needsInput: null,
  };
  if (inherit?.identity && inherit.identity.status === 'confident') {
    // "Go deeper": the identity is already resolved; start at research.
    state.ctx.identity = inherit.identity;
    state.stages.identity = { state: 'done', startedAt: Date.now(), endedAt: Date.now(), note: inherit.identityNote || 'Carried over from the earlier run' };
    addEvent(state, { type: 'info', message: `Identity carried over: ${inherit.identity.person?.full_name || ''}` });
  }
  return state;
}

function rowPatchFromState(state) {
  const person = state.ctx?.identity?.person;
  return {
    status: state.status,
    current_stage: state.currentStage,
    person_name: person?.full_name || null,
    company: person?.company || null,
    location: person?.location || null,
    summary: summaryOf(state),
    error: state.error,
    updated_at: now(),
    state,
  };
}

/** Compact summary stored in its own column so the dashboard list never loads the full state. */
function summaryOf(state) {
  const id = state.ctx?.identity;
  const council = state.ctx?.council;
  const research = state.ctx?.research;
  const s = {
    tier: state.tier,
    person: id?.person?.full_name || null,
    role: id?.person?.role || null,
    company: id?.person?.company || null,
    location: id?.person?.location || null,
    confidence: id?.confidence ?? null,
    identityStatus: id?.status || null,
    headlineFacts: id?.headline_facts?.slice(0, 6) || [],
    publicProfiles: id?.person?.public_profiles?.slice(0, 6) || [],
    keySources: id?.key_sources?.slice(0, 6) || [],
    snapshot: state.ctx?.snapshot || null,
    findings: research?.findings?.length ?? null,
    sources: research?.sources?.length ?? null,
    directions: council?.directions?.map((d) => d.editorial_title) || [],
    recommendation: council?.recommendation?.direction || null,
    sufficientEvidence: council ? council.sufficient_evidence : null,
    coverTitle: state.ctx?.design?.cover_title || null,
    portrait: Boolean(state.ctx?.design?.assets?.portrait),
    logo: Boolean(state.ctx?.design?.assets?.logo),
    pages: state.result?.pages || null,
    filename: state.result?.filename || null,
    needsInput: state.needsInput || null,
  };
  return s;
}

/** What the API returns for one run (list rows have no state; detail rows do). */
export function runView(row, { detail = false } = {}) {
  const st = detail ? row.state : null;
  const v = {
    id: row.id,
    tier: row.tier,
    status: row.status,
    currentStage: row.current_stage,
    currentStageLabel: row.current_stage ? STAGE_LABEL[row.current_stage] : null,
    person: row.person_name,
    company: row.company,
    location: row.location,
    createdAt: Date.parse(row.created_at),
    updatedAt: Date.parse(row.updated_at),
    summary: row.summary || null,
    hasPdf: Boolean(row.pdf_path),
    error: row.error || null,
  };
  if (st) {
    v.inputText = row.input_text;
    v.stages = (st.stageOrder || STAGES.map((s) => s.key)).map((k) => ({ key: k, label: STAGE_LABEL[k], ...st.stages[k] })).map(({ llm, ...rest }) => rest);
    v.events = (st.events || []).slice(-60);
    v.needsInput = st.needsInput || null;
    v.result = st.result ? { filename: st.result.filename, pages: st.result.pages, bytes: st.result.bytes, summary: st.result.summary } : null;
    v.uploads = (st.ctx?.input?.uploads || []).map((u) => ({ name: u.name, kind: u.kind, size: u.size }));
  }
  return v;
}

// ---------------- creation ----------------
export async function createRun({ raw, uploads, tier, baseUrl, inherit }) {
  const id = crypto.randomBytes(16).toString('hex');
  const state = newState({ id, tier, raw, region: config.defaultRegion, uploads, inherit });
  const row = await store.insert({
    id,
    tier,
    status: 'queued',
    current_stage: null,
    person_name: inherit?.identity?.person?.full_name || null,
    company: inherit?.identity?.person?.company || null,
    location: inherit?.identity?.person?.location || null,
    input_text: raw,
    summary: summaryOf(state),
    state,
    pdf_path: null,
    step_started_at: null,
    error: null,
    created_at: now(),
    updated_at: now(),
  });
  console.log(`[run ${id}] created (${tier}, ${raw.length} chars, ${uploads.length} files)`); // no content logged
  await startQueued(baseUrl);
  return row;
}

// ---------------- scheduling ----------------
const inFlight = new Set(); // inline chain: runs being processed in this process

/** Start queued runs while capacity allows. Called after creation, after a run ends, and by the watchdog. */
export async function startQueued(baseUrl) {
  const active = await store.active();
  let running = active.filter((r) => r.status === 'running').length;
  for (const r of active.filter((r) => r.status === 'queued')) {
    if (running >= config.maxRunning) break;
    running += 1;
    kick(r.id, baseUrl);
  }
}

/** Trigger the next step of a run: in-process (long-lived server) or via an HTTP call to this app (Vercel). */
export function kick(id, baseUrl) {
  if (config.chain === 'inline') {
    // Deferred so a step that schedules its own successor has released the in-flight guard first.
    setImmediate(() => { if (!inFlight.has(id)) keepAlive(advance(id, baseUrl)); });
    return;
  }
  const base = config.selfUrl || baseUrl;
  if (!base) { console.error(`[run ${id}] cannot chain: no base URL (set UNTOLD_SELF_URL)`); return; }
  const p = netFetch(`${base}/api/runs/${id}/advance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-untold-internal': internalToken(id) },
    body: JSON.stringify({ baseUrl: base }),
  }).then((res) => { if (!res.ok) console.error(`[run ${id}] chain call → ${res.status}`); return res.text(); });
  keepAlive(p);
}

/** Runs ONE stage of a run (or resumes a suspended one), saves, and schedules what follows. */
export async function advance(id, baseUrl) {
  if (config.chain === 'inline') { if (inFlight.has(id)) return; inFlight.add(id); }
  try {
    const row = await store.claim(id, config.staleStepMs);
    if (!row) return; // finished, deleted, or another step is in progress
    const job = row.state;
    job.chained = true;
    if (job.status === 'failed') prepareRetry(job);
    job.status = 'running';
    job.error = null;
    job.needsInput = null;

    // Heartbeat: flush progress every few seconds so the dashboard shows the research log live.
    let dirty = false; let flushing = null;
    const flush = async () => {
      if (!dirty || flushing) return;
      dirty = false;
      flushing = store.update(id, { state: job, current_stage: job.currentStage, status: job.status, step_started_at: now(), updated_at: now() }).catch((e) => console.warn(`[run ${id}] flush failed:`, e.message)).finally(() => { flushing = null; });
    };
    const timer = setInterval(flush, 5000);
    const onEvent = (e) => { addEvent(job, e); dirty = true; };

    const key = nextStage(job);
    let outcome;
    if (!key) { finishIfComplete(job); outcome = 'continue'; }
    else {
      console.log(`[run ${id}] step ${key}`);
      await store.update(id, { status: 'running', current_stage: key, updated_at: now() });
      outcome = await runStage(job, key, onEvent);
      if (outcome === 'continue' && !nextStage(job)) finishIfComplete(job);
    }
    clearInterval(timer);
    if (flushing) await flushing;

    const patch = rowPatchFromState(job);
    patch.step_started_at = null;
    if (job.status === 'done' && job.result?.pdfBase64) {
      const path = `${id}/edition.pdf`; // ASCII object key; the display filename lives in the summary
      await store.putPdf(path, Buffer.from(job.result.pdfBase64, 'base64'));
      job.result.pdfBase64 = null;
      patch.pdf_path = path;
      patch.state = job;
    }
    if (job.status === 'done') { job.currentStage = null; patch.current_stage = null; }
    await store.update(id, patch);

    if (job.status === 'running') kick(id, baseUrl); // next stage, or resume a suspended one
    else await startQueued(baseUrl); // a slot freed up
  } catch (e) {
    console.error(`[run ${id}] step crashed:`, e);
    await store.update(id, { status: 'failed', step_started_at: null, error: { stage: null, message: 'Unexpected server error during this step; retry.' }, updated_at: now() }).catch(() => {});
  } finally {
    if (config.chain === 'inline') inFlight.delete(id);
  }
}

/** Restart stalled runs. Called when the dashboard polls, so the system heals without a scheduler. */
export async function watchdog(baseUrl) {
  const active = await store.active();
  const t = Date.now();
  for (const r of active) {
    const stepAge = r.step_started_at ? t - Date.parse(r.step_started_at) : null;
    const idle = t - Date.parse(r.updated_at);
    if (r.status === 'running') {
      if ((stepAge === null && idle > 45_000) || (stepAge !== null && stepAge > config.staleStepMs)) {
        console.warn(`[run ${r.id}] watchdog restart (step age ${stepAge && Math.round(stepAge / 1000)}s, idle ${Math.round(idle / 1000)}s)`);
        kick(r.id, baseUrl);
      }
    }
  }
  const running = active.filter((r) => r.status === 'running').length;
  if (active.some((r) => r.status === 'queued') && running < config.maxRunning) await startQueued(baseUrl);
}

export async function retryRun(id, baseUrl) {
  const row = await store.get(id);
  if (!row) return null;
  if (row.status !== 'failed') return row;
  const job = row.state;
  prepareRetry(job);
  job.status = 'queued'; job.error = null;
  await store.update(id, { status: 'queued', error: null, state: job, step_started_at: null, updated_at: now() });
  await startQueued(baseUrl);
  return store.get(id);
}

/** A deeper run (brief or full) seeded with an earlier run's identity, input and uploads. */
export async function deeperRun(id, tier, baseUrl) {
  const row = await store.get(id);
  if (!row) return null;
  const st = row.state;
  const identity = st.ctx?.identity;
  return createRun({
    raw: st.ctx.input.raw,
    uploads: st.ctx.input.uploads || [],
    tier,
    baseUrl,
    inherit: identity?.status === 'confident' ? { identity, identityNote: st.stages?.identity?.note } : null,
  });
}

export async function deleteRun(id) {
  const row = await store.get(id);
  if (!row) return false;
  if (row.pdf_path) await store.deletePdf(row.pdf_path);
  await store.remove(id);
  return true;
}
