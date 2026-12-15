// SNAPSHOT — the one-minute answer. Runs only in the Snapshot tier, after identity is confirmed.
// Writes a plain summary of who the person is and an honest read of their potential to build a public
// profile (the first 5,000 followers) from their current role and standing. Fast model, few searches.
import { askJSON, obj, str, arr, en } from '../llm.js';
import { config } from '../config.js';
import { INTEGRITY_RULES, identityBrief } from './common.js';

const schema = obj({
  summary: str('3–5 plain sentences: who this person is, what they do, where, and why they matter in their field or community. Facts only, from the identity notes or pages you read; say "not established" for anything unknown.'),
  role_in_society: str('One sentence on the standing their current designation gives them (e.g. runs a 40-year-old hotel group; heads a hospital department; elected office bearer of an industry body). Mark INTERPRETATION if inferred.'),
  public_presence: arr(obj({
    platform: str('LinkedIn, Instagram, X, YouTube, Facebook, personal website, press coverage, other'),
    status: en(['found', 'not_found', 'unclear'], 'found = you saw a public page that is clearly this person'),
    url: str('URL if found, else empty'),
    note: str('What is publicly visible, e.g. "profile exists, posts rarely", "followers shown as 2.3k on the public page", "mentioned in 3 news articles". Never guess counts.'),
  }), 'Platforms checked; include at least LinkedIn and press coverage.'),
  profile_potential: obj({
    rating: en(['strong', 'promising', 'limited', 'unclear'], 'Realistic potential to reach 5,000+ genuine followers from the current role'),
    reasoning: str('Why, in 2–4 sentences. INTERPRETATION. Reference the actual facts (role, scale of what they lead, existing visibility, sector interest).'),
    reach_drivers: arr(str(), '2–5 concrete assets that would attract followers: a respected institution, a sector people care about, media interest, a story, expertise.'),
    obstacles: arr(str(), '1–4 honest obstacles: thin public record, no existing presence, niche sector, sensitive industry.'),
    first_five_thousand: str('Who the first 5,000 genuine followers realistically are (customers, peers, local community, students, sector professionals, diaspora…) and why they would follow. INTERPRETATION.'),
  }),
  content_angles: arr(str(), '3 short CREATIVE IDEA angles for a public profile, each grounded in a sourced fact about the person.'),
  verdict: str('One sentence for the UNTOLD PEOPLE team: is this person worth a deeper research run, and why.'),
  caveats: arr(str(), 'Anything the team must know: facts that are REPORTED only, name collisions, pages you could not verify.'),
});

export async function writeSnapshot(ctx, onEvent) {
  const id = ctx.identity;
  const facts = (id?.headline_facts || []).map((f, i) => `${i + 1}. ${f.statement} — ${f.source_url}`).join('\n') || 'none recorded';
  const profiles = (id?.person?.public_profiles || []).map((p) => `- ${p.platform}: ${p.url} (${p.note})`).join('\n') || 'none recorded';
  const sources = (id?.key_sources || []).map((s) => `- ${s.title}: ${s.url}`).join('\n') || 'none recorded';

  const instructions = `You write the SNAPSHOT for UNTOLD BRAIN, an internal tool of UNTOLD PEOPLE (Kochi, Kerala, India), a studio that helps founders and professionals tell their story publicly.
The team needs, in under a minute: (1) a simple, accurate summary of who this person is, and (2) an honest view of whether their current designation and role in society could carry a public profile of 5,000+ genuine followers.
Rules:
- Start from the identity notes below; they were just verified. Run 1–3 web searches, no more: always one for the person's public social presence (name + organisation with Instagram / LinkedIn / X / YouTube), and optionally one for recent press coverage. Report what those results actually show. Speed matters more than completeness here; a deeper run follows if the team wants it.
- Follower or connection counts may be stated only if you saw them on a public page, and then say where. Otherwise write "not visible".
- Potential ratings and audience descriptions are INTERPRETATION; say so, and ground them in facts about the role, the organisation and existing visibility. Do not flatter.
- Do not read private or login-walled content. Do not confuse namesakes.
${INTEGRITY_RULES}`;

  const input = `IDENTITY (verified in the previous step):\n${identityBrief(id)}\n\nHEADLINE FACTS:\n${facts}\n\nPUBLIC PROFILES ALREADY FOUND:\n${profiles}\n\nKEY SOURCES:\n${sources}\n\nORIGINAL REQUEST TEXT:\n"""\n${ctx.input.raw}\n"""`;

  const { data } = await askJSON({
    name: 'snapshot_summary',
    schema,
    instructions,
    input,
    webSearch: true,
    model: config.snapshotModel,
    reasoning: 'low',
    onEvent,
  });
  return tidy(data);
}

/** The model tends to embed markdown citations such as "([site](https://…?utm_source=openai))" in prose. Keep prose readable;
 *  the URL fields keep their links (minus tracking parameters). */
function tidy(value, key = '') {
  if (Array.isArray(value)) return value.map((v) => tidy(v, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tidy(v, k)]));
  if (typeof value !== 'string') return value;
  if (key === 'url' || key === 'source_url') return value.replace(/[?&]utm_source=openai\b/g, '');
  return value
    .replace(/\(\s*\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)(?:\s*,\s*\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))*\s*\)/g, (m) => `(${[...m.matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]).join(', ')})`)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
