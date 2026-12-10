// Builds the 9-page editorial HTML for the UNTOLD edition from the pipeline context.
import { fontFaceCss } from './render.js';
import { hexToRgb } from '../brand.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return ''; } };
const tagClass = (c) => 'tag tag-' + String(c || 'unknown').toLowerCase().replace(/\s+/g, '-');

function isLight(hex) { const [r, g, b] = hexToRgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6; }
function safeHex(h, fallback) { return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(h || '') ? h : fallback; }

/** Global numbered source index: url -> n. */
function sourceIndex(ctx) {
  const map = new Map();
  const list = [];
  const canon = (u) => { try { const x = new URL(u); [...x.searchParams.keys()].forEach((k) => { if (/^utm_/i.test(k)) x.searchParams.delete(k); }); x.hash = ''; return x.toString().replace(/\/$/, ''); } catch { return u; } };
  const add = (url, title, publisher) => {
    if (!url) return;
    const key = canon(url);
    if (map.has(key)) { if (!map.has(url)) map.set(url, map.get(key)); return; }
    map.set(key, list.length + 1); map.set(url, list.length + 1);
    list.push({ n: list.length + 1, url: key, title: title || '', publisher: publisher || '' });
  };
  for (const s of ctx.research?.sources || []) add(s.url, s.title, s.publisher);
  for (const s of ctx.analysis?.sources || []) add(s.url, s.title, s.publisher);
  const addUrls = (urls) => (urls || []).forEach((u) => add(u, '', ''));
  for (const f of ctx.research?.findings || []) addUrls(f.source_urls);
  for (const d of ctx.council?.directions || []) for (const e of d.supporting_evidence || []) addUrls(e.source_urls);
  return { map, list };
}

export function buildHtml(ctx) {
  const { identity, research: r, analysis: a, detective: d, council: c, design } = ctx;
  const p = identity.person;
  const src = sourceIndex(ctx);
  const ref = (urls) => {
    const ns = [...new Set((urls || []).map((u) => src.map.get(u)).filter(Boolean))].slice(0, 3);
    return ns.length ? `<sup class="ref">${ns.join(',')}</sup>` : '';
  };
  const tag = (cl) => `<span class="${tagClass(cl)}">${esc(cl)}</span>`;

  const pal = {
    primary: safeHex(design.palette.primary, '#1f2a44'),
    secondary: safeHex(design.palette.secondary, '#6b7280'),
    accent: safeHex(design.palette.accent, '#b5402a'),
    paper: safeHex(design.palette.paper, '#f7f4ee'),
    ink: safeHex(design.palette.ink, '#15161a'),
  };
  if (isLight(pal.ink)) pal.ink = '#15161a';
  if (!isLight(pal.paper)) pal.paper = '#f7f4ee';
  const display = design.typography.display || 'Fraunces';
  const text = design.typography.text || 'Instrument Sans';
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const brandWord = `<span class="wordmark">UNTOLD <em>PEOPLE</em></span>`;

  const folio = (n, label) => `<div class="folio"><span>${brandWord} · Kochi</span><span>${esc(label)}</span><span>${String(n).padStart(2, '0')}</span></div>`;
  const kicker = (n, t) => `<div class="kicker"><span class="num">${String(n).padStart(2, '0')}</span><span class="line"></span><span>${esc(t)}</span></div>`;

  // ---------- PAGE 1: COVER ----------
  const portrait = design.assets.portrait;
  const cover = `
<section class="page cover ${portrait ? 'has-photo' : 'typographic'}">
  ${portrait ? `<div class="cover-photo"><img src="${portrait.dataUrl}" alt=""/><div class="shade"></div></div>` : `<div class="cover-art"><div class="orb"></div><div class="ring"></div></div>`}
  <div class="cover-top">
    <div>${brandWord}</div>
    <div class="cover-meta">UNTOLD BRAIN · Preliminary Research Edition<br/>${esc(date)}</div>
  </div>
  <div class="cover-main">
    <div class="cover-eyebrow">An editorial exploration of</div>
    <h1 class="cover-name">${esc(p.full_name)}</h1>
    <div class="cover-company">${esc([p.role, p.company].filter(Boolean).join(' · '))}</div>
    <div class="cover-rule"></div>
    <h2 class="cover-title">${esc(cut(design.cover_title || c.directions?.[0]?.editorial_title || 'The Untold Edition', 70))}</h2>
    <p class="cover-deck">${esc(cut(design.cover_deck || '', 160))}</p>
  </div>
  <div class="cover-bottom">
    <div class="cover-credit">${portrait ? esc(portrait.credit) : 'Typographic edition — no verified portrait in the public record'}</div>
    <div class="cover-folio">Edition ${esc(new Date().getFullYear())}</div>
  </div>
</section>`;

  // ---------- PAGE 2: WHAT WE DISCOVERED ----------
  const milestones = (r.timeline || []).slice(0, 6);
  const digital = (r.digital_presence || []).slice(0, 4);
  const keyFindings = (r.findings || []).filter((f) => f.classification === 'VERIFIED' || f.classification === 'REPORTED').slice(0, 6);
  const verified = (r.findings || []).filter((f) => f.classification === 'VERIFIED').length;
  const reported = (r.findings || []).filter((f) => f.classification === 'REPORTED').length;
  const discovered = `
<section class="page">
  <div class="body">
    <div class="head-row">${kicker(2, 'What we discovered')}${design.assets.logo ? `<img class="brand-logo" src="${design.assets.logo.dataUrl}" alt=""/>` : ''}</div>
    <h2 class="h-section">The public record of <em>${esc(p.full_name)}</em></h2>
    <div class="stats">
      <div><b>${Math.round((identity.confidence || 0) * 100)}%</b><span>identity confidence</span></div>
      <div><b>${src.list.length}</b><span>public sources</span></div>
      <div><b>${verified}</b><span>verified findings</span></div>
      <div><b>${reported}</b><span>reported, uncorroborated</span></div>
      <div><b>${esc(d.evidence_quality.rating)}</b><span>evidence quality</span></div>
    </div>
    <div class="cols-2">
      <div>
        <h3>Professional identity</h3>
        <p class="lead">${esc(cut(r.professional_identity, 520))}</p>
        <h3>Company background</h3>
        <p>${esc(cut(r.company_background, 640))}</p>
      </div>
      <div>
        <h3>Public milestones</h3>
        <ul class="timeline">${milestones.map((m) => `<li><span class="when">${esc(m.when)}</span><span>${esc(cut(m.event, 110))} ${tag(m.classification)}${ref(m.source_urls)}</span></li>`).join('')}</ul>
        <h3>Digital identity</h3>
        <ul class="plain">${digital.map((x) => `<li><b>${esc(x.platform)}</b> — ${esc(cut(x.observation, 120))} ${tag(x.classification)}</li>`).join('') || '<li class="muted">No publicly visible digital presence was identified.</li>'}</ul>
      </div>
    </div>
    <h3>Important research findings</h3>
    <ol class="findings">${keyFindings.map((f) => `<li>${esc(cut(f.statement, 140))} ${tag(f.classification)}${ref(f.source_urls)}</li>`).join('')}</ol>
    ${r.possible_confusions?.length ? `<p class="note"><b>Excluded as possible namesakes:</b> ${esc(cut(r.possible_confusions.join('; '), 220))}</p>` : ''}
    <p class="disclaimer">This edition is preliminary research compiled from publicly accessible information. It is not a verified biography. Classifications: VERIFIED = supported by reliable evidence; REPORTED = found in a public source, not independently corroborated; INTERPRETATION = strategic conclusion; CREATIVE IDEA = proposed editorial concept. Numbered references appear on page 08.</p>
  </div>
  ${folio(2, 'What we discovered')}
</section>`;

  // ---------- DIRECTION PAGES ----------
  const directionPages = (dir, startPage) => {
    const L = dir.label;
    const scene = design.assets.company?.[L === 'A' ? 0 : 1] || null;
    const opener = `
<section class="page direction">
  <div class="body">
    ${kicker(startPage, `Narrative direction ${L}`)}
    <div class="dir-letter">${L}</div>
    <h2 class="h-display">${esc(cut(dir.editorial_title, 60))}</h2>
    <p class="deck">${esc(cut(dir.subtitle, 140))}</p>
    <blockquote class="pull">${esc(cut(dir.positioning_statement, 260))}</blockquote>
    <div class="cols-2 tight">
      <div>
        <h3>Central identity</h3>
        <p>${esc(cut(dir.central_identity, 420))}</p>
        <h3>Target audience</h3>
        <p>${esc(cut(dir.target_audience, 420))}</p>
      </div>
      <div>
        <h3>Why this narrative is interesting</h3>
        <p>${esc(cut(dir.why_interesting, 900))}</p>
      </div>
    </div>
    ${scene ? `<figure class="scene"><img src="${scene.dataUrl}" alt=""/><figcaption>${esc(cut(scene.credit, 90))}</figcaption></figure>` : `<div class="explore"><h3>To explore in a personal interview</h3><ul class="plain small cols">${(dir.interview_explorations || []).slice(0, 4).map((q) => `<li>${esc(cut(q, 150))}</li>`).join('')}</ul></div>`}
  </div>
  ${folio(startPage, `Direction ${L} — ${cut(dir.editorial_title, 40)}`)}
</section>`;
    const evidence = (dir.supporting_evidence || []).slice(0, 7);
    const detail = `
<section class="page direction-detail">
  <div class="body">
    ${kicker(startPage + 1, `Narrative direction ${L} — evidence & ideas`)}
    <div class="cols-2 wide">
      <div>
        <h3>Supporting public evidence</h3>
        <ul class="evidence">${evidence.map((e) => `<li>${esc(cut(e.point, 190))} ${tag(e.classification)}${ref(e.source_urls)}</li>`).join('')}</ul>
        <h3>Content opportunities ${tag('CREATIVE IDEA')}</h3>
        <ul class="themes">${(dir.content_themes || []).map((t) => `<li>${esc(cut(t, 120))}</li>`).join('')}</ul>
      </div>
      <div>
        <h3>Sample headlines ${tag('CREATIVE IDEA')}</h3>
        <ol class="headlines">${(dir.headlines || []).map((h) => `<li>${esc(cut(h, 110))}</li>`).join('')}</ol>
        <div class="box">
          <h3>Visual direction</h3>
          <p>${esc(cut(dir.visual_direction, 520))}</p>
        </div>
        ${scene ? `<h3>To explore in a personal interview</h3><ul class="plain small">${(dir.interview_explorations || []).slice(0, 3).map((q) => `<li>${esc(cut(q, 140))}</li>`).join('')}</ul>` : ''}
      </div>
    </div>
  </div>
  ${folio(startPage + 1, `Direction ${L} — ${cut(dir.editorial_title, 40)}`)}
</section>`;
    return opener + detail;
  };

  // ---------- PAGE 7: DEBATE ----------
  const rev = (lbl, review, dir) => `
<div class="debate-col">
  <div class="dir-chip">${lbl}</div>
  <h3 class="h-mini">${esc(cut(dir?.editorial_title || '—', 60))}</h3>
  <h4>Strengths</h4><ul class="plain small">${(review?.strengths || []).slice(0, 4).map((s) => `<li>${esc(cut(s, 160))}</li>`).join('')}</ul>
  <h4>Limitations</h4><ul class="plain small">${(review?.limitations || []).slice(0, 4).map((s) => `<li>${esc(cut(s, 160))}</li>`).join('')}</ul>
  <h4>Evidence quality</h4><p class="small"><b class="cap">${esc(review?.evidence_quality || '')}</b> — ${esc(cut(review?.evidence_note || '', 200))}</p>
</div>`;
  const recDir = c.directions?.find((x) => x.label === c.recommendation.direction);
  const debate = `
<section class="page">
  <div class="body">
    ${kicker(7, 'The editorial debate')}
    <h2 class="h-section">Two ways to tell one story</h2>
    <p class="lead">${esc(cut(c.critique.differentiation_check, 380))}</p>
    <div class="debate">${rev('A', c.critique.direction_a, c.directions?.[0])}${rev('B', c.critique.direction_b, c.directions?.[1])}</div>
    <div class="cols-2 tight">
      <div>
        <h3>Challenges raised in review</h3>
        <ul class="plain small">${(c.critique.challenges_raised || []).slice(0, 5).map((s) => `<li>${esc(cut(s, 170))}</li>`).join('')}</ul>
      </div>
      <div>
        <h3>Questions for further exploration</h3>
        <ul class="plain small">${(c.open_questions || []).slice(0, 5).map((s) => `<li>${esc(cut(s, 170))}</li>`).join('')}</ul>
      </div>
    </div>
    <div class="recommend">
      <div class="rec-label">Provisional recommendation ${tag('INTERPRETATION')}</div>
      <div class="rec-title">${c.recommendation.direction === 'NONE' ? 'No direction recommended yet' : `Direction ${esc(c.recommendation.direction)} — ${esc(cut(recDir?.editorial_title || '', 60))}`}</div>
      <p>${esc(cut(c.recommendation.reasoning, 560))}</p>
      <div class="rec-conf">Council confidence ${Math.round((c.recommendation.confidence || 0) * 100)}% · subject to a personal interview</div>
    </div>
  </div>
  ${folio(7, 'The editorial debate')}
</section>`;

  // Insufficient-evidence variant replaces pages 3–7 with one flagged page.
  const flagged = `
<section class="page">
  <div class="body">
    ${kicker(3, 'Flagged for human review')}
    <h2 class="h-section">The public record is too thin for two confident directions</h2>
    <p class="lead">${esc(cut(c.insufficiency_note, 700))}</p>
    ${c.directions?.[0] ? `<h3>Provisional sketch</h3><p><b>${esc(c.directions[0].editorial_title)}</b> — ${esc(cut(c.directions[0].positioning_statement, 400))}</p>` : ''}
    <h3>What would unlock the edition</h3>
    <ul class="plain">${(c.open_questions || []).slice(0, 8).map((q) => `<li>${esc(cut(q, 180))}</li>`).join('')}</ul>
    <h3>Challenges raised</h3>
    <ul class="plain small">${(c.critique.challenges_raised || []).slice(0, 6).map((q) => `<li>${esc(cut(q, 180))}</li>`).join('')}</ul>
  </div>
  ${folio(3, 'Flagged for human review')}
</section>`;

  // ---------- PAGE 8: WHAT REMAINS UNTOLD ----------
  const untoldPageNo = c.sufficient_evidence ? 8 : 4;
  const untold = `
<section class="page untold">
  <div class="body">
    ${kicker(untoldPageNo, 'What remains untold')}
    <h2 class="h-section">What the public record <em>cannot</em> tell us</h2>
    <div class="cols-2">
      <div>
        <h3>Missing information</h3>
        <ul class="plain small">${[...(d.information_gaps || []), ...(r.gaps || [])].slice(0, 7).map((g) => `<li>${esc(cut(g, 150))}</li>`).join('')}</ul>
        <h3>Potential untold stories ${tag('CREATIVE IDEA')}</h3>
        <ul class="hypo">${(d.untold_hypotheses || []).slice(0, 5).map((h) => `<li><b>${esc(cut(h.hypothesis, 130))}</b><span>${esc(cut(h.what_would_confirm, 150))}</span></li>`).join('')}</ul>
      </div>
      <div>
        <h3>Questions for ${esc(p.full_name.split(' ')[0])}</h3>
        <ol class="questions">${[...(d.interview_questions || []), ...(c.directions || []).flatMap((x) => x.interview_explorations || [])].filter((q, i, arr) => arr.indexOf(q) === i).slice(0, 9).map((q) => `<li>${esc(cut(q, 170))}</li>`).join('')}</ol>
      </div>
    </div>
    <div class="sources">
      <h4>Source references</h4>
      <ol>${src.list.slice(0, 24).map((s) => `<li><span class="n">${s.n}</span> ${esc(cut(s.title || host(s.url), 70))}${s.publisher && s.publisher !== s.title ? ` <span class="pub">${esc(cut(s.publisher, 30))}</span>` : ''} <span class="url">${esc(cut(s.url.replace(/^https?:\/\/(www\.)?/, ''), 60))}</span></li>`).join('')}</ol>
      ${src.list.length > 24 ? `<p class="muted small">+${src.list.length - 24} further sources retained in the research dossier.</p>` : ''}
    </div>
  </div>
  ${folio(untoldPageNo, 'What remains untold')}
</section>`;

  // ---------- PAGE 9: INVITATION ----------
  const invPageNo = untoldPageNo + 1;
  const invitation = `
<section class="page invitation">
  <div class="body">
    ${kicker(invPageNo, 'The invitation')}
    <h2 class="h-display">The UNTOLD<br/>Deep Discovery Experience</h2>
    <p class="lead">Everything in this edition was found in public. It is a map of what the world can already see about ${esc(p.full_name)} — and, just as importantly, of what it cannot. The story that makes a founder genuinely untold is rarely on a website.</p>
    <div class="compare">
      <div>
        <h4>Public research</h4>
        <ul class="plain small">
          <li>Built from websites, press, interviews and public profiles</li>
          <li>Shows how the market currently reads you</li>
          <li>Finds the gaps, contradictions and unanswered questions</li>
          <li>Produces competing narrative hypotheses</li>
        </ul>
      </div>
      <div class="emph">
        <h4>Personal discovery</h4>
        <ul class="plain small">
          <li>Long-form conversations led by UNTOLD PEOPLE storytellers</li>
          <li>Turning points, decisions and beliefs in your own words</li>
          <li>Verification of every REPORTED fact with you</li>
          <li>One chosen narrative, developed into a complete personal storytelling programme</li>
        </ul>
      </div>
    </div>
    <ol class="steps">
      <li><b>01</b><span>A Deep Discovery conversation</span><em>Two to three hours with an UNTOLD PEOPLE storyteller, in person in Kochi or online.</em></li>
      <li><b>02</b><span>Choosing the narrative</span><em>Direction A, B or a third one that only the conversation could reveal.</em></li>
      <li><b>03</b><span>Telling it</span><em>Interviews, writing, photography and design, developed into a personal storytelling programme.</em></li>
    </ol>
    <div class="invite-cta">
      <div class="cta-title">Continue the journey with UNTOLD PEOPLE</div>
      <p>We invite ${esc(p.full_name.split(' ')[0])} to a Deep Discovery conversation in Kochi, where the questions on the previous page become the beginning of the story only you can tell.</p>
      <p class="small muted">Reply to the person at UNTOLD PEOPLE who shared this edition with you to arrange a conversation.</p>
    </div>
    <div class="invite-foot">${brandWord} · Human storytelling · Kochi, Kerala, India</div>
  </div>
  ${folio(invPageNo, 'The invitation')}
</section>`;

  const middle = c.sufficient_evidence ? directionPages(c.directions[0], 3) + directionPages(c.directions[1], 5) + debate : flagged;

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><title>UNTOLD — ${esc(p.full_name)}</title>
<style>
${fontFaceCss()}
:root{--primary:${pal.primary};--secondary:${pal.secondary};--accent:${pal.accent};--paper:${pal.paper};--ink:${pal.ink};--muted:color-mix(in srgb, var(--ink) 55%, var(--paper));--rule:color-mix(in srgb, var(--ink) 16%, var(--paper));--display:'${display}', 'Fraunces', serif;--text:'${text}', 'Instrument Sans', sans-serif;}
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff}
.page{width:210mm;height:297mm;position:relative;overflow:hidden;page-break-after:always;break-after:page;background:var(--paper);color:var(--ink);font-family:var(--text);font-size:calc(9.6pt * var(--fit,1));line-height:1.42;padding:16mm 15mm 18mm}
.page:last-child{page-break-after:auto;break-after:auto}
.body{height:100%;overflow:hidden;display:flex;flex-direction:column}
.wordmark{font-family:var(--text);font-weight:700;letter-spacing:.2em;font-size:.8em}
.wordmark em{font-style:normal;font-weight:400}
.folio{position:absolute;left:15mm;right:15mm;bottom:8mm;display:flex;justify-content:space-between;align-items:center;font-size:6.6pt;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);border-top:.4pt solid var(--rule);padding-top:2.2mm}
.kicker{display:flex;align-items:center;gap:3mm;font-size:.74em;letter-spacing:.24em;text-transform:uppercase;color:var(--accent);margin-bottom:4mm}
.kicker .num{font-family:var(--display);font-size:1.3em;letter-spacing:0;color:var(--primary)}
.kicker .line{flex:0 0 14mm;height:.5pt;background:var(--accent)}
h2.h-section{font-family:var(--display);font-weight:400;font-size:2.55em;line-height:1.08;letter-spacing:-.01em;margin:0 0 3.5mm;color:var(--ink)}
h2.h-section em,h2.h-display em{font-style:italic;color:var(--primary)}
h2.h-display{font-family:var(--display);font-weight:400;font-size:3.6em;line-height:1.0;letter-spacing:-.015em;margin:0 0 3mm;color:var(--ink)}
h3{font-family:var(--text);font-weight:600;font-size:.74em;letter-spacing:.18em;text-transform:uppercase;color:var(--primary);margin:4.5mm 0 1.6mm;padding-bottom:1.2mm;border-bottom:.5pt solid var(--rule);display:flex;align-items:center;gap:2mm}
h3:first-child{margin-top:0}
h4{font-family:var(--text);font-weight:600;font-size:.7em;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);margin:3mm 0 1mm}
p{margin:0 0 2.2mm}
p.lead{font-family:var(--display);font-size:1.22em;line-height:1.38;color:var(--ink)}
p.deck{font-family:var(--display);font-style:italic;font-size:1.35em;color:var(--secondary);margin:0 0 4mm}
.small{font-size:.9em}
.muted{color:var(--muted)}
.cap{text-transform:capitalize}
.cols-2{display:grid;grid-template-columns:1fr 1fr;gap:9mm}
.cols-2.tight{gap:7mm}
.cols-2.wide{grid-template-columns:1.05fr .95fr}
ul.plain{list-style:none;margin:0;padding:0}
ul.plain li{position:relative;padding-left:4mm;margin-bottom:1.4mm}
ul.plain li::before{content:"";position:absolute;left:0;top:.55em;width:1.6mm;height:1.6mm;background:var(--accent);border-radius:50%}
ul.timeline{list-style:none;margin:0;padding:0}
ul.timeline li{display:grid;grid-template-columns:17mm 1fr;gap:2mm;margin-bottom:1.6mm;padding-bottom:1.6mm;border-bottom:.3pt solid var(--rule)}
ul.timeline .when{font-family:var(--display);font-weight:600;color:var(--primary);font-size:1.02em}
ol.findings{margin:0;padding:0;list-style:none;counter-reset:f;columns:2;column-gap:9mm}
ol.findings li{counter-increment:f;position:relative;padding-left:6mm;margin-bottom:1.8mm;break-inside:avoid}
ol.findings li::before{content:counter(f,decimal-leading-zero);position:absolute;left:0;top:.05em;font-family:var(--display);color:var(--accent);font-size:.95em}
.tag{display:inline-block;font-family:var(--text);font-size:.58em;letter-spacing:.12em;text-transform:uppercase;padding:.15em .5em;border-radius:1pt;vertical-align:.25em;margin-left:.3em;border:.4pt solid var(--rule);color:var(--muted);white-space:nowrap}
.tag-verified{border-color:var(--primary);color:var(--primary)}
.tag-reported{border-color:var(--secondary);color:var(--secondary)}
.tag-interpretation{border-color:var(--accent);color:var(--accent)}
.tag-creative-idea{background:var(--accent);border-color:var(--accent);color:var(--paper)}
.tag-unknown{opacity:.7}
sup.ref{font-size:.6em;color:var(--accent);margin-left:.15em;font-weight:600}
.note{font-size:.84em;color:var(--muted);margin-top:2mm}
.disclaimer{margin-top:auto;padding-top:3mm;font-size:.72em;line-height:1.4;color:var(--muted);border-top:.5pt solid var(--rule)}
.stats{display:grid;grid-template-columns:repeat(5,1fr);gap:3mm;margin:2mm 0 5mm;padding:3mm 0;border-top:.6pt solid var(--ink);border-bottom:.6pt solid var(--ink)}
.stats div{display:flex;flex-direction:column}
.stats b{font-family:var(--display);font-weight:500;font-size:2em;line-height:1;color:var(--primary);text-transform:capitalize}
.stats span{font-size:.68em;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-top:1mm}
/* direction pages */
.direction .dir-letter{font-family:var(--display);font-size:9em;line-height:.8;color:var(--accent);opacity:.95;margin:4mm 0 -2mm;font-weight:300}
blockquote.pull{margin:5mm 0 6mm;padding:0 0 0 6mm;border-left:1.2pt solid var(--accent);font-family:var(--display);font-style:italic;font-size:1.65em;line-height:1.3;color:var(--primary)}
ul.evidence{list-style:none;margin:0;padding:0}
ul.evidence li{padding:1.6mm 0;border-bottom:.3pt solid var(--rule)}
ol.headlines{margin:0;padding:0;list-style:none;counter-reset:h}
ol.headlines li{counter-increment:h;font-family:var(--display);font-size:1.32em;line-height:1.2;padding:1.8mm 0 1.8mm 8mm;position:relative;border-bottom:.3pt solid var(--rule)}
ol.headlines li::before{content:counter(h,decimal-leading-zero);position:absolute;left:0;top:2.1mm;font-size:.62em;color:var(--accent);font-family:var(--text);letter-spacing:.1em}
ul.themes{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:1.6mm}
ul.themes li{border:.5pt solid var(--primary);color:var(--primary);padding:1mm 2.4mm;border-radius:10mm;font-size:.86em}
.box{background:color-mix(in srgb, var(--primary) 8%, var(--paper));padding:4mm;margin:4mm 0;border-left:1.2pt solid var(--primary)}
.box h3{border:0;padding:0;margin:0 0 1.5mm}
/* debate */
.debate{display:grid;grid-template-columns:1fr 1fr;gap:7mm;margin:3mm 0 2mm;padding:4mm 0;border-top:.6pt solid var(--ink);border-bottom:.6pt solid var(--ink)}
.dir-chip{display:inline-block;font-family:var(--display);font-size:1.6em;color:var(--paper);background:var(--primary);width:8mm;height:8mm;text-align:center;line-height:8mm;margin-bottom:1.5mm}
.debate-col h3.h-mini{display:block;font-family:var(--display);font-weight:500;font-size:1.25em;letter-spacing:0;text-transform:none;border:0;padding:0;margin:0 0 1mm;color:var(--ink)}
.recommend{margin-top:auto;background:var(--primary);color:var(--paper);padding:5mm 6mm;position:relative}
.recommend .tag{border-color:var(--paper);color:var(--paper);opacity:.8}
.rec-label{font-size:.7em;letter-spacing:.2em;text-transform:uppercase;opacity:.85;margin-bottom:1.5mm}
.rec-title{font-family:var(--display);font-size:1.8em;line-height:1.1;margin-bottom:2mm}
.recommend p{opacity:.95}
.rec-conf{font-size:.72em;letter-spacing:.12em;text-transform:uppercase;opacity:.75;margin-top:1mm}
/* untold */
ul.hypo{list-style:none;margin:0;padding:0}
ul.hypo li{padding:1.6mm 0;border-bottom:.3pt solid var(--rule)}
ul.hypo li b{display:block;font-family:var(--display);font-weight:500;font-size:1.12em;color:var(--primary)}
ul.hypo li span{display:block;font-size:.86em;color:var(--muted)}
ol.questions{margin:0;padding:0;list-style:none;counter-reset:q}
ol.questions li{counter-increment:q;font-family:var(--display);font-size:1.12em;line-height:1.28;padding:1.6mm 0 1.6mm 7mm;position:relative;border-bottom:.3pt solid var(--rule)}
ol.questions li::before{content:counter(q,decimal-leading-zero);position:absolute;left:0;top:2mm;font-size:.62em;color:var(--accent);font-family:var(--text);letter-spacing:.1em}
.sources{margin-top:auto;padding-top:3mm;border-top:.6pt solid var(--ink)}
.sources h4{margin:0 0 1.5mm}
.sources ol{list-style:none;margin:0;padding:0;columns:2;column-gap:7mm;font-size:.66em;line-height:1.35;color:var(--muted)}
.sources li{break-inside:avoid;margin-bottom:.6mm}
.sources .n{color:var(--accent);font-weight:600;margin-right:.8mm}
.sources .pub{font-style:italic}
.sources .url{display:block;color:var(--muted);opacity:.8}
/* invitation */
.invitation .h-display{margin-top:6mm}
.compare{display:grid;grid-template-columns:1fr 1fr;gap:6mm;margin:5mm 0}
.compare > div{padding:4.5mm;border:.5pt solid var(--rule)}
.compare > div.emph{background:var(--primary);color:var(--paper);border-color:var(--primary)}
.compare .emph h4{color:var(--paper);opacity:.8}
.compare .emph ul.plain li::before{background:var(--paper)}
.invite-cta{margin-top:auto;border-top:.6pt solid var(--ink);padding-top:4mm}
.cta-title{font-family:var(--display);font-size:1.9em;line-height:1.1;margin-bottom:2mm;color:var(--primary)}
.invite-foot{margin-top:5mm;font-size:.7em;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
/* additions */
.head-row{display:flex;justify-content:space-between;align-items:flex-start}
.brand-logo{height:8mm;max-width:38mm;object-fit:contain;margin-top:-1mm}
figure.scene{margin:auto 0 0;padding-top:4mm}
figure.scene img{width:100%;height:62mm;object-fit:cover;display:block;filter:saturate(.9)}
figure.scene figcaption{font-size:.66em;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin-top:1.5mm}
.explore{margin-top:auto;padding-top:4mm}
ul.plain.cols{columns:2;column-gap:8mm}
ul.plain.cols li{break-inside:avoid}
ol.steps{list-style:none;margin:2mm 0 0;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}
ol.steps li{border-top:.6pt solid var(--ink);padding-top:2.5mm}
ol.steps b{display:block;font-family:var(--display);font-size:1.6em;color:var(--accent);font-weight:400}
ol.steps span{display:block;font-weight:600;margin:1mm 0}
ol.steps em{display:block;font-style:normal;font-size:.86em;color:var(--muted)}
.cover-folio{font-size:.66em;letter-spacing:.14em;text-transform:uppercase;opacity:.6}
/* cover */
.cover{background:var(--ink);color:var(--paper);padding:14mm 15mm;display:flex;flex-direction:column;justify-content:space-between}
.cover .wordmark{color:var(--paper)}
.cover-photo{position:absolute;inset:0;z-index:0}
.cover-photo img{width:100%;height:100%;object-fit:cover;object-position:center 18%;display:block}
.cover-photo .shade{position:absolute;inset:0;background:linear-gradient(180deg, rgba(0,0,0,.25) 0%, rgba(0,0,0,.05) 35%, rgba(0,0,0,.78) 72%, rgba(0,0,0,.92) 100%)}
.cover-art{position:absolute;inset:0;overflow:hidden;z-index:0}
.cover-art .orb{position:absolute;right:-30mm;top:40mm;width:150mm;height:150mm;border-radius:50%;background:radial-gradient(circle at 35% 35%, var(--primary), transparent 70%);opacity:.75}
.cover-art .ring{position:absolute;left:-20mm;bottom:50mm;width:120mm;height:120mm;border-radius:50%;border:.6pt solid var(--accent);opacity:.6}
.cover-top,.cover-main,.cover-bottom{position:relative;z-index:1}
.cover-top{display:flex;justify-content:space-between;align-items:flex-start}
.cover-meta{text-align:right;font-size:.7em;letter-spacing:.14em;text-transform:uppercase;opacity:.75;line-height:1.5}
.cover-eyebrow{font-size:.74em;letter-spacing:.26em;text-transform:uppercase;color:var(--accent);margin-bottom:3mm}
.cover-name{font-family:var(--display);font-weight:300;font-size:5.4em;line-height:.98;letter-spacing:-.02em;margin:0 0 3mm}
.cover-company{font-size:.9em;letter-spacing:.14em;text-transform:uppercase;opacity:.85}
.cover-rule{width:22mm;height:.8pt;background:var(--accent);margin:7mm 0}
.cover-title{font-family:var(--display);font-style:italic;font-weight:400;font-size:2.6em;line-height:1.12;margin:0 0 3mm;max-width:150mm}
.cover-deck{font-size:1.02em;opacity:.85;max-width:120mm;line-height:1.5}
.cover-bottom{display:flex;justify-content:space-between;align-items:flex-end}
.cover-credit{font-size:.66em;letter-spacing:.12em;text-transform:uppercase;opacity:.6;max-width:120mm}
.cover-logo{background:var(--paper);padding:2.5mm 4mm;border-radius:1pt}
.cover-logo img{height:9mm;max-width:40mm;object-fit:contain;display:block}
.cover.has-photo .cover-main{margin-top:auto}
</style></head><body>
${cover}${discovered}${middle}${untold}${invitation}
</body></html>`;
}
