// ROLE 2 — BUSINESS AND REGIONAL ANALYST
import { askJSON, obj, str, arr, en, CLASSIFICATIONS } from '../llm.js';
import { config } from '../config.js';
import { INTEGRITY_RULES, identityBrief } from './common.js';

const classification = en(CLASSIFICATIONS);
const schema = obj({
  industry_context: str('How this person’s sector works and is evolving, relevant to their business'),
  regional_context: str('Kochi / Kerala context genuinely relevant to this business: ecosystem, history, clusters, trade, institutions'),
  connections: arr(
    obj({ theme: str(), statement: str(), relevance: str('Why this matters for the person’s story'), classification, source_urls: arr(str()) }),
    '5–12 specific, sourced connections between the person’s work and the industry or region'
  ),
  institutions: arr(obj({ name: str(), relationship: str('Documented relationship to the person/company, or “none documented”'), classification, source_urls: arr(str()) })),
  industry_evolution: arr(obj({ when: str(), development: str(), source_urls: arr(str()) })),
  sources: arr(obj({ title: str(), url: str(), publisher: str() })),
  caution: str('Where the regional link is contextual rather than documented about this person'),
});

export async function analyseBusiness(ctx, onEvent) {
  const instructions = `You are ROLE 2 — BUSINESS AND REGIONAL ANALYST at UNTOLD BRAIN (UNTOLD PEOPLE, Kochi, Kerala, India).
Investigate the relationship between this person’s work and their industry and region. Use web search (${ctx.depth === 'brief' ? 'at most 3 searches' : '5–10 searches'}). When relevant, explore: the Kochi business ecosystem, Kerala’s industrial and trade history, manufacturing/service clusters, entrepreneurship culture, regional trade, business institutions (chambers, associations, government bodies), community contributions and how the industry has evolved.
Identify meaningful context WITHOUT manufacturing connections: a connection is only stated as fact when a source ties this person or company to it; otherwise label it INTERPRETATION and say it is context, not biography.
${INTEGRITY_RULES}`;

  const r = ctx.research;
  const input = `TARGET PERSON:\n${identityBrief(ctx.identity)}\n\nRESEARCH DOSSIER SUMMARY:\n${r.summary}\n\nCOMPANY BACKGROUND:\n${r.company_background}\n\nKEY FINDINGS:\n${r.findings.slice(0, 25).map((f) => `- [${f.classification}] ${f.statement}`).join('\n')}\n\nDefault geography: ${ctx.input.region}.`;

  const { data, meta } = await askJSON({
    name: 'business_regional_analysis',
    schema,
    instructions,
    input,
    webSearch: true,
    model: config.model,
    reasoning: ctx.depth === 'brief' ? 'low' : 'medium',
    onEvent,
  });
  const known = new Set((data.sources || []).map((s) => s.url));
  for (const c of meta.citations) if (!known.has(c.url)) data.sources.push({ title: c.title || c.url, url: c.url, publisher: '' });
  data._meta = { searches: meta.searches };
  return data;
}
