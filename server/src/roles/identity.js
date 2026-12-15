// STAGE 1 — Understanding identity.
// Resolves who the request is about and how confident we are, before any deep research is spent.
import { askJSON, obj, str, num, arr, en } from '../llm.js';
import { config } from '../config.js';
import { INTEGRITY_RULES, describeUploads } from './common.js';

const schema = obj({
  status: en(['confident', 'ambiguous', 'insufficient'], 'confident = one clearly identified real person; ambiguous = several plausible people; insufficient = not enough to identify anyone'),
  confidence: num('0 to 1'),
  person: obj({
    full_name: str('Best canonical public name, or empty if unknown'),
    also_known_as: arr(str()),
    role: str('e.g. Founder & Managing Director'),
    company: str(),
    company_website: str('Full URL or empty'),
    location: str(),
    industry: str(),
    public_profiles: arr(obj({ platform: str(), url: str(), note: str('what makes you believe this is the same person') })),
  }),
  reasoning: str('How you matched the input to this person, and what might be wrong'),
  candidates: arr(obj({ name: str(), description: str(), why_might_match: str() }), 'Other plausible matches, if any'),
  questions_for_user: arr(str(), 'What extra identification details would resolve ambiguity (empty if confident)'),
  key_sources: arr(obj({ title: str(), url: str() })),
  headline_facts: arr(obj({ statement: str('One specific, sourced fact'), source_url: str() }), 'Up to 6 facts that a reader needs to understand who this person is (role, company, what the company does, scale only if sourced, notable public moments). Empty if not confident.'),
});

export async function resolveIdentity(ctx, onEvent) {
  const { raw, region, uploads } = ctx.input;
  const quick = ctx.depth === 'snapshot';
  const instructions = `You are the identity-resolution step of UNTOLD BRAIN, an internal research tool used by UNTOLD PEOPLE (Kochi, Kerala, India) to research business founders and professionals from public information.
Your only job: work out exactly which real person the request refers to, using the supplied text and a few targeted web searches (company site, LinkedIn public page title, news). Default geography when the request is silent: ${region}.
Rules:
- Use web search sparingly (${quick ? '1–3' : '2–5'} searches) to confirm the match. Do not research the life story yet.${quick ? ' Speed matters: this is the one-minute snapshot, so stop searching as soon as the match is clear.' : ''}
- If the name is common and the input lacks a company, city or URL that pins it down, return status "ambiguous" with candidates and precise questions_for_user.
- If there is no usable identity (e.g. only a first name, or gibberish), return "insufficient".
- Never guess. A wrong match would produce a misleading report about the wrong human being.
- When confident, also return up to 6 headline_facts, each tied to a source URL you actually read. These form a one-minute snapshot; do not pad.
${INTEGRITY_RULES}`;

  const input = `REQUEST TEXT (pasted by the UNTOLD PEOPLE team, may contain a name, company, URLs, location and notes):\n"""\n${raw}\n"""\n\nUPLOADS:\n${describeUploads(uploads)}`;

  const { data } = await askJSON({
    name: 'identity_resolution',
    schema,
    instructions,
    input,
    webSearch: true,
    model: quick ? config.snapshotModel : config.model,
    reasoning: 'low',
    onEvent,
  });
  return data;
}
