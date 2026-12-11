// Orchestrates the seven stages. Each stage is a separate module so the roles can later become separate agents.
import fs from 'node:fs/promises';
import path from 'node:path';
import { STAGES, addEvent, jobDir } from './jobs.js';
import { config } from './config.js';
import { withLLMContext } from './llm.js';
import { resolveIdentity } from './roles/identity.js';
import { investigate } from './roles/researcher.js';
import { analyseBusiness } from './roles/analyst.js';
import { detectStories } from './roles/detective.js';
import { debateDirections } from './roles/council.js';
import { directCreative, prepareVisualMaterial } from './roles/creative.js';
import { buildHtml } from './pdf/template.js';
import { renderPdf } from './pdf/render.js';

const IDENTITY_MIN_CONFIDENCE = 0.6;

function setStage(job, key, state, note = '') {
  const s = job.stages[key];
  s.state = state;
  s.note = note;
  if (state === 'running') { if (!s.startedAt || !s.llm) s.startedAt = Date.now(); job.currentStage = key; } // a resumed stage keeps its start time
  if (state === 'done' || state === 'failed' || state === 'skipped') s.endedAt = Date.now();
  job.updatedAt = Date.now();
}

const stageRunners = {
  identity: async (job, onEvent) => {
    const identity = await resolveIdentity(job.ctx, onEvent);
    job.ctx.identity = identity;
    const name = identity.person?.full_name || 'unknown person';
    if (identity.status !== 'confident' || identity.confidence < IDENTITY_MIN_CONFIDENCE) {
      job.status = 'needs_input';
      job.needsInput = {
        reason: identity.status === 'insufficient'
          ? 'Not enough information to identify a specific person.'
          : identity.status === 'ambiguous'
            ? 'Several different people could match this request.'
            : `Identity confidence is too low to research safely (${Math.round(identity.confidence * 100)}%).`,
        explanation: identity.reasoning,
        candidates: identity.candidates || [],
        questions: identity.questions_for_user?.length ? identity.questions_for_user : ['Which company or organisation is this person associated with?', 'Which city are they based in?', 'A link to their company website or a public profile.'],
      };
      setStage(job, 'identity', 'done', `Stopped: ${job.needsInput.reason}`);
      onEvent({ type: 'info', message: `Identity not confirmed — requesting more information rather than risking a report on the wrong person.` });
      return false; // stop pipeline
    }
    setStage(job, 'identity', 'done', `${name} — ${identity.person.role || ''}${identity.person.company ? ', ' + identity.person.company : ''} (confidence ${Math.round(identity.confidence * 100)}%)`);
    onEvent({ type: 'info', message: `Identified ${name}${identity.person.company ? ` of ${identity.person.company}` : ''}` });
    return true;
  },
  research: async (job, onEvent) => {
    const r = await investigate(job.ctx, onEvent);
    job.ctx.research = r;
    setStage(job, 'research', 'done', `${r.findings.length} findings, ${r.sources.length} sources, ${r._meta.searches} searches`);
    onEvent({ type: 'info', message: `${r.findings.length} sourced findings from ${r.sources.length} public sources` });
    return true;
  },
  analysis: async (job, onEvent) => {
    // Server mode: website inspection, photograph retrieval and the vision pass only need the identity and the
    // dossier, so they run now, in parallel with the analyst, instead of after the council. (Relay mode runs one
    // request per stage and keeps nothing in memory between requests, so it cannot carry the promise over.)
    if (!job.relay && !job.visualMaterial) {
      job.visualMaterial = prepareVisualMaterial(job.ctx, onEvent).catch((err) => {
        onEvent({ type: 'warning', message: `Brand material could not be prepared early (${sanitiseError(err)}); it will be gathered again in the design stage.` });
        return null;
      });
    }
    const a = await analyseBusiness(job.ctx, onEvent);
    job.ctx.analysis = a;
    setStage(job, 'analysis', 'done', `${a.connections.length} industry/regional connections`);
    return true;
  },
  detective: async (job, onEvent) => {
    const d = await detectStories(job.ctx, onEvent);
    job.ctx.detective = d;
    setStage(job, 'detective', 'done', `Evidence quality: ${d.evidence_quality.rating}; ${d.untold_hypotheses.length} untold hypotheses, ${d.information_gaps.length} gaps`);
    return true;
  },
  council: async (job, onEvent) => {
    const c = await debateDirections(job.ctx, onEvent);
    job.ctx.council = c;
    if (!c.sufficient_evidence) {
      setStage(job, 'council', 'done', 'Insufficient evidence for two directions — flagged for human review');
      onEvent({ type: 'warning', message: 'The council found the public record too thin for two confident directions. The PDF will flag this for human review.' });
    } else {
      setStage(job, 'council', 'done', `Two directions: “${c.directions[0].editorial_title}” vs “${c.directions[1].editorial_title}”; provisional pick ${c.recommendation.direction}`);
    }
    return true;
  },
  creative: async (job, onEvent) => {
    const prepared = job.visualMaterial ? await job.visualMaterial : null;
    job.visualMaterial = null;
    const design = await directCreative(job.ctx, onEvent, prepared);
    job.ctx.design = design;
    const bits = [`palette ${design.palette.primary}/${design.palette.accent}`, design.assets.logo ? 'logo' : 'no logo', design.assets.portrait ? 'portrait' : 'no verified portrait (typographic cover)'];
    setStage(job, 'creative', 'done', bits.join(' · '));
    return true;
  },
  pdf: async (job, onEvent) => {
    const html = buildHtml(job.ctx);
    const dir = jobDir(job);
    await fs.mkdir(dir, { recursive: true });
    const name = (job.ctx.identity.person.full_name || 'untold').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase();
    const filename = `UNTOLD-${name || 'edition'}.pdf`;
    const pdfPath = path.join(dir, filename);
    if (config.debug) {
      await fs.writeFile(path.join(dir, 'edition.html'), html);
      const { input, ...rest } = job.ctx;
      await fs.writeFile(path.join(dir, 'ctx.json'), JSON.stringify(rest, null, 2));
    }
    const { pages, bytes } = await renderPdf(html, pdfPath);
    // Relay mode (Vercel): nothing is kept on the server; the PDF travels back to the browser in the response.
    let pdfBase64 = null;
    if (job.relay) {
      pdfBase64 = (await fs.readFile(pdfPath)).toString('base64');
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    job.result = {
      pdfPath: job.relay ? null : pdfPath,
      pdfBase64,
      filename,
      pages,
      bytes,
      summary: {
        person: job.ctx.identity.person.full_name,
        company: job.ctx.identity.person.company,
        coverTitle: job.ctx.design.cover_title,
        directions: job.ctx.council.directions.map((d) => d.editorial_title),
        recommendation: job.ctx.council.recommendation.direction,
        sufficientEvidence: job.ctx.council.sufficient_evidence,
        sources: job.ctx.research.sources.length,
        portrait: Boolean(job.ctx.design.assets.portrait),
        logo: Boolean(job.ctx.design.assets.logo),
      },
    };
    setStage(job, 'pdf', 'done', `${pages} pages, ${Math.round(bytes / 1024)} KB`);
    return true;
  },
};

/** The first stage that still has to run, or null when every stage is done. */
export function nextStage(job) {
  return STAGES.find(({ key }) => job.stages[key].state !== 'done')?.key || null;
}

/**
 * Run exactly one stage. Resolves to 'continue' | 'stop' (needs_input) | 'failed'.
 * Errors are recorded on the job (status, error, events) rather than thrown.
 */
export async function runStage(job, key, onEvent) {
  setStage(job, key, 'running');
  const s = job.stages[key];
  try {
    let cont;
    if (job.relay) {
      // Relay hosts: LLM calls run in OpenAI background mode and may be suspended/resumed across requests. The browser
      // also records each task id as it starts, so a step cut off by a locked phone resumes instead of starting over.
      s.llm = s.llm && typeof s.llm === 'object' ? s.llm : { pending: {}, completed: {} };
      s.llm.pending ||= {}; s.llm.completed ||= {}; s.llm.startedAt ||= {};
      const deadline = config.stageBudgetMs ? Date.now() + config.stageBudgetMs - 30_000 : Infinity;
      cont = await withLLMContext({ pending: s.llm.pending, completed: s.llm.completed, startedAt: s.llm.startedAt, deadline }, () => stageRunners[key](job, onEvent));
    } else {
      cont = await stageRunners[key](job, onEvent);
    }
    delete s.llm;
    return cont ? 'continue' : 'stop';
  } catch (err) {
    if (err?.pending) {
      // Not a failure: the step's time is up while the AI service is still working. The next request resumes.
      s.state = 'pending';
      s.note = 'Still working — the AI service is taking longer than one request allows; continuing in the next step.';
      job.status = 'running';
      onEvent({ type: 'info', message: `“${key}” continues in the next step (the AI task is still running).` });
      return 'pending';
    }
    delete s.llm;
    setStage(job, key, 'failed', err.message);
    job.status = 'failed';
    job.error = { stage: key, message: sanitiseError(err) };
    addEvent(job, { type: 'error', message: `Stage “${key}” failed: ${sanitiseError(err)}` });
    console.error(`[job ${job.id}] stage ${key} failed:`, err.message);
    return 'failed';
  }
}

/** Mark a job finished once every stage is done. */
export function finishIfComplete(job) {
  if (nextStage(job)) return false;
  job.status = 'done';
  job.currentStage = null;
  addEvent(job, { type: 'info', message: 'Edition ready for download.' });
  return true;
}

/** Run the pipeline from the first stage that is not done. Safe to call again after a failure (retry). */
export async function runPipeline(job) {
  job.status = 'running';
  job.error = null;
  job.needsInput = null;
  const onEvent = (e) => { if (e.type !== 'llm_pending' && e.type !== 'llm_done') addEvent(job, e); };
  for (let key = nextStage(job); key; key = nextStage(job)) {
    const outcome = await runStage(job, key, onEvent);
    if (outcome !== 'continue') return;
  }
  finishIfComplete(job);
}

/** Retry resets the failed stage to pending and resumes with the preserved input/context. */
export function prepareRetry(job) {
  for (const { key } of STAGES) if (job.stages[key].state === 'failed') job.stages[key] = { state: 'pending', startedAt: null, endedAt: null, note: '' };
}

export function sanitiseError(err) {
  const msg = String(err?.message || err);
  if (/401|invalid_api_key|Incorrect API key/i.test(msg)) return 'The AI service rejected the server credentials. Check OPENAI_API_KEY.';
  if (/429|rate limit/i.test(msg)) return 'The AI service is rate-limiting requests. Please retry in a minute.';
  if (/timeout|ETIMEDOUT|aborted/i.test(msg)) return 'A research step timed out. Please retry.';
  return msg.slice(0, 300);
}
