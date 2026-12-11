// ROLE 5 — CREATIVE DIRECTOR
// 1) Gather brand material (website inspection, candidate photographs, uploads).
// 2) Vision pass: describe each candidate image (portrait? logo? how many people?) — never identity claims.
// 3) Produce a personalised editorial design specification.
import { askJSON, obj, str, arr, en, bool, num } from '../llm.js';
import { config } from '../config.js';
import { inspectWebsite, fetchImageAsDataUrl, wikipediaLeadImage, extractPersonImagesFromPage } from '../brand.js';
import { identityBrief } from './common.js';
import { shrinkDataUrl } from '../pdf/render.js';

export const DISPLAY_FONTS = ['Fraunces', 'Cormorant Garamond'];
export const TEXT_FONTS = ['Instrument Sans', 'Cormorant Garamond'];

const imageSchema = obj({
  images: arr(
    obj({
      index: num(),
      kind: en(['portrait_single_person', 'group_photo', 'logo_or_wordmark', 'building_or_product', 'landscape_or_scene', 'graphic_or_other', 'unreadable']),
      description: str('Neutral description of what is visible. Do not name or identify the person.'),
      people_count: num(),
      quality: en(['good', 'acceptable', 'poor']),
      dominant_colours: arr(str(), 'Up to 3 hex colours'),
    })
  ),
});

const designSchema = obj({
  palette: obj({
    primary: str('hex'), secondary: str('hex'), accent: str('hex'), paper: str('hex, light page background'), ink: str('hex, main text colour'),
  }),
  palette_rationale: str('Which colours came from the company identity and which were chosen editorially'),
  typography: obj({ display: en(DISPLAY_FONTS), text: en(TEXT_FONTS), rationale: str() }),
  mood: str('Three to five words'),
  cover_concept: str('How the cover should feel and be composed'),
  cover_title: str('Strong editorial cover title, max 7 words — about the person, not generic'),
  cover_deck: str('One-line deck under the cover title'),
  motif: str('A recurring editorial motif (rule, numeral style, pull-quote treatment) in one sentence'),
  logo_decision: obj({ use: bool(), candidate_index: num('index in logo candidates, or -1'), reason: str() }),
  photo_decisions: arr(obj({ candidate_index: num(), use: bool(), role: en(['cover_portrait', 'portrait', 'company', 'none']), reason: str('Provenance and suitability, not identity guesses') })),
  image_notes: str('What imagery is missing and how the typographic layout compensates'),
});

export async function gatherBrandMaterial(ctx, onEvent) {
  const identity = ctx.identity.person || {};
  const material = { website: null, photo_candidates: [], uploads: [] };

  // Uploaded assets first: they are supplied by the requester and are the most trustworthy provenance.
  for (const u of ctx.input.uploads || []) {
    if (u.kind === 'image' && u.dataUrl) material.uploads.push({ name: u.name, dataUrl: u.dataUrl, mime: u.mime, bytes: u.size });
  }

  // Company website.
  const site = identity.company_website || ctx.research?.digital_presence?.find((d) => /website|official/i.test(d.platform))?.url || '';
  if (site) {
    onEvent?.({ type: 'brand', message: `Inspecting company website ${site}` });
    material.website = await inspectWebsite(site, onEvent);
  } else {
    onEvent?.({ type: 'brand', message: 'No company website identified; using typographic design' });
  }

  // Photograph candidates with provenance: researcher list (high/medium confidence with a direct URL) + Wikipedia exact title.
  const candidates = [];
  let pagesInspected = 0;
  for (const p of ctx.research?.photo_candidates || []) {
    if (p.depicts_person_confidence === 'low') continue;
    if (p.image_url) { candidates.push({ image_url: p.image_url, page_url: p.page_url, provenance: p.why, confidence: p.depicts_person_confidence, source: 'research' }); continue; }
    // The researcher saw a photograph on a page but no direct URL: look for an image the page itself ties to the name.
    if (p.page_url && p.depicts_person_confidence === 'high' && pagesInspected < 4) {
      pagesInspected += 1;
      const found = await extractPersonImagesFromPage(p.page_url, identity.full_name);
      for (const f of found) candidates.push({ image_url: f.image_url, page_url: f.page_url, provenance: `${p.why} — ${f.why}`, confidence: f.confidence, source: 'research' });
      if (!found.length) onEvent?.({ type: 'brand', message: `No photograph with a name caption could be confirmed on ${safeHost(p.page_url)}` });
    }
  }
  const wiki = await wikipediaLeadImage(identity.full_name);
  if (wiki && !candidates.some((c) => c.image_url === wiki.image_url)) candidates.push({ image_url: wiki.image_url, page_url: wiki.page_url, provenance: `Lead image of the Wikipedia article titled "${wiki.title}"`, confidence: wiki.title.toLowerCase() === (identity.full_name || '').toLowerCase() ? 'high' : 'medium', source: 'wikipedia' });
  // Company photography from the website (provenance: the company's own site) — never treated as the founder.
  for (const img of material.website?.page_images?.slice(0, 3) || []) candidates.push({ image_url: img.url, page_url: material.website.url, provenance: `Image on the company website (${img.why}${img.alt ? ', alt: ' + img.alt : ''})`, confidence: 'company', source: 'website' });

  for (const c of candidates.slice(0, 6)) {
    const img = await fetchImageAsDataUrl(c.image_url);
    if (img) material.photo_candidates.push({ ...c, ...img });
    else onEvent?.({ type: 'brand', message: `Could not fetch image from ${safeHost(c.image_url)}` });
  }
  onEvent?.({ type: 'brand', message: `${material.photo_candidates.length} photograph candidate(s) retrieved, ${material.uploads.length} uploaded asset(s)` });
  return material;
}

function safeHost(u) { try { return new URL(u).host; } catch { return 'unknown host'; } }

export async function describeImages(material, onEvent) {
  const all = [...material.uploads.map((u) => ({ ...u, origin: 'upload' })), ...material.photo_candidates.map((p) => ({ ...p, origin: p.source })), ...(material.website?.logo_candidates || []).map((l) => ({ ...l, origin: 'website_logo' }))];
  if (!all.length) return [];
  const list = all.slice(0, 8);
  // Small previews keep the vision request well under gateway/body limits (the originals are kept for the PDF).
  const previews = [];
  for (const x of list) previews.push(await shrinkDataUrl(x.dataUrl, 640, 0.8));
  const ask = (idx) => askJSON({
    name: 'image_descriptions',
    schema: imageSchema,
    instructions: 'You describe images neutrally for a design team. For each attached image (in order, index starting at 0) say what kind of image it is, how many people are visible, visual quality and dominant colours. Never attempt to identify or name anyone. Output one entry per image.',
    input: `Describe the ${idx.length} attached images. Origins in order: ${idx.map((i, k) => `${k}: ${list[i].origin}`).join(', ')}.`,
    images: idx.map((i) => previews[i]),
    model: config.fastModel,
    onEvent,
  });
  const vision = new Array(list.length).fill(null);
  // Batches of 4; if a batch is rejected (payload too large for the provider/gateway), retry one image at a time, then give up on that image.
  const idxs = list.map((_, i) => i);
  for (let b = 0; b < idxs.length; b += 4) {
    const batch = idxs.slice(b, b + 4);
    try {
      const { data } = await ask(batch);
      batch.forEach((i, k) => { vision[i] = data.images.find((d) => d.index === k) || null; });
    } catch (e) {
      onEvent?.({ type: 'brand', message: `Vision batch rejected (${String(e.message).slice(0, 80)}); retrying images singly` });
      for (const i of batch) {
        try { const { data } = await ask([i]); vision[i] = data.images[0] || null; } catch (e2) { onEvent?.({ type: 'brand', message: `Image ${i} could not be described; it will not be used as a portrait` }); }
      }
    }
  }
  return list.map((x, i) => ({ ...x, vision: vision[i], dataUrl: x.dataUrl }));
}

export async function designSpecification(ctx, material, described, onEvent) {
  const site = material.website;
  const photos = described.filter((d) => d.origin !== 'website_logo');
  const logos = described.filter((d) => d.origin === 'website_logo');

  const instructions = `You are ROLE 5 — CREATIVE DIRECTOR at UNTOLD BRAIN (UNTOLD PEOPLE, Kochi, Kerala, India).
Develop a personalised editorial design specification for a premium 9-page A4 magazine-style PDF about this person. Take inspiration from the company's existing identity (logo, colours, website language) without copying its corporate brochure. The result must feel like a commissioned editorial publication, never a generic marketing brochure.
Palette rules: the page background must stay light (paper), ink must contrast strongly, and the primary/accent should relate to the extracted brand colours when they exist and are tasteful; otherwise choose a restrained editorial palette and say so. Avoid neon or low-contrast combinations.
Photograph rules: use a photograph as the person's portrait ONLY if (a) it was uploaded by the requester, or (b) its provenance ties it to this exact person (official team page, named press caption, Wikipedia article with the same title) AND the vision description says it is a single-person portrait of good/acceptable quality. Company photography may be used as scene imagery with a caption. Never present a photo of someone else as this person; when unsure, choose none and rely on typography.
Logo rules: use the logo only if a candidate is clearly a logo/wordmark of acceptable quality.`;

  const input = `PERSON:\n${identityBrief(ctx.identity)}\n\nRECOMMENDED DIRECTION: ${ctx.council?.recommendation?.direction} — ${ctx.council?.directions?.find((d) => d.label === ctx.council?.recommendation?.direction)?.editorial_title || 'n/a'}\nDIRECTION A: ${ctx.council?.directions?.[0]?.editorial_title || 'n/a'} — ${ctx.council?.directions?.[0]?.visual_direction || ''}\nDIRECTION B: ${ctx.council?.directions?.[1]?.editorial_title || 'n/a'} — ${ctx.council?.directions?.[1]?.visual_direction || ''}\n\nWEBSITE: ${site?.reachable ? `${site.url}\nTitle: ${site.title}\nDescription: ${site.description}\nTheme colour: ${site.theme_color || 'none'}\nExtracted colours (most frequent saturated first): ${site.colours.map((c) => `${c.hex} (x${c.count})`).join(', ') || 'none'}\nFonts: ${site.fonts.map((f) => f.family).join(', ') || 'none'}\nAbout text: ${site.about_text.slice(0, 800)}` : 'not reachable / not identified'}\n\nLOGO CANDIDATES:\n${logos.map((l, i) => `${i}: ${l.why}, ${l.mime}, ${Math.round(l.bytes / 1024)}KB — vision: ${l.vision ? `${l.vision.kind}; ${l.vision.description}; quality ${l.vision.quality}; colours ${l.vision.dominant_colours.join(' ')}` : 'n/a'}`).join('\n') || 'none'}\n\nPHOTO CANDIDATES:\n${photos.map((p, i) => `${i}: origin=${p.origin}; provenance=${p.provenance || (p.origin === 'upload' ? 'uploaded by requester: ' + p.name : '')}; confidence=${p.confidence || 'supplied'}; page=${p.page_url || ''} — vision: ${p.vision ? `${p.vision.kind}; ${p.vision.people_count} people; ${p.vision.description}; quality ${p.vision.quality}` : 'n/a'}`).join('\n') || 'none'}`;

  const { data } = await askJSON({ name: 'design_specification', schema: designSchema, instructions, input, model: config.model, reasoning: 'medium', onEvent });

  // Resolve decisions into concrete assets.
  const logo = data.logo_decision.use && logos[data.logo_decision.candidate_index] ? logos[data.logo_decision.candidate_index] : null;
  const portrait = data.photo_decisions.map((d) => ({ d, p: photos[d.candidate_index] })).find((x) => x.d.use && x.p && (x.d.role === 'cover_portrait' || x.d.role === 'portrait'));
  const company = data.photo_decisions.map((d) => ({ d, p: photos[d.candidate_index] })).filter((x) => x.d.use && x.p && x.d.role === 'company').slice(0, 2);
  return {
    ...data,
    assets: {
      logo: logo ? { dataUrl: logo.dataUrl, source: logo.url || 'website' } : null,
      portrait: portrait ? { dataUrl: portrait.p.dataUrl, credit: portrait.p.origin === 'upload' ? `Photograph supplied to UNTOLD PEOPLE (${portrait.p.name})` : `Photograph: ${safeHost(portrait.p.page_url || portrait.p.url || '')}`, provenance: portrait.p.provenance || 'uploaded', reason: portrait.d.reason } : null,
      company: company.map((x) => ({ dataUrl: x.p.dataUrl, credit: x.p.origin === 'upload' ? `Supplied (${x.p.name})` : `Image: ${safeHost(x.p.page_url || x.p.url || '')}`, reason: x.d.reason })),
    },
    extracted: {
      colours: site?.colours || [],
      fonts: site?.fonts || [],
      website_reachable: Boolean(site?.reachable),
      photo_candidates_considered: photos.length,
      logo_candidates_considered: logos.length,
    },
  };
}

/** Brand material + vision descriptions. Separate so the server can start it while the analyst is still working. */
export async function prepareVisualMaterial(ctx, onEvent) {
  const material = await gatherBrandMaterial(ctx, onEvent);
  const described = await describeImages(material, onEvent);
  return { material, described };
}

export async function directCreative(ctx, onEvent, prepared = null) {
  const { material, described } = prepared || (await prepareVisualMaterial(ctx, onEvent));
  return designSpecification(ctx, material, described, onEvent);
}
