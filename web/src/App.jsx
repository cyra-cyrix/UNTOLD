import React, { useEffect, useRef, useState } from 'react';

const STAGE_LABELS = [
  'Understanding identity',
  'Researching public information',
  'Analysing business and industry',
  'Discovering storytelling opportunities',
  'Debating narrative directions',
  'Developing visual identity',
  'Generating the final PDF',
];

const PLACEHOLDER = `Paste everything you have. For example:

Jose Dominic
CGH Earth, Kochi
https://www.cghearth.com
https://www.linkedin.com/in/…
Instagram: @…
Notes: founder of a responsible-tourism hotel group; spoke at …`;

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function fmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [accessCode, setAccessCode] = useState(() => sessionStorage.getItem('untold-access') || '');
  const [job, setJob] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const pollRef = useRef(null);
  const resultRef = useRef(null);

  useEffect(() => { api('/api/health').then(setHealth).catch(() => setHealth({ ok: false })); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  // Poll job status while it runs.
  useEffect(() => {
    if (!job || !['queued', 'running'].includes(job.status)) return;
    pollRef.current = setInterval(async () => {
      try { const j = await api(`/api/jobs/${job.id}`); setJob(j); } catch (e) { setError(e.message); clearInterval(pollRef.current); }
    }, 2500);
    return () => clearInterval(pollRef.current);
  }, [job?.id, job?.status]);

  useEffect(() => { if (job?.status === 'done') resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [job?.status]);

  const headers = accessCode ? { 'x-untold-access': accessCode } : {};

  async function submit(e) {
    e?.preventDefault();
    setError('');
    if (text.trim().length < 3) { setError('Enter at least the person’s name.'); return; }
    setSubmitting(true);
    try {
      if (accessCode) sessionStorage.setItem('untold-access', accessCode);
      const fd = new FormData();
      fd.append('text', text.trim());
      for (const f of files) fd.append('files', f);
      const j = await api('/api/jobs', { method: 'POST', body: fd, headers });
      setJob(j);
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  async function retry() {
    setError('');
    try { const j = await api(`/api/jobs/${job.id}/retry`, { method: 'POST', headers }); setJob(j); } catch (err) { setError(err.message); }
  }

  function reset() { setJob(null); setError(''); }

  function onFiles(list) {
    const next = [...files, ...Array.from(list)].slice(0, 6);
    setFiles(next);
  }

  const running = job && ['queued', 'running'].includes(job.status);
  const stageIndex = job ? job.stages.findIndex((s) => s.state === 'running') : -1;

  return (
    <div className="shell">
      <header className="masthead">
        <div className="wordmark">UNTOLD <em>PEOPLE</em></div>
        <div className="masthead-right">UNTOLD BRAIN <span className="ver">v0.1</span></div>
      </header>

      <main>
        {!job && (
          <section className="hero">
            <p className="eyebrow">Human storytelling research · Kochi</p>
            <h1>Every founder has a story the world hasn’t read yet.</h1>
            <p className="lede">
              Enter a person’s name and whatever you know about them. UNTOLD BRAIN researches the public record, debates two
              competing storytelling directions and composes one editorial PDF.
            </p>
          </section>
        )}

        {!job && (
          <form className="card form" onSubmit={submit}>
            <label className="label" htmlFor="who">Who are we exploring?</label>
            <textarea id="who" value={text} onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER} rows={9} maxLength={8000} />
            <div className="hint">Name required. Add company, website, Instagram / Facebook / LinkedIn links, location and any notes. Default geography: Kochi &amp; Kerala.</div>

            <div
              className="drop"
              onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('over'); }}
              onDragLeave={(e) => e.currentTarget.classList.remove('over')}
              onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); onFiles(e.dataTransfer.files); }}
            >
              <input id="files" type="file" multiple accept="image/*,.pdf,.txt,.md" onChange={(e) => onFiles(e.target.files)} />
              <label htmlFor="files">
                <span className="drop-title">Optional: logo, photographs or documents</span>
                <span className="drop-sub">PNG, JPG, SVG, PDF or text · up to 6 files · 10 MB each · kept only while the research runs</span>
              </label>
              {files.length > 0 && (
                <ul className="files">
                  {files.map((f, i) => (
                    <li key={i}>
                      <span>{f.name}</span>
                      <button type="button" aria-label="Remove" onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {health?.accessCodeRequired && (
              <div className="access">
                <label htmlFor="code">Team access code</label>
                <input id="code" type="password" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} autoComplete="off" />
              </div>
            )}

            {error && <div className="error">{error}</div>}
            {health && health.ok && !health.aiConfigured && <div className="error">The server has no AI credentials configured (OPENAI_API_KEY). Research cannot run.</div>}

            <button className="cta" type="submit" disabled={submitting || text.trim().length < 3}>
              {submitting ? 'Starting…' : 'Generate UNTOLD'}
            </button>
            <p className="fine">
              UNTOLD BRAIN researches publicly accessible information only. Results are preliminary research for the UNTOLD PEOPLE
              team, not a verified biography. Nothing you submit is stored beyond the research session.
            </p>
          </form>
        )}

        {job && (
          <section className="card progress">
            <div className="progress-head">
              <div>
                <p className="eyebrow">{running ? 'Researching' : job.status === 'done' ? 'Edition ready' : job.status === 'needs_input' ? 'More information needed' : 'Paused'}</p>
                <h2 className="prog-title">{job.result?.summary?.person || summarise(text)}</h2>
              </div>
              <div className="elapsed">{fmtTime((running ? now : job.updatedAt) - job.createdAt)}</div>
            </div>

            <ol className="stages">
              {job.stages.map((s, i) => (
                <li key={s.key} className={`stage ${s.state}`}>
                  <span className="stage-n">{String(i + 1).padStart(2, '0')}</span>
                  <div className="stage-body">
                    <div className="stage-label">{STAGE_LABELS[i] || s.label}</div>
                    {s.note && <div className="stage-note">{s.note}</div>}
                    {s.state === 'running' && <div className="stage-note live">{liveMessage(job, s.key)}</div>}
                  </div>
                  <span className="stage-state" aria-label={s.state}>
                    {s.state === 'done' ? '✓' : s.state === 'running' ? <span className="spinner" /> : s.state === 'failed' ? '!' : ''}
                  </span>
                </li>
              ))}
            </ol>

            {running && <p className="fine">Deep research typically takes 6–12 minutes. Progress reflects real steps; nothing here is simulated. You can keep this page open on your phone.</p>}

            {job.status === 'failed' && (
              <div className="panel fail">
                <h3>Research paused at “{STAGE_LABELS[job.stages.findIndex((s) => s.key === job.error?.stage)] || job.error?.stage}”</h3>
                <p>{job.error?.message}</p>
                <div className="row">
                  <button className="cta" onClick={retry}>Retry from this step</button>
                  <button className="ghost" onClick={reset}>Edit the request</button>
                </div>
                {error && <div className="error">{error}</div>}
              </div>
            )}

            {job.status === 'needs_input' && job.needsInput && (
              <div className="panel need">
                <h3>We stopped before researching the wrong person.</h3>
                <p>{job.needsInput.reason} {job.needsInput.explanation}</p>
                {job.needsInput.candidates?.length > 0 && (
                  <>
                    <h4>Possible matches</h4>
                    <ul>{job.needsInput.candidates.map((c, i) => <li key={i}><b>{c.name}</b> — {c.description}</li>)}</ul>
                  </>
                )}
                <h4>What would help</h4>
                <ul>{job.needsInput.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                <label className="label" htmlFor="more">Add the missing details</label>
                <textarea id="more" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
                {error && <div className="error">{error}</div>}
                <div className="row">
                  <button className="cta" onClick={() => { setJob(null); setTimeout(() => submit(), 0); }} disabled={submitting}>Generate UNTOLD again</button>
                  <button className="ghost" onClick={reset}>Back</button>
                </div>
              </div>
            )}

            {job.status === 'done' && job.result && (
              <div className="panel result" ref={resultRef}>
                <p className="eyebrow">Your UNTOLD edition</p>
                <h3 className="result-title">{job.result.summary.coverTitle}</h3>
                <p className="result-sub">
                  {job.result.summary.person}{job.result.summary.company ? ` · ${job.result.summary.company}` : ''}
                </p>
                <dl className="meta">
                  <div><dt>Pages</dt><dd>{job.result.pages}</dd></div>
                  <div><dt>Public sources</dt><dd>{job.result.summary.sources}</dd></div>
                  <div><dt>Directions</dt><dd>{job.result.summary.sufficientEvidence ? 'A vs B' : 'Flagged for review'}</dd></div>
                  <div><dt>Recommended</dt><dd>{job.result.summary.recommendation}</dd></div>
                </dl>
                {job.result.summary.sufficientEvidence && (
                  <ul className="dirs">
                    {job.result.summary.directions.map((d, i) => <li key={i}><span className="letter">{i === 0 ? 'A' : 'B'}</span>{d}</li>)}
                  </ul>
                )}
                {!job.result.summary.sufficientEvidence && <p className="warn">The editorial council found the public record too thin for two confident directions. The PDF flags this for human review.</p>}
                <p className="fine">{job.result.summary.portrait ? 'Cover uses a photograph with documented provenance.' : 'No verified photograph of the person was found in the public record, so the cover is typographic.'} {job.result.summary.logo ? 'The company logo was extracted from its website.' : ''}</p>
                <div className="row">
                  <a className="cta" href={job.result.downloadUrl} download={job.result.filename}>Download PDF</a>
                  <button className="ghost" onClick={reset}>Start another</button>
                </div>
                <p className="fine">This download link is private to this session and expires in about two hours.</p>
              </div>
            )}

            {job.events?.length > 0 && (
              <details className="log" open={running}>
                <summary>Research log</summary>
                <ul>
                  {job.events.filter((e) => e.message || e.type === 'llm').slice(-14).map((e, i) => (
                    <li key={i} className={e.type}>
                      <time>{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
                      <span>{e.message || `${e.name.replace(/_/g, ' ')}: ${e.searches ? `${e.searches} web searches, ` : ''}${e.citations || 0} citations · ${Math.round(e.ms / 1000)}s`}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </main>

      <footer className="foot">
        <span>UNTOLD PEOPLE · Kochi, Kerala, India</span>
        <span>Internal tool. Public information only. Preliminary research, not a verified biography.</span>
      </footer>
    </div>
  );
}

function summarise(text) {
  const first = text.split(/\n|,/)[0]?.trim();
  return first && first.length < 60 ? first : 'Research in progress';
}

function liveMessage(job, key) {
  const last = [...job.events].reverse().find((e) => e.message);
  const defaults = {
    identity: 'Matching the request to one real person…',
    research: 'Searching public sources and reading what they say…',
    analysis: 'Placing the business in its industry and regional context…',
    detective: 'Separating facts from editorial hypotheses…',
    council: 'Two editors argue for different narratives, then a critical review…',
    creative: 'Inspecting brand identity and photograph provenance…',
    pdf: 'Composing and rendering the edition…',
  };
  return last && Date.now() - last.at < 90000 && !/Identified|findings|ready/.test(last.message) ? last.message : defaults[key];
}
