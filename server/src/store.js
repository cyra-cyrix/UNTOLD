// Persistent run store. Supabase (PostgREST table `runs` + Storage bucket `untold-pdfs`) in production;
// an in-memory store with the same interface for local development and tests.
import { config } from './config.js';
import { netFetch } from './net.js';

const LIST_COLUMNS = 'id,created_at,updated_at,tier,status,current_stage,person_name,company,location,summary,pdf_path,step_started_at,error';
const BUCKET = process.env.SUPABASE_BUCKET || 'untold-pdfs';
// Prefixed so UNTOLD can share a Supabase project with other apps.
const TABLE = process.env.SUPABASE_TABLE || 'untold_runs';

function supabaseStore() {
  const base = config.supabaseUrl;
  // Legacy service_role keys are JWTs and go in both headers; new sb_secret_ keys are sent as apikey only.
  const sendAuthorization = !config.supabaseKeyHeaderOnly && config.supabaseKey.startsWith('eyJ');
  const headers = (extra = {}) => ({
    apikey: config.supabaseKey,
    ...(sendAuthorization ? { Authorization: `Bearer ${config.supabaseKey}` } : {}),
    ...extra,
  });
  async function rest(method, path, { body, prefer, raw, extraHeaders } = {}) {
    const res = await netFetch(`${base}${path}`, {
      method,
      headers: headers({ ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}), ...(prefer ? { Prefer: prefer } : {}), ...(extraHeaders || {}) }),
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase ${method} ${path.split('?')[0]} → ${res.status} ${text.slice(0, 200)}`);
    }
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  const one = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);
  return {
    kind: 'supabase',
    insert: async (run) => one(await rest('POST', '/rest/v1/${TABLE}', { body: run, prefer: 'return=representation' })),
    get: async (id) => one(await rest('GET', `/rest/v1/${TABLE}?id=eq.${enc(id)}&select=*`)),
    update: async (id, patch) => one(await rest('PATCH', `/rest/v1/${TABLE}?id=eq.${enc(id)}`, { body: patch, prefer: 'return=representation' })),
    claim: async (id, staleMs) => {
      const cutoff = new Date(Date.now() - staleMs).toISOString();
      const q = `/rest/v1/${TABLE}?id=eq.${enc(id)}&status=in.(queued,running)&or=(step_started_at.is.null,step_started_at.lt.${enc(cutoff)})`;
      return one(await rest('PATCH', q, { body: { step_started_at: new Date().toISOString() }, prefer: 'return=representation' }));
    },
    list: async ({ limit = 200 } = {}) => (await rest('GET', `/rest/v1/${TABLE}?select=${LIST_COLUMNS}&order=created_at.desc&limit=${limit}`)) || [],
    active: async () => (await rest('GET', `/rest/v1/${TABLE}?select=${LIST_COLUMNS}&status=in.(queued,running)&order=created_at.asc`)) || [],
    remove: async (id) => { await rest('DELETE', `/rest/v1/${TABLE}?id=eq.${enc(id)}`); },
    putPdf: async (path, buffer) => { await rest('POST', `/storage/v1/object/${BUCKET}/${objPath(path)}`, { body: buffer, raw: true, extraHeaders: { 'content-type': 'application/pdf', 'x-upsert': 'true' } }); },
    getPdf: async (path) => {
      const res = await netFetch(`${base}/storage/v1/object/${BUCKET}/${objPath(path)}`, { headers: headers() });
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    },
    deletePdf: async (path) => { await rest('DELETE', `/storage/v1/object/${BUCKET}`, { body: { prefixes: [path] } }).catch(() => {}); },
  };
}
const enc = encodeURIComponent;
const objPath = (p) => p.split('/').map(encodeURIComponent).join('/');

function memoryStore() {
  const rows = new Map();
  const pdfs = new Map();
  const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
  const listRow = (r) => { const { state, input_text, ...rest } = r; return clone(rest); };
  return {
    kind: 'memory',
    insert: async (run) => { const row = { ...clone(run), created_at: run.created_at || new Date().toISOString(), updated_at: new Date().toISOString() }; rows.set(run.id, row); return clone(row); },
    get: async (id) => clone(rows.get(id) || null),
    update: async (id, patch) => { const r = rows.get(id); if (!r) return null; Object.assign(r, clone(patch)); return clone(r); },
    claim: async (id, staleMs) => {
      const r = rows.get(id);
      if (!r || !['queued', 'running'].includes(r.status)) return null;
      if (r.step_started_at && Date.now() - Date.parse(r.step_started_at) < staleMs) return null;
      r.step_started_at = new Date().toISOString();
      return clone(r);
    },
    list: async ({ limit = 200 } = {}) => [...rows.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit).map(listRow),
    active: async () => [...rows.values()].filter((r) => ['queued', 'running'].includes(r.status)).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(listRow),
    remove: async (id) => { rows.delete(id); },
    putPdf: async (path, buffer) => { pdfs.set(path, buffer); },
    getPdf: async (path) => pdfs.get(path) || null,
    deletePdf: async (path) => { pdfs.delete(path); },
  };
}

export const store = config.supabaseUrl && config.supabaseKey ? supabaseStore() : memoryStore();
if (store.kind === 'memory') console.warn('[store] SUPABASE_URL / SUPABASE_SERVICE_KEY not set: using the in-memory store (history is lost on restart).');
