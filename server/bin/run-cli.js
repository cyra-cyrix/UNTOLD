// Internal test harness: runs the full pipeline from the command line and writes the PDF + intermediate JSON.
// Usage: OPENAI_API_KEY=... UNTOLD_DEBUG=1 node bin/run-cli.js "Jose Dominic, CGH Earth, Kochi, https://www.cghearth.com"
import fs from 'node:fs/promises';
import path from 'node:path';
import { createJob, STAGES, jobDir } from '../src/jobs.js';
import { runPipeline } from '../src/pipeline.js';
import { closeBrowser } from '../src/pdf/render.js';
import { config } from '../src/config.js';

const raw = process.argv.slice(2).join(' ').trim();
if (!raw) { console.error('Give the request text as arguments.'); process.exit(1); }
const job = createJob({ raw, region: config.defaultRegion, uploads: [] });
const t0 = Date.now();
const timer = setInterval(() => {
  const last = job.events.at(-1);
  console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${job.status} · ${job.currentStage || '-'} · ${last ? (last.message || `${last.type}:${last.name || ''} ${last.searches ?? ''}`) : ''}`);
}, 15000);
await runPipeline(job);
clearInterval(timer);
console.log('\nSTATUS:', job.status, 'in', Math.round((Date.now() - t0) / 1000), 's');
for (const s of STAGES) console.log(`  ${s.key.padEnd(10)} ${job.stages[s.key].state.padEnd(8)} ${job.stages[s.key].note}`);
if (job.error) console.log('ERROR:', job.error);
if (job.needsInput) console.log('NEEDS INPUT:', JSON.stringify(job.needsInput, null, 2));
const dir = jobDir(job);
await fs.mkdir(dir, { recursive: true });
const { input, ...rest } = job.ctx;
await fs.writeFile(path.join(dir, 'ctx.json'), JSON.stringify(rest, null, 2));
console.log('Artifacts in', dir);
if (job.result) console.log('PDF:', job.result.pdfPath, job.result.pages, 'pages', Math.round(job.result.bytes / 1024), 'KB');
await closeBrowser();
process.exit(job.status === 'done' ? 0 : 2);
