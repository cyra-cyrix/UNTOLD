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

/** Large photographs are downscaled in the browser before upload (max 1600 px). Logos and small files are untouched. */
async function shrinkImage(file, maxDim = 1600, quality = 0.85) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size < 1_200_000 || typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((r) => c.toBlob(r, type, quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name, { type, lastModified: file.lastModified });
  } catch { return file; }
}

/**
 * Relay mode: run ONE stage. The server streams NDJSON progress lines and ends with {type:'done', view, state}.
 * Resolves to that final message; throws if the connection drops first (the caller may simply call again).
 */
async function relayStep(state, headers, onEvent) {
  const res = await fetch('/api/relay/step', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ state }) });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `Request failed (${res.status})`); }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let done = null;
  for (;;) {
    const { value, done: eof } = await reader.read();
    if (eof) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'event') onEvent(msg.event);
      else if (msg.type === 'done') done = msg;
      else if (msg.type === 'error') throw new Error(msg.error);
    }
  }
  if (!done) throw new Error('The connection dropped before this step finished. Retry to continue from the same step.');
  return done;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });
}

function pdfObjectUrl(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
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
  const relayState = useRef(null); // relay mode: the opaque research state carried between steps
  const relayBusy = useRef(false);
  const pdfUrl = useRef(null);
  const relay = health?.mode === 'relay';

  useEffect(() => { api('/api/health').then(setHealth).catch(() => setHealth({ ok: false })); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  // Poll job status while it runs.
  useEffect(() => {
    if (relay || !job || !['queued', 'running'].includes(job.status)) return;
    pollRef.current = setInterval(async () => {
      try { const j = await api(`/api/jobs/${job.id}`); setJob(j); } catch (e) { setError(e.message); clearInterval(pollRef.current); }
    }, 2500);
    return () => clearInterval(pollRef.current);
  }, [job?.id, job?.status, relay]);

  useEffect(() => { if (job?.status === 'done') resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [job?.status]);

  const headers = accessCode ? { 'x-untold-access': accessCode } : {};

  async function submit(e) {
    e?.preventDefault();
    setError('');
    if (text.trim().length < 3) { setError('Enter at least the person’s name.'); return; }
    setSubmitting(true);
    try {
      if (accessCode) sessionStorage.setItem('untold-access', accessCode);
      const prepared = await Promise.all(files.map((f) => shrinkImage(f)));
      if (relay) {
        // JSON rather than multipart: serverless hosts may pre-read the body stream. Files ride along as base64.
        const payload = { text: text.trim(), files: await Promise.all(prepared.map(async (f) => ({ name: f.name, type: f.type, size: f.size, dataBase64: await fileToBase64(f) }))) };
        const { view, state } = await api('/api/relay/start', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
        relayState.current = state;
        setJob(view);
        runRelay(true);
      } else {
        const fd = new FormData();
        fd.append('text', text.trim());
        for (const f of prepared) fd.append('files', f);
        const j = await api('/api/jobs', { method: 'POST', body: fd, headers });
        setJob(j);
      }
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  /** Relay mode driver: one request per stage until the edition is done, more input is needed, or a stage fails. */
  async function runRelay(force = false) {
    if (relayBusy.current) return;
    relayBusy.current = true;
    let networkRetries = 0;
    try {
      for (;;) {
        const state = relayState.current;
        if (!state) return;
        if (!force && !['queued', 'running'].includes(state.status)) return;
        force = false;
        const nextKey = Object.keys(state.stages).find((k) => state.stages[k].state !== 'done');
        setJob((v) => v && ({ ...v, status: 'running', error: null, needsInput: null, stages: v.stages.map((s) => (s.key === nextKey ? { ...s, state: 'running', startedAt: Date.now(), note: '' } : s.state === 'failed' ? { ...s, state: 'running' } : s)) }));
        const events = [...(state.events || [])];
        let out;
        try {
          out = await relayStep(state, headers, (ev) => {
            events.push(ev);
            setJob((v) => v && ({ ...v, events: events.slice(-40), updatedAt: Date.now() }));
          });
          networkRetries = 0;
        } catch (err) {
          if (networkRetries++ < 2 && /connection dropped|Failed to fetch|NetworkError|load failed/i.test(err.message)) { await new Promise((r) => setTimeout(r, 3000 * networkRetries)); continue; }
          setJob((v) => v && ({ ...v, status: 'failed', error: { stage: nextKey, message: err.message }, stages: v.stages.map((s) => (s.key === nextKey ? { ...s, state: 'failed' } : s)) }));
          return;
        }
        relayState.current = out.state;
        if (out.view.status === 'done' && out.state.result?.pdfBase64) {
          if (pdfUrl.current) URL.revokeObjectURL(pdfUrl.current);
          pdfUrl.current = pdfObjectUrl(out.state.result.pdfBase64);
          out.state.result.pdfBase64 = null; // keep memory low; the Blob URL now holds the PDF
          setJob({ ...out.view, result: { ...out.view.result, downloadUrl: pdfUrl.current } });
          return;
        }
        setJob(out.view);
        if (out.view.status !== 'running') return; // needs_input | failed | done without a PDF
      }
    } finally { relayBusy.current = false; }
  }

  async function retry() {
    setError('');
    if (relay) { runRelay(true); return; }
    try { const j = await api(`/api/jobs/${job.id}/retry`, { method: 'POST', headers }); setJob(j); } catch (err) { setError(err.message); }
  }

  function reset() {
    setJob(null); setError('');
    relayState.current = null;
    if (pdfUrl.current) { URL.revokeObjectURL(pdfUrl.current); pdfUrl.current = null; }
  }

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
                <span className="drop-sub">PNG, JPG, SVG, PDF or text · up to 6 files · {health?.maxFileMb || 10} MB each · kept only while the research runs</span>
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

            {running && !relay && <p className="fine">Deep research typically takes 6–12 minutes. Progress reflects real steps; nothing here is simulated. You can keep this page open on your phone.</p>}
            {running && relay && <p className="fine">Deep research typically takes 6–12 minutes. Progress reflects real steps; nothing here is simulated. On this host your browser carries the research from step to step, so keep this tab open and your screen on until the edition is ready.</p>}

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
                <p className="fine">{relay ? 'The PDF exists only in this browser tab: download it before you leave. Nothing was stored on the server.' : 'This download link is private to this session and expires in about two hours.'}</p>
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
