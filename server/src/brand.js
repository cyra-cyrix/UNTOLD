// Brand & image extraction from publicly accessible pages (used by ROLE 5 — CREATIVE DIRECTOR).
// Fetches only what a browser visiting the public page would receive. No scraping of protected content.
import * as cheerio from 'cheerio';
import { netFetch } from './net.js';

const FETCH_TIMEOUT_MS = 15000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_CSS_BYTES = 600 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const UA = 'UNTOLD-BRAIN/0.1 (internal research tool for UNTOLD PEOPLE, Kochi)';

async function fetchWithLimit(url, { accept, maxBytes, timeout = FETCH_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await netFetch(url, { headers: { 'user-agent': UA, accept: accept || '*/*' }, redirect: 'follow', signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status };
    const type = res.headers.get('content-type') || '';
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { reader.cancel(); return { ok: false, status: 413 }; }
      chunks.push(value);
    }
    return { ok: true, status: res.status, type, buffer: Buffer.concat(chunks), finalUrl: res.url || url };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(timer);
  }
}

export function normaliseUrl(u) {
  if (!u) return '';
  let s = String(u).trim();
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { return new URL(s).toString(); } catch { return ''; }
}

const abs = (base, href) => { try { return new URL(href, base).toString(); } catch { return ''; } };

// ---------- colour utilities ----------
const HEX_RE = /#([0-9a-f]{3}|[0-9a-f]{6})\b/gi;
const RGB_RE = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi;

function toHex6(h) {
  h = h.replace('#', '').toLowerCase();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return '#' + h;
}
export function hexToRgb(hex) {
  const h = toHex6(hex).slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
function saturation([r, g, b]) {
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  if (max === min) return 0;
  const d = max - min;
  return l > 0.5 ? d / (2 - max - min) : d / (max + min);
}
const luminance = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

function collectColours(text, counts) {
  for (const m of text.matchAll(HEX_RE)) counts.set(toHex6(m[0]), (counts.get(toHex6(m[0])) || 0) + 1);
  for (const m of text.matchAll(RGB_RE)) {
    const hex = rgbToHex(+m[1], +m[2], +m[3]);
    counts.set(hex, (counts.get(hex) || 0) + 1);
  }
}

/** Rank colours: drop greys/near-white/near-black, prefer frequent saturated ones. */
function rankColours(counts) {
  const out = [];
  for (const [hex, n] of counts) {
    const rgb = hexToRgb(hex);
    const s = saturation(rgb), l = luminance(rgb);
    if (s < 0.18 || l > 0.93 || l < 0.06) continue;
    out.push({ hex, count: n, saturation: +s.toFixed(2), luminance: +l.toFixed(2) });
  }
  out.sort((a, b) => b.count - a.count);
  // de-duplicate near-identical colours
  const kept = [];
  for (const c of out) {
    const rgb = hexToRgb(c.hex);
    if (kept.some((k) => { const r2 = hexToRgb(k.hex); return Math.abs(r2[0] - rgb[0]) + Math.abs(r2[1] - rgb[1]) + Math.abs(r2[2] - rgb[2]) < 60; })) continue;
    kept.push(c);
    if (kept.length >= 8) break;
  }
  return kept;
}

const FONT_RE = /font-family\s*:\s*([^;}]+)/gi;
function collectFonts(text, counts) {
  for (const m of text.matchAll(FONT_RE)) {
    const fam = m[1].split(',')[0].replace(/["']/g, '').trim();
    if (!fam || /^(inherit|initial|var\(|sans-serif|serif|monospace|system-ui|-apple-system)/i.test(fam)) continue;
    counts.set(fam, (counts.get(fam) || 0) + 1);
  }
}

/** Download an image and return a data URL (or null). */
export async function fetchImageAsDataUrl(url) {
  const r = await fetchWithLimit(url, { accept: 'image/*', maxBytes: MAX_IMAGE_BYTES });
  if (!r.ok) return null;
  let type = (r.type.split(';')[0] || '').trim().toLowerCase();
  if (!type.startsWith('image/')) {
    if (/\.svg(\?|$)/i.test(url)) type = 'image/svg+xml';
    else if (/\.png(\?|$)/i.test(url)) type = 'image/png';
    else if (/\.jpe?g(\?|$)/i.test(url)) type = 'image/jpeg';
    else if (/\.webp(\?|$)/i.test(url)) type = 'image/webp';
    else return null;
  }
  if (r.buffer.length < 200) return null; // tracking pixels / broken files
  return { dataUrl: `data:${type};base64,${r.buffer.toString('base64')}`, bytes: r.buffer.length, mime: type, url: r.finalUrl };
}

/**
 * Inspect a company website: logo candidates, colours, fonts, imagery, descriptive text.
 */
export async function inspectWebsite(websiteUrl, onEvent) {
  const url = normaliseUrl(websiteUrl);
  const result = { url, reachable: false, title: '', description: '', site_name: '', theme_color: '', logo_candidates: [], colours: [], fonts: [], page_images: [], about_text: '', errors: [] };
  if (!url) return result;

  const page = await fetchWithLimit(url, { accept: 'text/html,*/*', maxBytes: MAX_HTML_BYTES });
  if (!page.ok) { result.errors.push(`Homepage not reachable (${page.status || page.error})`); onEvent?.({ type: 'brand', message: `Website not reachable: ${url}` }); return result; }
  result.reachable = true;
  const base = page.finalUrl;
  const html = page.buffer.toString('utf8');
  const $ = cheerio.load(html);

  result.title = $('title').first().text().trim().slice(0, 200);
  result.description = ($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '').trim().slice(0, 500);
  result.site_name = ($('meta[property="og:site_name"]').attr('content') || '').trim();
  result.theme_color = ($('meta[name="theme-color"]').attr('content') || '').trim();

  // Logo candidates, best-first.
  const logos = [];
  const push = (href, why, score) => { const a = abs(base, href); if (a && !logos.some((l) => l.url === a)) logos.push({ url: a, why, score }); };
  $('img').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || '';
    const alt = ($(el).attr('alt') || '').toLowerCase();
    const cls = (($(el).attr('class') || '') + ' ' + ($(el).attr('id') || '') + ' ' + ($(el).parent().attr('class') || '')).toLowerCase();
    if (!src || src.startsWith('data:')) return;
    if (/logo/.test(src.toLowerCase()) || /logo/.test(alt) || /logo|brand/.test(cls)) push(src, 'img tagged as logo', 10);
  });
  $('link[rel*="apple-touch-icon"]').each((_, el) => push($(el).attr('href'), 'apple-touch-icon', 6));
  $('link[rel*="icon"]').each((_, el) => { const h = $(el).attr('href'); if (h && !/\.ico(\?|$)/i.test(h)) push(h, 'site icon', 4); });
  const og = $('meta[property="og:image"]').attr('content');
  logos.sort((a, b) => b.score - a.score);

  // Colours & fonts from inline CSS, style blocks and up to 3 stylesheets.
  const colourCounts = new Map();
  const fontCounts = new Map();
  if (result.theme_color) collectColours(result.theme_color, colourCounts);
  $('style').each((_, el) => { const t = $(el).text(); collectColours(t, colourCounts); collectFonts(t, fontCounts); });
  $('[style]').each((_, el) => collectColours($(el).attr('style') || '', colourCounts));
  const sheets = [];
  $('link[rel="stylesheet"]').each((_, el) => { const a = abs(base, $(el).attr('href') || ''); if (a) sheets.push(a); });
  for (const s of sheets.slice(0, 3)) {
    const css = await fetchWithLimit(s, { accept: 'text/css,*/*', maxBytes: MAX_CSS_BYTES });
    if (css.ok) { const t = css.buffer.toString('utf8'); collectColours(t, colourCounts); collectFonts(t, fontCounts); }
  }
  result.colours = rankColours(colourCounts);
  result.fonts = [...fontCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([family, count]) => ({ family, count }));

  // Imagery on the page (hero / about) — candidates for company photography, provenance = company's own site.
  const imgs = [];
  if (og) imgs.push({ url: abs(base, og), why: 'og:image', alt: '' });
  $('img').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || '';
    const a = abs(base, src);
    if (!a || src.startsWith('data:') || /logo|icon|sprite|pixel|\.svg/i.test(a)) return;
    const w = parseInt($(el).attr('width') || '0', 10);
    if (w && w < 200) return;
    if (!imgs.some((i) => i.url === a)) imgs.push({ url: a, why: 'homepage image', alt: ($(el).attr('alt') || '').slice(0, 120) });
  });
  result.page_images = imgs.slice(0, 8);

  // About text for the creative brief.
  const text = $('main, body').first().text().replace(/\s+/g, ' ').trim();
  result.about_text = text.slice(0, 1500);

  // Download top logo candidates (max 4) as data URLs.
  for (const l of logos.slice(0, 4)) {
    const img = await fetchImageAsDataUrl(l.url);
    if (img) result.logo_candidates.push({ ...l, ...img });
  }
  onEvent?.({ type: 'brand', message: `Website inspected: ${result.logo_candidates.length} logo candidate(s), ${result.colours.length} brand colour(s), ${result.fonts.length} font(s)` });
  return result;
}

/** Wikipedia (CC-licensed) lead image for an exact-title article, if any. Only used when the title matches the person. */
export async function wikipediaLeadImage(title) {
  if (!title) return null;
  // Wikimedia asks automated clients to use standard thumbnail sizes rather than originals.
  const api = `https://en.wikipedia.org/w/api.php?action=query&prop=pageimages|info&piprop=thumbnail&pithumbsize=1280&inprop=url&format=json&redirects=1&titles=${encodeURIComponent(title)}`;
  const r = await fetchWithLimit(api, { accept: 'application/json', maxBytes: 200 * 1024 });
  if (!r.ok) return null;
  try {
    const pages = JSON.parse(r.buffer.toString('utf8')).query.pages;
    const p = Object.values(pages)[0];
    if (!p || p.missing !== undefined || !p.thumbnail?.source) return null;
    const src = p.thumbnail.source.split('?')[0];
    return { image_url: src, page_url: p.fullurl, title: p.title };
  } catch { return null; }
}

/**
 * Find photographs of a named person on a public page with explicit provenance:
 * an <img> whose alt text, title or adjacent <figcaption> names the person, or (lower confidence) the page's og:image
 * when the page title names the person. Returns up to 2 candidates.
 */
export async function extractPersonImagesFromPage(pageUrl, personName) {
  const url = normaliseUrl(pageUrl);
  if (!url || !personName) return [];
  const page = await fetchWithLimit(url, { accept: 'text/html,*/*', maxBytes: MAX_HTML_BYTES });
  if (!page.ok) return [];
  const $ = cheerio.load(page.buffer.toString('utf8'));
  const base = page.finalUrl;
  const name = personName.toLowerCase();
  const parts = name.split(/\s+/).filter((p) => p.length > 2);
  const mentions = (t) => { t = (t || '').toLowerCase(); return t.includes(name) || (parts.length > 1 && parts.every((p) => t.includes(p))); };
  const out = [];
  const push = (src, why, confidence) => { const a = abs(base, src); if (a && !/\.svg(\?|$)/i.test(a) && !out.some((o) => o.image_url === a)) out.push({ image_url: a, page_url: base, why, confidence }); };
  $('img').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src') || '';
    if (!src || src.startsWith('data:')) return;
    const alt = $(el).attr('alt') || '', title = $(el).attr('title') || '';
    const cap = $(el).closest('figure').find('figcaption').text() || $(el).parent().next('figcaption, .caption, .wp-caption-text').text();
    if (mentions(alt) || mentions(title)) push(src, `Image alt/title text names "${personName}" on ${base}`, 'high');
    else if (mentions(cap)) push(src, `Caption names "${personName}" on ${base}`, 'high');
  });
  const title = $('title').text() + ' ' + $('h1').first().text();
  const og = $('meta[property="og:image"]').attr('content');
  if (og && mentions(title) && out.length < 2) push(og, `Share image of a page titled "${title.trim().slice(0, 80)}"`, 'medium');
  return out.slice(0, 2);
}
