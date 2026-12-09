// Shared instructions and helpers used by every specialist role.
import { CLASSIFICATIONS } from '../llm.js';

export const INTEGRITY_RULES = `
FACTUAL INTEGRITY RULES (mandatory):
- Classify every important statement: VERIFIED (supported by reliable evidence you actually read), REPORTED (found in one public source, not independently corroborated), UNKNOWN (not established), INTERPRETATION (a strategic conclusion drawn from facts), CREATIVE IDEA (a proposed editorial concept).
- Never fabricate financial figures, employment numbers, qualifications, awards, personal history, family details, achievements, testimonials or relationships. If something is unavailable, say so explicitly.
- Do not confuse people with similar names. If a source may concern a different person with the same or a similar name, exclude it or mark it UNKNOWN and say why.
- Only use publicly accessible information. Never attempt to bypass access restrictions or read private/protected social media content. Publicly visible profile descriptions are acceptable.
- Attach source URLs to every factual statement. Prefer original sources (the company's own site, interviews, reputable publications, official registries) over aggregators.
- Write in clear, specific British English. No marketing fluff.
`.trim();

export const CLASSIFICATION_LIST = CLASSIFICATIONS.join(', ');

/** Summarise the uploaded documents for the model (text only; images are described separately). */
export function describeUploads(uploads = []) {
  if (!uploads.length) return 'No files were uploaded.';
  return uploads
    .map((u, i) => {
      if (u.kind === 'image') return `File ${i + 1}: image "${u.name}" (${u.mime}, ${Math.round(u.size / 1024)} KB) — supplied by the requester as a logo/photograph/supporting image.`;
      const text = (u.text || '').trim();
      return `File ${i + 1}: document "${u.name}" (${u.mime}). Extracted text (truncated):\n"""\n${text.slice(0, 6000)}\n"""`;
    })
    .join('\n\n');
}

export function identityBrief(identity) {
  const p = identity?.person || {};
  return [
    `Full name: ${p.full_name || 'unknown'}`,
    p.also_known_as?.length ? `Also known as: ${p.also_known_as.join(', ')}` : null,
    `Role: ${p.role || 'unknown'}`,
    `Company / organisation: ${p.company || 'unknown'}`,
    `Company website: ${p.company_website || 'unknown'}`,
    `Location: ${p.location || 'unknown'}`,
    `Industry: ${p.industry || 'unknown'}`,
    `Identity confidence: ${identity?.status} (${Math.round((identity?.confidence || 0) * 100)}%)`,
    `Disambiguation notes: ${identity?.reasoning || ''}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function clampList(list, n) {
  return Array.isArray(list) ? list.slice(0, n) : [];
}
