// Re-render the PDF from a saved ctx.json (layout iteration without re-running the AI pipeline).
import fs from 'node:fs/promises';
import { buildHtml } from '../src/pdf/template.js';
import { renderPdf, closeBrowser } from '../src/pdf/render.js';
const [ctxPath, out] = process.argv.slice(2);
const ctx = JSON.parse(await fs.readFile(ctxPath, 'utf8'));
const html = buildHtml(ctx);
await fs.writeFile(out.replace(/\.pdf$/, '.html'), html);
console.log(await renderPdf(html, out));
await closeBrowser();
