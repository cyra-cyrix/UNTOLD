// HTML → PDF with headless Chromium (Playwright). Fonts are embedded from the bundled @fontsource packages.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { config } from '../config.js';

const require = createRequire(import.meta.url);

function fontDir(pkg) {
  return path.join(path.dirname(require.resolve(`${pkg}/package.json`)), 'files');
}
const fileUrl = (p) => 'file://' + p;

/** @font-face CSS for the three bundled families (variable Fraunces & Instrument Sans, static Cormorant Garamond). */
export function fontFaceCss() {
  const fr = fontDir('@fontsource-variable/fraunces');
  const is = fontDir('@fontsource-variable/instrument-sans');
  const cg = fontDir('@fontsource/cormorant-garamond');
  let css = `
@font-face{font-family:'Fraunces';font-style:normal;font-weight:100 900;src:url(${fileUrl(path.join(fr, 'fraunces-latin-wght-normal.woff2'))}) format('woff2');}
@font-face{font-family:'Fraunces';font-style:italic;font-weight:100 900;src:url(${fileUrl(path.join(fr, 'fraunces-latin-wght-italic.woff2'))}) format('woff2');}
@font-face{font-family:'Instrument Sans';font-style:normal;font-weight:400 700;src:url(${fileUrl(path.join(is, 'instrument-sans-latin-wght-normal.woff2'))}) format('woff2');}
@font-face{font-family:'Instrument Sans';font-style:italic;font-weight:400 700;src:url(${fileUrl(path.join(is, 'instrument-sans-latin-wght-italic.woff2'))}) format('woff2');}
`;
  for (const w of [400, 500, 600, 700]) for (const st of ['normal', 'italic']) {
    css += `@font-face{font-family:'Cormorant Garamond';font-style:${st};font-weight:${w};src:url(${fileUrl(path.join(cg, `cormorant-garamond-latin-${w}-${st}.woff2`))}) format('woff2');}\n`;
  }
  return css;
}

let browserPromise = null;
async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch({ executablePath: config.chromiumPath || undefined, args: ['--no-sandbox', '--font-render-hinting=none'] }).then((b) => {
      b.on('disconnected', () => { browserPromise = null; });
      return b;
    });
  }
  return browserPromise;
}

/** Render HTML to a PDF file. Returns { pages, bytes }. */
export async function renderPdf(html, outPath) {
  const browser = await getBrowser();
  const context = await browser.newContext({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  try {
    // Write to a temp file so file:// font URLs resolve.
    const htmlPath = outPath.replace(/\.pdf$/i, '.render.html');
    await fs.writeFile(htmlPath, html);
    await page.goto(fileUrl(htmlPath), { waitUntil: 'load', timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);
    // Auto-fit: shrink type on any page whose content overflows, down to 72%.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('.page')) {
        let fit = 1;
        const body = el.querySelector('.body') || el;
        while (fit > 0.72 && body.scrollHeight > body.clientHeight + 2) {
          fit -= 0.03;
          el.style.setProperty('--fit', fit.toFixed(2));
        }
        if (body.scrollHeight > body.clientHeight + 2) el.classList.add('overflowed');
      }
    });
    const overflowed = await page.evaluate(() => document.querySelectorAll('.page.overflowed').length);
    const pages = await page.evaluate(() => document.querySelectorAll('.page').length);
    await page.pdf({ path: outPath, format: 'A4', printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
    if (!config.debug) await fs.rm(htmlPath, { force: true });
    const stat = await fs.stat(outPath);
    if (overflowed) console.warn(`[pdf] ${overflowed} page(s) still overflowed after auto-fit`);
    return { pages, bytes: stat.size, overflowed };
  } finally {
    await context.close();
  }
}

export async function closeBrowser() {
  if (browserPromise) { const b = await browserPromise; await b.close().catch(() => {}); browserPromise = null; }
}
