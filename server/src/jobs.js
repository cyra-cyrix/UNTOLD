// In-memory job store. No database: jobs, uploads and PDFs are temporary and purged after a TTL.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { config } from './config.js';

export const STAGES = [
  { key: 'identity', label: 'Understanding identity' },
  { key: 'research', label: 'Researching public information' },
  { key: 'analysis', label: 'Analysing business and industry' },
  { key: 'detective', label: 'Discovering storytelling opportunities' },
  { key: 'council', label: 'Debating narrative directions' },
  { key: 'creative', label: 'Developing visual identity' },
  { key: 'pdf', label: 'Generating the final PDF' },
];

const jobs = new Map();
export const tmpRoot = config.tmpDir || path.join(os.tmpdir(), 'untold-brain');
await fs.mkdir(tmpRoot, { recursive: true });

export function createJob(input) {
  const id = crypto.randomBytes(16).toString('hex');
  const job = {
    id,
    downloadToken: crypto.randomBytes(24).toString('base64url'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: 'queued', // queued | running | needs_input | failed | done
    currentStage: null,
    stages: Object.fromEntries(STAGES.map((s) => [s.key, { state: 'pending', startedAt: null, endedAt: null, note: '' }])),
    events: [],
    input, // { raw, region, uploads: [...] }  kept only in memory for retry; purged with the job
    ctx: { input },
    result: null, // { pdfPath, pages, bytes, filename, summary }
    error: null,
    needsInput: null,
  };
  jobs.set(id, job);
  return job;
}

export const getJob = (id) => jobs.get(id) || null;
export const runningCount = () => [...jobs.values()].filter((j) => j.status === 'running').length;

export function publicView(job) {
  return {
    id: job.id,
    status: job.status,
    currentStage: job.currentStage,
    stages: STAGES.map((s) => ({ key: s.key, label: s.label, ...job.stages[s.key] })),
    events: job.events.slice(-40),
    error: job.error,
    needsInput: job.needsInput,
    result: job.result
      ? { filename: job.result.filename, pages: job.result.pages, bytes: job.result.bytes, downloadUrl: `/api/jobs/${job.id}/pdf?t=${job.downloadToken}`, summary: job.result.summary }
      : null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export function addEvent(job, event) {
  job.events.push({ at: Date.now(), ...event });
  if (job.events.length > 200) job.events.splice(0, job.events.length - 200);
  job.updatedAt = Date.now();
}

export function jobDir(job) {
  return path.join(tmpRoot, job.id);
}

async function purgeExpired() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (now - job.updatedAt > config.jobTtlMs && job.status !== 'running') {
      jobs.delete(id);
      await fs.rm(path.join(tmpRoot, id), { recursive: true, force: true }).catch(() => {});
    }
  }
}
setInterval(purgeExpired, 60 * 1000).unref();
