// ROLE 4 — EDITORIAL DEBATE COUNCIL
import { askJSON, obj, str, arr, en, bool, num, CLASSIFICATIONS } from '../llm.js';
import { config } from '../config.js';
import { INTEGRITY_RULES, identityBrief } from './common.js';

const classification = en(CLASSIFICATIONS);
const direction = obj({
  label: en(['A', 'B']),
  editorial_title: str('A magazine-grade title, max 8 words'),
  subtitle: str('One-line deck under the title'),
  central_identity: str('Who the person is in this narrative, in one or two sentences'),
  positioning_statement: str(),
  target_audience: str('Specific audience and why they care'),
  why_interesting: str('Why this narrative is interesting and distinct'),
  supporting_evidence: arr(obj({ point: str(), classification, source_urls: arr(str()) }), '4–8 items drawn from the dossier'),
  headlines: arr(str(), 'Exactly five compelling headline ideas'),
  content_themes: arr(str(), 'Exactly five content themes'),
  visual_direction: str('Photography, colour, typography and layout mood for this narrative'),
  interview_explorations: arr(str(), 'What to explore in a personal interview to deepen this narrative'),
});
const review = obj({ strengths: arr(str()), limitations: arr(str()), evidence_quality: en(['strong', 'moderate', 'thin']), evidence_note: str() });

const schema = obj({
  sufficient_evidence: bool('false if the public record is too thin to responsibly propose two directions'),
  insufficiency_note: str('If false: what is missing and what a human should do; else empty'),
  directions: arr(direction, 'Exactly two genuinely different directions when sufficient_evidence is true; otherwise may contain one provisional sketch or be empty'),
  critique: obj({
    direction_a: review,
    direction_b: review,
    challenges_raised: arr(str(), 'Specific challenges from the internal critical review: generic positioning, repeated ideas, unsupported achievements, weak storytelling, unclear audience, insufficient evidence'),
    changes_made: arr(str(), 'How the directions were revised in response'),
    differentiation_check: str('Why A and B are genuinely different (audience, value proposition, tone)'),
  }),
  recommendation: obj({ direction: en(['A', 'B', 'NONE']), reasoning: str(), confidence: num('0 to 1') }),
  open_questions: arr(str(), 'Questions for further exploration'),
});

export async function debateDirections(ctx, onEvent) {
  const instructions = `You are ROLE 4 — EDITORIAL DEBATE COUNCIL at UNTOLD BRAIN (UNTOLD PEOPLE, Kochi, Kerala, India), a council of senior editors producing personal storytelling directions for an SME founder or business owner.
Generate TWO substantially different storytelling directions from the dossier and detective analysis. Each must contain: editorial title, central identity, positioning statement, target audience, why this narrative is interesting, supporting public evidence (with classifications and sources), five headline ideas, five content themes, suggested visual direction, and what to explore in a personal interview.
The two narratives must differ in audience OR value proposition AND in tone. Not two flavours of “visionary leader”.
Then run an internal critical review. Challenge: generic positioning, repeated ideas, unsupported achievements, weak storytelling, unclear audience, insufficient evidence. Revise, and record what changed. Select a provisional recommended direction with reasoning.
If the research is too thin to support two honest directions, set sufficient_evidence=false, explain, and do NOT force it: flag for human review.
Headlines and themes are CREATIVE IDEAS; they must not assert unverified facts (e.g. no “award-winning” unless an award is VERIFIED).
${INTEGRITY_RULES}`;

  const r = ctx.research;
  const d = ctx.detective;
  const a = ctx.analysis;
  const list = (xs, f) => (xs || []).map(f).join('\n');
  const pts = (xs) => list(xs, (p) => `- [${p.classification}] ${p.point} (${p.basis})`);
  const input = `TARGET PERSON:\n${identityBrief(ctx.identity)}\n\nDOSSIER SUMMARY:\n${r.summary}\n\nCOMPANY BACKGROUND:\n${r.company_background}\n\nKEY FINDINGS:\n${list(r.findings, (f) => `- [${f.classification}] ${f.statement} ${f.source_urls.slice(0, 2).join(' ')}`)}\n\nDIGITAL PRESENCE:\n${list(r.digital_presence, (x) => `- ${x.platform}: ${x.observation}`)}\n\nREGIONAL/INDUSTRY CONNECTIONS:\n${list(a.connections, (c) => `- [${c.classification}] ${c.theme}: ${c.statement}`)}\n\nDETECTIVE — DISTINCTIVE CHARACTERISTICS:\n${pts(d.distinctive_characteristics)}\n\nTURNING POINTS:\n${pts(d.turning_points)}\n\nEXPERTISE:\n${pts(d.expertise)}\n\nPHILOSOPHY:\n${pts(d.professional_philosophy)}\n\nUNUSUAL DECISIONS:\n${pts(d.unusual_decisions)}\n\nCONTRIBUTIONS:\n${pts(d.documented_contributions)}\n\nUNTOLD HYPOTHESES:\n${list(d.untold_hypotheses, (h) => `- [${h.classification}] ${h.hypothesis} — ${h.why_plausible}`)}\n\nINFORMATION GAPS:\n${list(d.information_gaps, (g) => `- ${g}`)}\n\nEVIDENCE QUALITY: ${d.evidence_quality.rating} — ${d.evidence_quality.explanation}`;

  const { data } = await askJSON({ name: 'editorial_debate', schema, instructions, input, model: config.model, reasoning: 'medium', onEvent }); // medium: the same two-direction debate in roughly half the time of 'high'

  // Normalise: labels, exactly 5 headlines/themes where possible.
  data.directions = (data.directions || []).slice(0, 2).map((dir, i) => ({
    ...dir,
    label: i === 0 ? 'A' : 'B',
    headlines: (dir.headlines || []).slice(0, 5),
    content_themes: (dir.content_themes || []).slice(0, 5),
  }));
  if (data.sufficient_evidence && data.directions.length < 2) {
    data.sufficient_evidence = false;
    data.insufficiency_note = data.insufficiency_note || 'The council returned fewer than two directions; flagged for human review.';
  }
  return data;
}
