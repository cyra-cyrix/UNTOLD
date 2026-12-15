// Stage definitions and small helpers shared by the pipeline and the run manager.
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
/** Snapshot-only stage: a plain summary and a public-profile potential read, written after identity is confirmed. */
export const SNAPSHOT_STAGE = { key: 'snapshot', label: 'Writing the snapshot' };
export const STAGE_LABEL = Object.fromEntries([...STAGES, SNAPSHOT_STAGE].map((s) => [s.key, s.label]));

/** Which stages each tier runs. Snapshot answers "who is this, and is there a public profile here" in about a minute; brief and full produce the edition. */
export const TIER_STAGES = {
  snapshot: ['identity', 'snapshot'],
  brief: STAGES.map((s) => s.key),
  full: STAGES.map((s) => s.key),
};

export const tmpRoot = config.tmpDir || path.join(os.tmpdir(), 'untold-brain');
await fs.mkdir(tmpRoot, { recursive: true }).catch(() => {});

export function addEvent(job, event) {
  job.events.push({ at: Date.now(), ...event });
  if (job.events.length > 200) job.events.splice(0, job.events.length - 200);
  job.updatedAt = Date.now();
}

export function jobDir(job) {
  return path.join(tmpRoot, job.id);
}
