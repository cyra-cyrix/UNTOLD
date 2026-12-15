// ROLE 3 — STORY DETECTIVE (no web access: works only from the dossier)
import { askJSON, obj, str, arr, en, CLASSIFICATIONS } from '../llm.js';
import { config } from '../config.js';
import { INTEGRITY_RULES, identityBrief } from './common.js';

const classification = en(CLASSIFICATIONS);
const point = obj({ point: str(), classification, basis: str('Which findings/sources support this, or why it is a hypothesis'), source_urls: arr(str()) });

const schema = obj({
  distinctive_characteristics: arr(point, 'What makes this professional distinctive'),
  milestones: arr(point),
  turning_points: arr(point, 'Potential turning points visible in the public record'),
  expertise: arr(point),
  professional_philosophy: arr(point, 'Only from the person’s own public words or documented decisions'),
  unusual_decisions: arr(point),
  documented_contributions: arr(point, 'Community, industry or institutional contributions'),
  untold_hypotheses: arr(
    obj({ hypothesis: str(), why_plausible: str(), what_would_confirm: str('What to ask or check'), classification: en(['INTERPRETATION', 'CREATIVE IDEA']) }),
    'Potential untold stories — clearly editorial hypotheses, never asserted as fact'
  ),
  information_gaps: arr(str()),
  interview_questions: arr(str(), 'Questions only a personal interview can answer'),
  evidence_quality: obj({ rating: en(['strong', 'moderate', 'thin']), explanation: str() }),
});

export async function detectStories(ctx, onEvent) {
  const instructions = `You are ROLE 3 — STORY DETECTIVE at UNTOLD BRAIN (UNTOLD PEOPLE, Kochi, Kerala, India).
You receive a sourced research dossier and a business/regional analysis. You have no web access. Analyse the material to discover: distinctive professional characteristics; business milestones; potential turning points; expertise; professional philosophy; unusual business decisions; publicly documented contributions; potential untold stories; information gaps.
Separate established facts from editorial hypotheses rigorously. Never invent private life events, motivations, feelings or family details. A hypothesis must be phrased as a question the person could answer, and labelled INTERPRETATION or CREATIVE IDEA.
${INTEGRITY_RULES}`;

  const r = ctx.research;
  const a = ctx.analysis;
  const input = `TARGET PERSON:\n${identityBrief(ctx.identity)}\n\nDOSSIER SUMMARY:\n${r.summary}\n\nPROFESSIONAL IDENTITY:\n${r.professional_identity}\n\nCOMPANY BACKGROUND:\n${r.company_background}\n\nFINDINGS:\n${r.findings.map((f) => `- [${f.classification}] (${f.category}${f.date ? ', ' + f.date : ''}) ${f.statement} ${f.source_urls.slice(0, 2).join(' ')}`).join('\n')}\n\nTIMELINE:\n${r.timeline.map((t) => `- ${t.when}: ${t.event} [${t.classification}]`).join('\n')}\n\nDIGITAL PRESENCE:\n${r.digital_presence.map((d) => `- ${d.platform}: ${d.observation} [${d.classification}] ${d.url}`).join('\n')}\n\nMEDIA COVERAGE:\n${r.media_coverage.map((m) => `- ${m.title} (${m.publisher}, ${m.date}): ${m.gist} ${m.url}`).join('\n')}\n\nGAPS NOTED BY RESEARCHER:\n${r.gaps.map((g) => `- ${g}`).join('\n')}\n\nINDUSTRY CONTEXT:\n${a.industry_context}\n\nREGIONAL CONTEXT:\n${a.regional_context}\n\nCONNECTIONS:\n${a.connections.map((c) => `- [${c.classification}] ${c.theme}: ${c.statement} — ${c.relevance}`).join('\n')}\n\nANALYST CAUTION: ${a.caution}`;

  const { data } = await askJSON({ name: 'story_detective', schema, instructions, input, model: config.model, reasoning: ctx.depth === 'brief' ? 'low' : 'medium', onEvent });
  return data;
}
