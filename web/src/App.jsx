import React, { useEffect, useRef, useState } from 'react';
import {
  storageAvailable, requestPersistence, saveRun, listRuns, deleteRun, setActiveRunId, getActiveRunId,
  loadDraft, saveDraft, loadAccessCode, saveAccessCode, base64ToBlob,
} from './store.js';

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

const TRANSIENT = /connection dropped|Failed to fetch|NetworkError|load failed|network connection was lost|aborted|timed out|50[234]/i;

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; throw e; }
  return data;
}

function fmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function fmtDate(ts) {
  try { return new Date(ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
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
 * {type:'resume'} lines carry the ids / results of AI tasks so an interrupted step can be resumed (onResume).
 * Resolves to the final message; throws if the connection drops first (the caller may simply call again).
 */
async function relayStep(state, headers, onEvent, onResume) {
  // The server writes a heartbeat every 10 s; a connection that goes silent (phone locked, network switched) is cut
  // after 60 s so the caller can retry and resume rather than wait on a dead socket.
  const ctl = new AbortController();
  let watchdog = setTimeout(() => ctl.abort(), 90_000);
  const kick = () => { clearTimeout(watchdog); watchdog = setTimeout(() => ctl.abort(), 60_000); };
  let res;
  try {
    res = await fetch('/api/relay/step', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ state }), signal: ctl.signal });
    if (!res.ok) { const d = await res.json().catch(() => ({})); const e = new Error(d.error || `Request failed (${res.status})`); e.status = res.status; throw e; }
  } catch (e) { clearTimeout(watchdog); throw e.name === 'AbortError' ? new Error('The connection went silent; the step was aborted. Retry to continue from the same step.') : e; }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let done = null;
  try {
  for (;;) {
    let chunk;
    try { chunk = await reader.read(); } catch (e) { throw e.name === 'AbortError' ? new Error('The connection went silent; the step was aborted. Retry to continue from the same step.') : e; }
    const { value, done: eof } = chunk;
    if (eof) break;
    kick();
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'event') onEvent(msg.event);
      else if (msg.type === 'resume') onResume(msg);
      else if (msg.type === 'done') done = msg;
      else if (msg.type === 'error') throw new Error(msg.error);
    }
  }
  } finally { clearTimeout(watchdog); }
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

const canShareFiles = (() => {
  try { return typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; }
})();

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename || 'UNTOLD.pdf'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function shareBlob(blob, filename, title) {
  try { await navigator.share({ files: [new File([blob], filename || 'UNTOLD.pdf', { type: 'application/pdf' })], title: title || 'UNTOLD edition' }); } catch { /* cancelled */ }
}

const STATUS_LABEL = { queued: 'In progress', running: 'In progress', needs_input: 'Needs details', failed: 'Paused', done: 'Edition ready', expired: 'Expired on server' };
const UNFINISHED = new Set(['queued', 'running', 'failed', 'needs_input']);

export default function App() {
  const [health, setHealth] = useState(null);
  const [text, setText] = useState(() => loadDraft());
  const [files, setFiles] = useState([]);
  const [accessCode, setAccessCode] = useState(() => loadAccessCode());
  const [job, setJob] = useState(null);
  const [mode, setMode] = useState(null); // execution mode of the run on screen ('relay' | 'server'); health decides for new runs
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [history, setHistory] = useState([]);
  const [restoring, setRestoring] = useState(storageAvailable);
  const resultRef = useRef(null);
  const formRef = useRef(null);
  const jobRef = useRef(null);
  const runRef = useRef(null); // { id, mode, record } — the run on screen and its stored record
  const relayState = useRef(null); // relay mode: the opaque research state carried between steps
  const relayBusy = useRef(false);
  const saveTimer = useRef(null);
  const wakeLock = useRef(null);
  const relay = (mode || health?.mode) === 'relay';

  useEffect(() => { jobRef.current = job; }, [job]);
  useEffect(() => { api('/api/health').then(setHealth).catch(() => setHealth({ ok: false })); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { const t = setTimeout(() => saveDraft(job ? '' : text), 400); return () => clearTimeout(t); }, [text, job]);

  // On launch: load the editions stored on this device and pick up the run that was in progress when the app was left.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await requestPersistence();
        const [runs, activeId] = await Promise.all([listRuns(), getActiveRunId()]);
        if (cancelled) return;
        setHistory(runs);
        const active = activeId ? runs.find((r) => r.id === activeId) : null;
        if (active && UNFINISHED.has(active.status)) resumeRun(active);
        else if (activeId) setActiveRunId(null);
      } catch (e) { console.warn('[store]', e); }
      finally { if (!cancelled) setRestoring(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  // Coming back to the app (screen unlocked, tab re-opened, network back): continue a relay run that was interrupted.
  useEffect(() => {
    const h = async () => {
      if (document.visibilityState !== 'visible') return;
      const j = jobRef.current; const r = runRef.current;
      if (r?.mode === 'relay' && j && (['queued', 'running'].includes(j.status) || (j.status === 'failed' && j.error?.transient))) { await holdScreen(); runRelay(true); }
    };
    document.addEventListener('visibilitychange', h);
    window.addEventListener('online', h);
    return () => { document.removeEventListener('visibilitychange', h); window.removeEventListener('online', h); };
  }, []);

  // Server mode: poll job status while it runs; the server keeps working even when this page is closed.
  useEffect(() => {
    if (relay || !job || !['queued', 'running'].includes(job.status)) return;
    let stopped = false;
    const tick = async () => {
      try { const j = await api(`/api/jobs/${job.id}`); if (!stopped) onServerView(j); }
      catch (e) { if (e.status === 404) expireRun(); else setError(TRANSIENT.test(e.message) ? 'Connection lost; still trying to reach the server…' : e.message); }
    };
    tick();
    const t = setInterval(tick, 2500);
    return () => { stopped = true; clearInterval(t); };
  }, [job?.id, job?.status, relay]);

  useEffect(() => { if (job?.status === 'done') resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [job?.status]);

  // Whatever is on screen is what the device remembers (object URLs are never stored; the PDF itself is).
  useEffect(() => {
    const r = runRef.current;
    if (!job || !r || r.id !== job.id || r.finished) return;
    const view = { ...job, result: job.result ? { ...job.result, downloadUrl: String(job.result.downloadUrl || '').startsWith('blob:') ? null : job.result.downloadUrl || null } : null };
    commitRun({ view, status: job.status }, { immediate: !['queued', 'running'].includes(job.status) });
  }, [job]);

  const headers = accessCode ? { 'x-untold-access': accessCode } : {};

  // ---- on-device persistence of the run on screen ----
  function commitRun(patch, { immediate = false } = {}) {
    const r = runRef.current;
    if (!r) return;
    r.record = { ...r.record, ...patch };
    clearTimeout(saveTimer.current);
    const flush = () => saveRun(r.record).then(() => refreshHistory()).catch((e) => console.warn('[store]', e));
    if (immediate) flush(); else saveTimer.current = setTimeout(flush, 1500);
  }
  async function refreshHistory() { try { setHistory(await listRuns()); } catch { /* ignore */ } }

  async function beginRun(view, runMode, extra) {
    const record = { id: view.id, mode: runMode, createdAt: view.createdAt || Date.now(), status: view.status, text: text.trim(), title: summarise(text), view, ...extra };
    runRef.current = { id: view.id, mode: runMode, record };
    setMode(runMode);
    setJob(view);
    saveDraft('');
    await saveRun(record).catch((e) => console.warn('[store]', e));
    await setActiveRunId(view.id).catch(() => {});
    refreshHistory();
  }

  /** The edition is rendered: keep the PDF on this device and show the download. */
  async function finishRun(view, blob) {
    const r = runRef.current;
    if (!r || r.finished) return;
    r.finished = true;
    if (r.pdfUrl) URL.revokeObjectURL(r.pdfUrl);
    r.pdfUrl = URL.createObjectURL(blob);
    const summary = view.result?.summary || {};
    const done = { ...view, result: { ...view.result, downloadUrl: r.pdfUrl, saved: true } };
    setJob(done);
    clearTimeout(saveTimer.current);
    r.record = { ...r.record, view: { ...view, result: { ...view.result, downloadUrl: null } }, state: null, status: 'done', title: summary.person || r.record.title, summary, filename: view.result?.filename, pages: view.result?.pages, bytes: view.result?.bytes, pdf: blob, downloadUrl: null };
    await saveRun(r.record).catch((e) => console.warn('[store]', e));
    await setActiveRunId(null).catch(() => {});
    releaseScreen();
    refreshHistory();
  }

  function onServerView(j) {
    const r = runRef.current;
    if (!r || r.id !== j.id) return;
    setJob((v) => (r.finished ? v : j));
    if (j.status === 'done' && j.result?.downloadUrl && !r.finished && !r.fetching) {
      r.fetching = true;
      fetch(j.result.downloadUrl).then((res) => { if (!res.ok) throw new Error(`Download failed (${res.status})`); return res.blob(); })
        .then((blob) => finishRun(j, blob))
        .catch((e) => { r.fetching = false; setError(`The edition is ready but could not be saved to this device yet: ${e.message}`); })
        .finally(() => { if (!r.finished) r.fetching = false; });
    }
  }

  function expireRun() {
    const r = runRef.current;
    if (!r) return;
    setJob((v) => v && ({ ...v, status: 'expired' }));
    setActiveRunId(null).catch(() => {});
  }

  async function holdScreen() {
    try { if ('wakeLock' in navigator && !wakeLock.current && document.visibilityState === 'visible') { wakeLock.current = await navigator.wakeLock.request('screen'); wakeLock.current.addEventListener('release', () => { wakeLock.current = null; }); } } catch { /* not granted */ }
  }
  function releaseScreen() { try { wakeLock.current?.release(); } catch { /* ignore */ } wakeLock.current = null; }

  async function submit(e) {
    e?.preventDefault();
    setError('');
    if (text.trim().length < 3) { setError('Enter at least the person’s name.'); return; }
    setSubmitting(true);
    try {
      saveAccessCode(accessCode);
      const prepared = await Promise.all(files.map((f) => shrinkImage(f)));
      const runMode = health?.mode === 'relay' ? 'relay' : 'server';
      if (runMode === 'relay') {
        // JSON rather than multipart: serverless hosts may pre-read the body stream. Files ride along as base64.
        const payload = { text: text.trim(), files: await Promise.all(prepared.map(async (f) => ({ name: f.name, type: f.type, size: f.size, dataBase64: await fileToBase64(f) }))) };
        const { view, state } = await api('/api/relay/start', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
        relayState.current = state;
        await beginRun({ ...view, status: 'running' }, 'relay', { state });
        await holdScreen();
        runRelay(true);
      } else {
        const fd = new FormData();
        fd.append('text', text.trim());
        for (const f of prepared) fd.append('files', f);
        const j = await api('/api/jobs', { method: 'POST', body: fd, headers });
        await beginRun(j, 'server', { downloadUrl: null });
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
        const r = runRef.current;
        if (!state || !r || r.mode !== 'relay') return;
        if (!force && !['queued', 'running'].includes(state.status)) return;
        force = false;
        const nextKey = Object.keys(state.stages).find((k) => state.stages[k].state !== 'done');
        if (!nextKey) return;
        state.status = 'running';
        setJob((v) => v && ({ ...v, status: 'running', error: null, needsInput: null, stages: v.stages.map((s) => (s.key === nextKey ? { ...s, state: 'running', startedAt: s.startedAt || Date.now(), note: state.stages[nextKey].llm ? s.note : '' } : s.state === 'failed' ? { ...s, state: 'running' } : s)) }));
        commitRun({ state }, { immediate: true });
        const events = [...(state.events || [])];
        let out;
        try {
          out = await relayStep(state, headers, (ev) => {
            events.push(ev);
            setJob((v) => v && ({ ...v, events: events.slice(-40), updatedAt: Date.now() }));
          }, (msg) => {
            // The AI task's id (and later its result) is saved with the state: if this step is interrupted, the next
            // attempt resumes the same task on the AI service instead of starting the stage again.
            const ev = msg.event || {};
            const st = state.stages[msg.stage || nextKey];
            if (!st || typeof ev.key !== 'string') return;
            st.llm = st.llm && typeof st.llm === 'object' ? st.llm : { pending: {}, completed: {}, startedAt: {} };
            st.llm.pending ||= {}; st.llm.completed ||= {}; st.llm.startedAt ||= {};
            if (ev.type === 'llm_pending' && ev.id) { st.llm.pending[ev.key] = ev.id; st.llm.startedAt[ev.key] = ev.startedAt || Date.now(); }
            if (ev.type === 'llm_done' && ev.result) { delete st.llm.pending[ev.key]; st.llm.completed[ev.key] = ev.result; }
            commitRun({ state }, { immediate: true });
          });
          networkRetries = 0;
        } catch (err) {
          const transient = TRANSIENT.test(err.message) || (err.status >= 500 && err.status < 600);
          if (transient && networkRetries++ < 4 && document.visibilityState === 'visible') { await new Promise((res) => setTimeout(res, 3000 * networkRetries)); continue; }
          setJob((v) => v && ({ ...v, status: 'failed', error: { stage: nextKey, message: transient ? `${err.message} The research is saved on this device and continues automatically when the connection is back.` : err.message, transient }, stages: v.stages.map((s) => (s.key === nextKey ? { ...s, state: 'failed' } : s)) }));
          commitRun({ state }, { immediate: true });
          return;
        }
        relayState.current = out.state;
        if (out.view.status === 'done' && out.state.result?.pdfBase64) {
          const blob = base64ToBlob(out.state.result.pdfBase64);
          out.state.result.pdfBase64 = null; // keep memory low; the Blob now holds the PDF
          await finishRun(out.view, blob);
          return;
        }
        setJob(out.view);
        commitRun({ state: out.state }, { immediate: true });
        if (out.view.status !== 'running') { releaseScreen(); return; } // needs_input | failed | done without a PDF
      }
    } finally { relayBusy.current = false; }
  }

  async function retry() {
    setError('');
    if (relay) { await holdScreen(); runRelay(true); return; }
    try { const j = await api(`/api/jobs/${job.id}/retry`, { method: 'POST', headers }); onServerView(j); }
    catch (err) { if (err.status === 404) expireRun(); else setError(err.message); }
  }

  /** Bring a stored run back on screen: continue it if unfinished, otherwise show its result. */
  function resumeRun(record) {
    setError('');
    runRef.current = { id: record.id, mode: record.mode, record };
    setMode(record.mode);
    setText(record.text || '');
    if (record.status === 'done' && record.pdf) {
      runRef.current.finished = true;
      runRef.current.pdfUrl = URL.createObjectURL(record.pdf);
      setJob({ ...record.view, status: 'done', result: { ...record.view?.result, filename: record.filename, pages: record.pages, bytes: record.bytes, summary: record.summary, downloadUrl: runRef.current.pdfUrl, saved: true } });
      return;
    }
    const view = record.view || null;
    if (record.mode === 'relay') {
      relayState.current = record.state || null;
      if (!record.state) { setJob(view && { ...view, status: 'failed', error: { stage: view.currentStage, message: 'The saved research state is incomplete; please start this request again.' } }); return; }
      setJob(view);
      setActiveRunId(record.id).catch(() => {});
      if (['queued', 'running', 'failed'].includes(record.status)) { holdScreen(); runRelay(true); }
    } else {
      setJob(view);
      setActiveRunId(record.id).catch(() => {});
      // The polling effect takes over for a running job; a finished-but-unsaved one is fetched on the first poll result.
      if (record.status === 'done') api(`/api/jobs/${record.id}`).then(onServerView).catch((e) => { if (e.status === 404) expireRun(); else setError(e.message); });
    }
  }

  function reset() {
    clearTimeout(saveTimer.current);
    const r = runRef.current;
    if (r?.record && !r.finished) saveRun(r.record).catch(() => {});
    setActiveRunId(null).catch(() => {});
    releaseScreen();
    setJob(null); setError(''); setMode(null);
    relayState.current = null;
    if (r?.pdfUrl) URL.revokeObjectURL(r.pdfUrl);
    runRef.current = null;
    refreshHistory();
  }

  function reuse(record) {
    setText(record.text || '');
    setTimeout(() => { formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); document.getElementById('who')?.focus(); }, 0);
  }

  async function remove(record) {
    if (UNFINISHED.has(record.status) && !window.confirm('Delete this unfinished research from this device?')) return;
    await deleteRun(record.id).catch(() => {});
    refreshHistory();
  }

  function onFiles(list) {
    const next = [...files, ...Array.from(list)].slice(0, 6);
    setFiles(next);
  }

  const running = job && ['queued', 'running'].includes(job.status);
  const eyebrow = !job ? '' : running ? 'Researching' : job.status === 'done' ? 'Edition ready' : job.status === 'needs_input' ? 'More information needed' : job.status === 'expired' ? 'No longer on the server' : 'Paused';

  return (
    <div className="shell">
      <header className="masthead">
        <div className="wordmark">UNTOLD <em>PEOPLE</em></div>
        <div className="masthead-right">UNTOLD BRAIN <span className="ver">v0.1</span></div>
      </header>

      <main>
        {!job && !restoring && (
          <section className="hero">
            <p className="eyebrow">Human storytelling research · Kochi</p>
            <h1>Every founder has a story the world hasn’t read yet.</h1>
            <p className="lede">
              Enter a person’s name and whatever you know about them. UNTOLD BRAIN researches the public record, debates two
              competing storytelling directions and composes one editorial PDF.
            </p>
          </section>
        )}

        {restoring && <p className="fine restoring">Opening your saved research…</p>}

        {!job && !restoring && (
          <form className="card form" onSubmit={submit} ref={formRef}>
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
              team, not a verified biography. Your requests and finished editions are kept on this device only, so you can leave
              while the research runs and come back to it. Nothing is stored on the server.
            </p>
          </form>
        )}

        {!job && !restoring && history.length > 0 && (
          <section className="card history" aria-label="Previous editions">
            <div className="history-head">
              <p className="eyebrow">Previous editions</p>
              <span className="fine">Stored on this device only</span>
            </div>
            <ul className="hist-list">
              {history.map((r) => (
                <li key={r.id} className={`hist ${r.status}`}>
                  <div className="hist-main">
                    <div className="hist-title">{r.title || summarise(r.text || '')}</div>
                    <div className="hist-sub">
                      {r.summary?.company ? `${r.summary.company} · ` : ''}{fmtDate(r.createdAt)}{r.pages ? ` · ${r.pages} pages` : ''}
                      <span className={`chip ${r.status}`}>{STATUS_LABEL[r.status] || r.status}</span>
                    </div>
                  </div>
                  <div className="hist-actions">
                    {r.pdf && <button type="button" className="mini" onClick={() => downloadBlob(r.pdf, r.filename)}>PDF</button>}
                    {r.pdf && canShareFiles && <button type="button" className="mini" onClick={() => shareBlob(r.pdf, r.filename, r.title)}>Share</button>}
                    {UNFINISHED.has(r.status) && (r.mode !== 'relay' || r.state) && <button type="button" className="mini strong" onClick={() => resumeRun(r)}>{r.status === 'needs_input' ? 'Open' : 'Resume'}</button>}
                    <button type="button" className="mini" onClick={() => reuse(r)}>Reuse</button>
                    <button type="button" className="mini x" aria-label="Delete from this device" onClick={() => remove(r)}>×</button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {job && (
          <section className="card progress">
            <div className="progress-head">
              <div>
                <p className="eyebrow">{eyebrow}</p>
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

            {running && !relay && <p className="fine">Deep research typically takes 6–12 minutes. Progress reflects real steps; nothing here is simulated. The research continues on the server even if you close this app; come back within two hours and the edition is saved to this device.</p>}
            {running && relay && <p className="fine">Deep research typically takes 6–12 minutes. Progress reflects real steps; nothing here is simulated. On this host your browser carries the research from step to step. If you lock your phone or leave, the current AI task keeps running and the research picks up exactly where it stopped when you come back; your progress is saved on this device.</p>}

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

            {job.status === 'expired' && (
              <div className="panel fail">
                <h3>This research is no longer on the server</h3>
                <p>The server keeps a run for about two hours. This one was not finished and saved to this device in time, so it has to be run again. Your request text is kept.</p>
                <div className="row">
                  <button className="cta" onClick={() => { reset(); }}>Run it again</button>
                </div>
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
                  <button className="cta" onClick={() => { const old = runRef.current?.record; reset(); if (old?.id) deleteRun(old.id).catch(() => {}); setTimeout(() => submit(), 0); }} disabled={submitting}>Generate UNTOLD again</button>
                  <button className="ghost" onClick={reset}>Back</button>
                </div>
              </div>
            )}

            {job.status === 'done' && job.result && (
              <div className="panel result" ref={resultRef}>
                <p className="eyebrow">Your UNTOLD edition</p>
                <h3 className="result-title">{job.result.summary?.coverTitle}</h3>
                <p className="result-sub">
                  {job.result.summary?.person}{job.result.summary?.company ? ` · ${job.result.summary.company}` : ''}
                </p>
                <dl className="meta">
                  <div><dt>Pages</dt><dd>{job.result.pages}</dd></div>
                  <div><dt>Public sources</dt><dd>{job.result.summary?.sources}</dd></div>
                  <div><dt>Directions</dt><dd>{job.result.summary?.sufficientEvidence ? 'A vs B' : 'Flagged for review'}</dd></div>
                  <div><dt>Recommended</dt><dd>{job.result.summary?.recommendation}</dd></div>
                </dl>
                {job.result.summary?.sufficientEvidence && (
                  <ul className="dirs">
                    {(job.result.summary.directions || []).map((d, i) => <li key={i}><span className="letter">{i === 0 ? 'A' : 'B'}</span>{d}</li>)}
                  </ul>
                )}
                {job.result.summary && !job.result.summary.sufficientEvidence && <p className="warn">The editorial council found the public record too thin for two confident directions. The PDF flags this for human review.</p>}
                <p className="fine">{job.result.summary?.portrait ? 'Cover uses a photograph with documented provenance.' : 'No verified photograph of the person was found in the public record, so the cover is typographic.'} {job.result.summary?.logo ? 'The company logo was extracted from its website.' : ''}</p>
                <div className="row">
                  {job.result.downloadUrl && <a className="cta" href={job.result.downloadUrl} download={job.result.filename}>Download PDF</a>}
                  {job.result.saved && canShareFiles && runRef.current?.record?.pdf && <button className="ghost" onClick={() => shareBlob(runRef.current.record.pdf, job.result.filename, job.result.summary?.coverTitle)}>Share / save to Files</button>}
                  <button className="ghost" onClick={reset}>Start another</button>
                </div>
                {error && <div className="error">{error}</div>}
                <p className="fine">{job.result.saved ? 'The PDF is saved on this device under “Previous editions”, so you can download it again later. Nothing was stored on the server.' : relay ? 'The PDF exists only in this browser tab: download it before you leave. Nothing was stored on the server.' : 'Saving the PDF to this device… the server link itself expires in about two hours.'}</p>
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
  const first = (text || '').split(/\n|,/)[0]?.trim();
  return first && first.length < 60 ? first : 'Research in progress';
}

function liveMessage(job, key) {
  const last = [...(job.events || [])].reverse().find((e) => e.message);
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
