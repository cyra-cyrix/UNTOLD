// Re-run only the creative-director stage and the PDF from a saved ctx.json (tests brand/photo handling cheaply).
import fs from 'node:fs/promises';
import { directCreative } from '../src/roles/creative.js';
import { buildHtml } from '../src/pdf/template.js';
import { renderPdf, closeBrowser } from '../src/pdf/render.js';
const [ctxPath, out] = process.argv.slice(2);
const ctx = JSON.parse(await fs.readFile(ctxPath, 'utf8'));
ctx.input = ctx.input || { raw: '', region: 'Kochi, Kerala, India', uploads: [] };
ctx.design = await directCreative(ctx, (e) => console.log(e.type, e.message || e.name));
console.log('assets', { logo: !!ctx.design.assets.logo, portrait: ctx.design.assets.portrait?.credit || null, provenance: ctx.design.assets.portrait?.provenance, company: ctx.design.assets.company.length });
console.log('photo decisions', JSON.stringify(ctx.design.photo_decisions));
const html = buildHtml(ctx);
console.log(await renderPdf(html, out));
await closeBrowser();
