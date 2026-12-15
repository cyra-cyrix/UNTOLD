// ROLE 1 — INVESTIGATIVE RESEARCHER
import { askJSON, obj, str, arr, en, CLASSIFICATIONS } from '../llm.js';
import { config } from '../config.js';
import { INTEGRITY_RULES, describeUploads, identityBrief } from './common.js';

const classification = en(CLASSIFICATIONS);
const schema = obj({
  summary: str('5–8 sentence factual summary of what public information establishes about this person'),
  professional_identity: str('Who this person is professionally, as the public record shows it'),
  company_background: str('Company history, what it does, scale indicators only when sourced'),
  findings: arr(
    obj({
      statement: str('One specific factual statement'),
      classification,
      category: en(['identity', 'company', 'career', 'milestone', 'media', 'award', 'association', 'appearance', 'social', 'philosophy', 'other']),
      date: str('Year or date if known, else empty'),
      source_urls: arr(str()),
      notes: str('Caveats, e.g. single source, possible namesake'),
    }),
    '15–40 findings'
  ),
  timeline: arr(obj({ when: str(), event: str(), classification, source_urls: arr(str()) }), 'Chronological public milestones'),
  digital_presence: arr(
    obj({ platform: str(), url: str(), observation: str('What is publicly visible: tone, themes, activity level, follower scale if displayed'), classification }),
    'Website, LinkedIn, Instagram, Facebook, YouTube, press — only publicly visible information'
  ),
  media_coverage: arr(obj({ title: str(), publisher: str(), url: str(), date: str(), gist: str() })),
  sources: arr(
    obj({
      title: str(),
      url: str(),
      publisher: str(),
      type: en(['official_site', 'news', 'interview', 'directory', 'registry', 'social', 'video', 'award', 'other']),
      reliability: en(['high', 'medium', 'low']),
      what_it_supports: str(),
    })
  ),
  photo_candidates: arr(
    obj({
      image_url: str('Direct image URL if visible, else empty'),
      page_url: str('The page where the photograph appears'),
      description: str(),
      depicts_person_confidence: en(['high', 'medium', 'low']),
      why: str('Why you believe it shows this exact person (caption, official team page, Wikipedia infobox…)'),
    }),
    'Publicly accessible photographs of the person or company, with provenance. Empty if none found.'
  ),
  possible_confusions: arr(str(), 'Other people/companies with similar names that you excluded'),
  gaps: arr(str(), 'What the public record does not establish'),
});

export async function investigate(ctx, onEvent) {
  const instructions = `You are ROLE 1 — INVESTIGATIVE RESEARCHER at UNTOLD BRAIN (UNTOLD PEOPLE, Kochi, Kerala, India).
Build a sourced research dossier on ONE identified person using publicly accessible information. Use web search ${ctx.depth === 'brief' ? 'efficiently (at most 6 distinct searches, favouring the richest pages)' : 'thoroughly (aim for 8–15 distinct searches)'}: the company website (about/team/history pages), news coverage, interviews, podcasts, YouTube talks, award announcements, industry association pages, event appearances, public directory and registry listings, and publicly visible social profiles.
Research: professional identity; company history; business activities; career milestones; public interviews; news coverage; articles; awards and recognitions; industry associations; public appearances; publicly accessible social content; official company information.
Prioritise original sources and credible publications. Record the URL of everything you rely on. Where the person is only lightly documented, say so — a thin, honest dossier is far more valuable than an embellished one.
Also note photographs with clear provenance (official team page, press article caption naming the person, Wikipedia infobox) for the design team; never pass on an image unless the page itself ties it to this person.
${INTEGRITY_RULES}`;

  const input = `TARGET PERSON (resolved identity):\n${identityBrief(ctx.identity)}\n\nORIGINAL REQUEST TEXT:\n"""\n${ctx.input.raw}\n"""\n\nUPLOADS:\n${describeUploads(ctx.input.uploads)}\n\nDefault geography: ${ctx.input.region}.`;

  const { data, meta } = await askJSON({
    name: 'research_dossier',
    schema,
    instructions,
    input,
    webSearch: true,
    model: config.model,
    reasoning: ctx.depth === 'brief' ? 'low' : 'medium',
    onEvent,
  });
  // Merge citations the model actually read into the source list if it forgot to list them.
  const known = new Set((data.sources || []).map((s) => s.url));
  for (const c of meta.citations) {
    if (!known.has(c.url)) data.sources.push({ title: c.title || c.url, url: c.url, publisher: '', type: 'other', reliability: 'medium', what_it_supports: 'Cited during research' });
  }
  data._meta = { searches: meta.searches, citations: meta.citations.length };
  return data;
}
