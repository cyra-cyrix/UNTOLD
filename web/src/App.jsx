import React, { useEffect, useRef, useState } from 'react';

const TIERS = [
  { key: 'snapshot', name: 'Snapshot', time: 'about 1 minute', blurb: 'Who this is in plain words, plus an honest read of their potential for a 5,000+ follower public profile. No PDF.' },
  { key: 'brief', name: 'Brief', time: '5–8 minutes', blurb: 'Lighter research, two narrative directions and the edition PDF.' },
  { key: 'full', name: 'Full edition', time: '12–16 minutes', blurb: 'Deep research across all public sources, the editorial debate and the premium PDF.' },
];
const TIER_NAME = Object.fromEntries(TIERS.map((t) => [t.key, t.name]));

const PLACEHOLDER = `Paste everything you have. For example:

Jose Dominic
CGH Earth, Kochi
https://www.cghearth.com
https://www.linkedin.com/in/…
Instagram: @…
Notes: founder of a responsible-tourism hotel group; spoke at …`;

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; throw e; }
  return data;
}
const postJson = (path, body) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function fmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}
function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
const navigate = (hash) => { location.hash = hash; };
function useRoute() {
  const parse = () => {
    const h = location.hash.replace(/^#/, '') || '/';
    const m = h.match(/^\/run\/([a-f0-9]{32})$/);
    if (m) return { name: 'run', id: m[1] };
    if (h === '/new') return { name: 'new' };
    return { name: 'home' };
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => { const f = () => setRoute(parse()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return route;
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
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------- shell
export default function App() {
  const [health, setHealth] = useState(null);
  const route = useRoute();
  const refresh = () => api('/api/health').then(setHealth).catch(() => setHealth({ ok: false }));
  useEffect(() => { refresh(); }, []);

  const signOut = async () => { await postJson('/api/auth/logout', {}).catch(() => {}); navigate('/'); refresh(); };

  return (
    <div className="shell">
      <header className="masthead">
        <a className="wordmark" href="#/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>UNTOLD <em>PEOPLE</em></a>
        <div className="masthead-right">
          {health?.authenticated ? (
            <nav className="nav">
              <a href="#/" className={route.name === 'home' ? 'on' : ''}>History</a>
              <a href="#/new" className={route.name === 'new' ? 'on' : ''}>New research</a>
              <button type="button" onClick={signOut}>Sign out</button>
            </nav>
          ) : <span>UNTOLD BRAIN <span className="ver">v0.2</span></span>}
        </div>
      </header>

      <main>
        {!health && <p className="fine">Loading…</p>}
        {health && health.ok === false && <div className="error">The server is not reachable.</div>}
        {health?.ok && !health.passkeyConfigured && <div className="error">The server has no team passkey configured (UNTOLD_PASSKEY). Nothing can run until it is set.</div>}
        {health?.ok && health.passkeyConfigured && !health.authenticated && <Login onDone={refresh} />}
        {health?.ok && health.authenticated && route.name === 'home' && <Dashboard />}
        {health?.ok && health.authenticated && route.name === 'new' && <NewResearch health={health} />}
        {health?.ok && health.authenticated && route.name === 'run' && <RunDetail id={route.id} key={route.id} />}
        {health?.ok && health.authenticated && !health.aiConfigured && <div className="error">The server has no AI credentials configured (OPENAI_API_KEY). Research cannot run.</div>}
      </main>

      <footer className="foot">
        <span>UNTOLD PEOPLE · Kochi, Kerala, India</span>
        <span>Internal tool. Public information only. Preliminary research, not a verified biography.</span>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------- login
function Login({ onDone }) {
  const [passkey, setPasskey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await postJson('/api/auth/login', { passkey }); onDone(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <>
      <section className="hero">
        <p className="eyebrow">Human storytelling research · Kochi</p>
        <h1>Every founder has a story the world hasn’t read yet.</h1>
        <p className="lede">UNTOLD BRAIN researches the public record, debates competing storytelling directions and composes editorial editions. Team access only.</p>
      </section>
      <form className="card form" onSubmit={submit}>
        <label className="label" htmlFor="passkey">Team passkey</label>
        <input id="passkey" className="input" type="password" value={passkey} onChange={(e) => setPasskey(e.target.value)} autoComplete="current-password" autoFocus />
        {error && <div className="error">{error}</div>}
        <button className="cta" type="submit" disabled={busy || !passkey}>{busy ? 'Checking…' : 'Enter'}</button>
        <p className="fine">You stay signed in on this device for 30 days.</p>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- dashboard
const POTENTIAL_LABEL = { strong: 'Strong potential', promising: 'Promising', limited: 'Limited', unclear: 'Unclear' };
function PotentialBadge({ rating }) {
  if (!rating) return null;
  return <span className={`badge potential-${rating}`}>{POTENTIAL_LABEL[rating] || rating}</span>;
}

function StatusBadge({ run }) {
  const map = { queued: 'Queued', running: run.currentStageLabel || 'Running', needs_input: 'Needs details', failed: 'Paused', done: 'Ready' };
  return <span className={`badge ${run.status}`}>{map[run.status] || run.status}</span>;
}

function Dashboard() {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stop = false;
    const load = () => api('/api/runs').then((d) => { if (!stop) { setRuns(d.runs); setError(''); } }).catch((e) => !stop && setError(e.message));
    load();
    const t = setInterval(load, 8000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  return (
    <section className="dash">
      <div className="dash-head">
        <div>
          <p className="eyebrow">Research history</p>
          <h1 className="dash-title">Everyone we have explored</h1>
        </div>
        <button className="cta slim" onClick={() => navigate('/new')}>New research</button>
      </div>
      {error && <div className="error">{error}</div>}
      {runs && runs.length === 0 && <div className="card empty"><p>No research yet. Start with a name and whatever you know about the person.</p><button className="cta slim" onClick={() => navigate('/new')}>New research</button></div>}
      {runs && runs.length > 0 && (
        <ul className="list">
          {runs.map((r) => (
            <li key={r.id} className={`list-row ${r.status}`} onClick={() => navigate(`/run/${r.id}`)}>
              <div className="list-main">
                <div className="list-name">{r.person || r.summary?.person || 'Identifying…'}</div>
                <div className="list-sub">{[r.summary?.role, r.company].filter(Boolean).join(' · ') || '—'}</div>
                {r.summary?.directions?.length > 0 && <div className="list-dirs">{r.summary.directions.join('  ·  ')}</div>}
                {r.summary?.snapshot && <div className="list-dirs"><PotentialBadge rating={r.summary.snapshot.profile_potential?.rating} /> {r.summary.snapshot.verdict}</div>}
              </div>
              <div className="list-side">
                <StatusBadge run={r} />
                <span className="tier">{TIER_NAME[r.tier]}</span>
                <span className="when">{fmtDate(r.createdAt)}</span>
                {r.hasPdf && <a className="pdf" href={`/api/runs/${r.id}/pdf`} onClick={(e) => e.stopPropagation()}>PDF</a>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- new research
function NewResearch({ health }) {
  const [text, setText] = useState(() => sessionStorage.getItem('untold-prefill') || '');
  const [files, setFiles] = useState([]);
  const [tier, setTier] = useState('snapshot');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { sessionStorage.removeItem('untold-prefill'); }, []);

  function onFiles(list) { setFiles([...files, ...Array.from(list)].slice(0, 6)); }

  async function submit(e) {
    e.preventDefault();
    if (text.trim().length < 3) { setError('Enter at least the person’s name.'); return; }
    setBusy(true); setError('');
    try {
      const prepared = await Promise.all(files.map((f) => shrinkImage(f)));
      const payload = { text: text.trim(), tier, files: await Promise.all(prepared.map(async (f) => ({ name: f.name, type: f.type, size: f.size, dataBase64: await fileToBase64(f) }))) };
      const run = await postJson('/api/runs', payload);
      navigate(`/run/${run.id}`);
    } catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <>
      <section className="hero compact">
        <p className="eyebrow">New research</p>
        <h1>Who are we exploring?</h1>
      </section>
      <form className="card form" onSubmit={submit}>
        <textarea id="who" value={text} onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER} rows={8} maxLength={8000} />
        <div className="hint">Name required. Add company, website, Instagram / Facebook / LinkedIn links, location and any notes. Default geography: Kochi &amp; Kerala.</div>

        <div className="tiers" role="radiogroup" aria-label="Depth">
          {TIERS.map((t) => (
            <label key={t.key} className={`tier-card ${tier === t.key ? 'on' : ''}`}>
              <input type="radio" name="tier" value={t.key} checked={tier === t.key} onChange={() => setTier(t.key)} />
              <span className="tier-name">{t.name}</span>
              <span className="tier-time">{t.time}</span>
              <span className="tier-blurb">{t.blurb}</span>
            </label>
          ))}
        </div>

        <div className="drop" onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('over'); }} onDragLeave={(e) => e.currentTarget.classList.remove('over')} onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); onFiles(e.dataTransfer.files); }}>
          <input id="files" type="file" multiple accept="image/*,.pdf,.txt,.md" onChange={(e) => onFiles(e.target.files)} />
          <label htmlFor="files">
            <span className="drop-title">Optional: logo, photographs or documents</span>
            <span className="drop-sub">PNG, JPG, SVG, PDF or text · up to 6 files · {health?.maxFileMb || 10} MB each · kept with this run only</span>
          </label>
          {files.length > 0 && (
            <ul className="files">{files.map((f, i) => <li key={i}><span>{f.name}</span><button type="button" aria-label="Remove" onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button></li>)}</ul>
          )}
        </div>

        {error && <div className="error">{error}</div>}
        <button className="cta" type="submit" disabled={busy || text.trim().length < 3}>{busy ? 'Starting…' : 'Generate UNTOLD'}</button>
        <p className="fine">Research runs on the server. You can close this page and come back; progress and results stay in the history.</p>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- run detail
function RunDetail({ id }) {
  const [run, setRun] = useState(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState('');
  const active = run && ['queued', 'running'].includes(run.status);

  useEffect(() => {
    let stop = false;
    const load = () => api(`/api/runs/${id}`).then((d) => { if (!stop) { setRun(d); setError(''); } }).catch((e) => !stop && setError(e.message));
    load();
    const t = setInterval(load, active || !run ? 3000 : 15000);
    return () => { stop = true; clearInterval(t); };
  }, [id, active]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  async function act(name, fn) {
    setBusy(name); setError('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  const retry = () => act('retry', async () => setRun(await postJson(`/api/runs/${id}/retry`, {})));
  const deeper = (tier) => act(tier, async () => { const r = await postJson(`/api/runs/${id}/deeper`, { tier }); navigate(`/run/${r.id}`); });
  const remove = () => { if (confirm('Delete this research and its PDF?')) act('delete', async () => { await api(`/api/runs/${id}`, { method: 'DELETE' }); navigate('/'); }); };
  const addDetails = () => { sessionStorage.setItem('untold-prefill', run.inputText || ''); navigate('/new'); };

  if (!run) return <section className="card progress">{error ? <div className="error">{error}</div> : <p className="fine">Loading…</p>}</section>;
  const s = run.summary || {};
  const title = run.person || s.person || firstLine(run.inputText);
  const canDeepen = s.identityStatus === 'confident' && !active;
  const stateLabel = active ? 'Researching' : run.status === 'done' ? (run.tier === 'snapshot' ? 'Snapshot ready' : 'Edition ready') : run.status === 'needs_input' ? 'More information needed' : 'Paused';

  return (
    <section className="card progress">
      <div className="progress-head">
        <div>
          <p className="eyebrow">{stateLabel} · {TIER_NAME[run.tier]}</p>
          <h2 className="prog-title">{title}</h2>
          {(s.role || s.company) && <p className="result-sub">{[s.role, s.company, s.location].filter(Boolean).join(' · ')}</p>}
        </div>
        <div className="elapsed">{fmtTime((active ? now : run.updatedAt) - run.createdAt)}</div>
      </div>

      <ol className="stages">
        {run.stages.map((st, i) => (
          <li key={st.key} className={`stage ${st.state}`}>
            <span className="stage-n">{String(i + 1).padStart(2, '0')}</span>
            <div className="stage-body">
              <div className="stage-label">{st.label}</div>
              {st.note && <div className="stage-note">{st.note}</div>}
              {st.state === 'running' && <div className="stage-note live">{liveMessage(run, st.key)}</div>}
            </div>
            <span className="stage-state" aria-label={st.state}>{st.state === 'done' ? '✓' : st.state === 'running' ? <span className="spinner" /> : st.state === 'failed' ? '!' : ''}</span>
          </li>
        ))}
      </ol>

      {active && <p className="fine">Runs on the server: you can close this page, lock your phone, and come back. {run.tier === 'snapshot' ? 'A snapshot takes about a minute.' : run.tier === 'brief' ? 'A brief takes 5–8 minutes.' : 'A full edition takes 12–16 minutes.'} Nothing here is simulated.</p>}
      {error && <div className="error">{error}</div>}

      {run.status === 'failed' && (
        <div className="panel fail">
          <h3>Research paused{run.error?.stage ? ` at “${run.stages.find((x) => x.key === run.error.stage)?.label || run.error.stage}”` : ''}</h3>
          <p>{run.error?.message}</p>
          <div className="row"><button className="cta" onClick={retry} disabled={busy === 'retry'}>Retry from this step</button><button className="ghost" onClick={addDetails}>Edit the request</button></div>
        </div>
      )}

      {run.status === 'needs_input' && run.needsInput && (
        <div className="panel need">
          <h3>We stopped before researching the wrong person.</h3>
          <p>{run.needsInput.reason} {run.needsInput.explanation}</p>
          {run.needsInput.candidates?.length > 0 && (<><h4>Possible matches</h4><ul>{run.needsInput.candidates.map((c, i) => <li key={i}><b>{c.name}</b> — {c.description}</li>)}</ul></>)}
          <h4>What would help</h4>
          <ul>{run.needsInput.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
          <div className="row"><button className="cta" onClick={addDetails}>Add details and run again</button></div>
        </div>
      )}

      {run.status === 'done' && run.tier === 'snapshot' && (
        <div className="panel result">
          <p className="eyebrow">Snapshot · {Math.round((s.confidence || 0) * 100)}% identity confidence</p>
          {s.snapshot ? (
            <>
              <p className="snap-summary">{s.snapshot.summary}</p>
              {s.snapshot.role_in_society && <p className="fine">{s.snapshot.role_in_society}</p>}
              <div className="potential">
                <div className="potential-head"><PotentialBadge rating={s.snapshot.profile_potential?.rating} /><span>Public-profile potential (5,000+ followers)</span></div>
                <p>{s.snapshot.profile_potential?.reasoning}</p>
                {s.snapshot.profile_potential?.first_five_thousand && <p><b>The first 5,000:</b> {s.snapshot.profile_potential.first_five_thousand}</p>}
                {s.snapshot.profile_potential?.reach_drivers?.length > 0 && (<><h4>What works for them</h4><ul>{s.snapshot.profile_potential.reach_drivers.map((x, i) => <li key={i}>{x}</li>)}</ul></>)}
                {s.snapshot.profile_potential?.obstacles?.length > 0 && (<><h4>Obstacles</h4><ul>{s.snapshot.profile_potential.obstacles.map((x, i) => <li key={i}>{x}</li>)}</ul></>)}
              </div>
              {s.snapshot.content_angles?.length > 0 && (<><h4>Content angles (creative ideas)</h4><ul>{s.snapshot.content_angles.map((x, i) => <li key={i}>{x}</li>)}</ul></>)}
              {s.snapshot.public_presence?.length > 0 && (<><h4>Public presence</h4><ul className="links">{s.snapshot.public_presence.map((p, i) => <li key={i}>{p.status === 'found' && p.url ? <a href={p.url} target="_blank" rel="noreferrer noopener">{p.platform}</a> : <span>{p.platform}</span>} <span className="fine">{p.status === 'found' ? '' : p.status === 'not_found' ? 'not found · ' : 'unclear · '}{p.note}</span></li>)}</ul></>)}
              <p className="verdict"><b>Verdict:</b> {s.snapshot.verdict}</p>
              {s.snapshot.caveats?.length > 0 && (<><h4>Caveats</h4><ul>{s.snapshot.caveats.map((x, i) => <li key={i}>{x}</li>)}</ul></>)}
            </>
          ) : <p className="fine">The summary step did not return; the sourced facts below still stand.</p>}
          {s.headlineFacts?.length > 0 && (<><h4>Sourced facts</h4><ol className="facts">{s.headlineFacts.map((f, i) => <li key={i}>{f.statement} {f.source_url && <a href={f.source_url} target="_blank" rel="noreferrer noopener">source</a>}</li>)}</ol></>)}
          {s.publicProfiles?.length > 0 && (<><h4>Public profiles</h4><ul className="links">{s.publicProfiles.map((p, i) => <li key={i}><a href={p.url} target="_blank" rel="noreferrer noopener">{p.platform}</a> <span className="fine">{p.note}</span></li>)}</ul></>)}
          {s.keySources?.length > 0 && (<><h4>Key sources</h4><ul className="links">{s.keySources.map((p, i) => <li key={i}><a href={p.url} target="_blank" rel="noreferrer noopener">{p.title || p.url}</a></li>)}</ul></>)}
          <p className="fine">Preliminary research from public information, not a verified biography. Potential ratings are interpretation.</p>
        </div>
      )}

      {run.status === 'done' && run.tier !== 'snapshot' && run.result && (
        <div className="panel result">
          <p className="eyebrow">Your UNTOLD edition</p>
          <h3 className="result-title">{s.coverTitle || run.result.summary?.coverTitle}</h3>
          <dl className="meta">
            <div><dt>Pages</dt><dd>{run.result.pages}</dd></div>
            <div><dt>Public sources</dt><dd>{s.sources ?? '—'}</dd></div>
            <div><dt>Directions</dt><dd>{s.sufficientEvidence ? 'A vs B' : 'Flagged'}</dd></div>
            <div><dt>Recommended</dt><dd>{s.recommendation || '—'}</dd></div>
          </dl>
          {s.sufficientEvidence && <ul className="dirs">{s.directions.map((d, i) => <li key={i}><span className="letter">{i === 0 ? 'A' : 'B'}</span>{d}</li>)}</ul>}
          {s.sufficientEvidence === false && <p className="warn">The editorial council found the public record too thin for two confident directions. The PDF flags this for human review.</p>}
          <p className="fine">{s.portrait ? 'Cover uses a photograph with documented provenance.' : 'No verified photograph of the person was found in the public record, so the cover is typographic.'} {s.logo ? 'The company logo was extracted from its website.' : ''}</p>
          {run.hasPdf && <div className="row"><a className="cta" href={`/api/runs/${id}/pdf`}>Download PDF</a></div>}
        </div>
      )}

      {!active && (
        <div className="panel actions">
          <h4>Next</h4>
          <div className="row">
            {canDeepen && run.tier === 'snapshot' && <button className="cta" onClick={() => deeper('brief')} disabled={Boolean(busy)}>Go deeper: Brief (5–8 min)</button>}
            {canDeepen && run.tier !== 'full' && <button className={run.tier === 'snapshot' ? 'ghost' : 'cta'} onClick={() => deeper('full')} disabled={Boolean(busy)}>Full edition (12–16 min)</button>}
            <button className="ghost" onClick={() => navigate('/new')}>New research</button>
            <button className="ghost danger" onClick={remove} disabled={busy === 'delete'}>Delete</button>
          </div>
        </div>
      )}

      {run.events?.length > 0 && (
        <details className="log" open={active}>
          <summary>Research log</summary>
          <ul>
            {run.events.filter((e) => e.message || e.type === 'llm').slice(-16).map((e, i) => (
              <li key={i} className={e.type}>
                <time>{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
                <span>{e.message || `${e.name.replace(/_/g, ' ')}: ${e.searches ? `${e.searches} web searches, ` : ''}${e.citations || 0} citations · ${Math.round(e.ms / 1000)}s`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function firstLine(text) {
  const first = (text || '').split(/\n|,/)[0]?.trim();
  return first && first.length < 60 ? first : 'Research in progress';
}

function liveMessage(run, key) {
  const last = [...(run.events || [])].reverse().find((e) => e.message);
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
