// HTML → PDF with headless Chromium (Playwright). Fonts are embedded from the bundled @fontsource packages.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import fsSync from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const require = createRequire(import.meta.url);
const fileUrl = (p) => 'file://' + p;

// ---- fonts: bundled in server/assets/fonts, embedded as data URLs so rendering never touches the network ----
function findAssetsDir() {
  const candidates = [
    process.env.UNTOLD_ASSETS_DIR,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../server/assets'), // bundled entry (Netlify Server)
    path.resolve(process.cwd(), 'server/assets'),
    path.resolve(process.cwd(), 'assets'),
  ].filter(Boolean);
  for (const c of candidates) if (fsSync.existsSync(path.join(c, 'fonts'))) return c;
  return null;
}
let fontCssCache = null;
/** @font-face CSS for the three bundled families (variable Fraunces & Instrument Sans, static Cormorant Garamond). */
export function fontFaceCss() {
  if (fontCssCache !== null) return fontCssCache;
  const dir = findAssetsDir();
  if (!dir) { console.warn('[pdf] font assets not found; falling back to system fonts'); return (fontCssCache = ''); }
  const face = (family, file, style, weight) => {
    const p = path.join(dir, 'fonts', file);
    if (!fsSync.existsSync(p)) return '';
    const b64 = fsSync.readFileSync(p).toString('base64');
    return `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};src:url(data:font/woff2;base64,${b64}) format('woff2');}\n`;
  };
  let css = '';
  css += face('Fraunces', 'fraunces-latin-wght-normal.woff2', 'normal', '100 900');
  css += face('Fraunces', 'fraunces-latin-wght-italic.woff2', 'italic', '100 900');
  css += face('Instrument Sans', 'instrument-sans-latin-wght-normal.woff2', 'normal', '400 700');
  css += face('Instrument Sans', 'instrument-sans-latin-wght-italic.woff2', 'italic', '400 700');
  for (const w of [400, 500, 600, 700]) for (const st of ['normal', 'italic']) css += face('Cormorant Garamond', `cormorant-garamond-latin-${w}-${st}.woff2`, st, String(w));
  return (fontCssCache = css);
}

// ---- Chromium: CHROMIUM_PATH, else Playwright's own install, else a Lambda-style build (@sparticuz/chromium) ----
async function resolveChromium() {
  if (config.chromiumPath) return { executablePath: config.chromiumPath, args: [] };
  try {
    const p = chromium.executablePath();
    if (p && fsSync.existsSync(p)) return { executablePath: p, args: [] };
  } catch { /* no Playwright-managed browser */ }
  try {
    const mod = await import('@sparticuz/chromium');
    const sparticuz = mod.default || mod;
    const here = path.dirname(fileURLToPath(import.meta.url));
    const binDir = [
      path.resolve(here, '../../node_modules/@sparticuz/chromium/bin'),
      path.resolve(here, '../../server/node_modules/@sparticuz/chromium/bin'), // bundled entry (Netlify Server)
      path.resolve(process.cwd(), 'server/node_modules/@sparticuz/chromium/bin'),
      path.resolve(process.cwd(), 'node_modules/@sparticuz/chromium/bin'),
    ].find((d) => fsSync.existsSync(path.join(d, 'chromium.br')));
    const executablePath = await sparticuz.executablePath(process.env.CHROMIUM_PACK_URL || binDir || undefined);
    return { executablePath, args: sparticuz.args };
  } catch (e) {
    throw new Error(`No Chromium available for PDF rendering (${e.message}). Set CHROMIUM_PATH or run "npx playwright install chromium".`);
  }
}

let browserPromise = null;
async function getBrowser() {
  if (!browserPromise) {
    browserPromise = resolveChromium().then(({ executablePath, args }) => chromium.launch({ executablePath, args: [...args, '--no-sandbox', '--font-render-hinting=none'] })).then((b) => {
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
