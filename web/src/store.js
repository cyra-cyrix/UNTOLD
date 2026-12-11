// On-device storage (IndexedDB). UNTOLD BRAIN keeps no database on the server: the active run and the finished
// editions (request text, summary and the PDF file itself) live only in this browser, so the team can leave the app
// while the research runs and come back to it, and re-download earlier editions.
//
// A run record: { id, mode: 'relay' | 'server', createdAt, updatedAt, status, text, title, view, state?, downloadUrl?,
//                 summary?, filename?, pages?, bytes?, pdf?: Blob }

const DB_NAME = 'untold-brain';
const DB_VERSION = 1;
const RUNS = 'runs';
const META = 'meta';
const ACTIVE_KEY = 'activeRunId';

const available = typeof indexedDB !== 'undefined';
let dbPromise = null;

function openDb() {
  if (!available) return Promise.reject(new Error('IndexedDB unavailable'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RUNS)) db.createObjectStore(RUNS, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); dbPromise = null; }; resolve(req.result); };
    req.onerror = () => { dbPromise = null; reject(req.error || new Error('Could not open the on-device store')); };
    req.onblocked = () => reject(new Error('The on-device store is blocked by another tab'));
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    try { out = fn(s); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  }));
}

/** Ask the browser not to evict this origin's storage under pressure (best effort; ignored where unsupported). */
export async function requestPersistence() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* optional */ }
}

export const storageAvailable = available;

export async function saveRun(run) {
  if (!available) return;
  const record = { ...run, updatedAt: Date.now() };
  await tx(RUNS, 'readwrite', (s) => s.put(record));
  return record;
}

export async function getRun(id) {
  if (!available || !id) return null;
  return (await tx(RUNS, 'readonly', (s) => s.get(id))) || null;
}

/** Every stored run, newest first. */
export async function listRuns() {
  if (!available) return [];
  const all = (await tx(RUNS, 'readonly', (s) => s.getAll())) || [];
  return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function deleteRun(id) {
  if (!available) return;
  await tx(RUNS, 'readwrite', (s) => s.delete(id));
  if ((await getActiveRunId()) === id) await setActiveRunId(null);
}

export async function setActiveRunId(id) {
  if (!available) return;
  await tx(META, 'readwrite', (s) => (id ? s.put(id, ACTIVE_KEY) : s.delete(ACTIVE_KEY)));
}

export async function getActiveRunId() {
  if (!available) return null;
  return (await tx(META, 'readonly', (s) => s.get(ACTIVE_KEY))) || null;
}

// ---- small helpers that also survive without IndexedDB ----
const DRAFT_KEY = 'untold-draft';
export const loadDraft = () => { try { return localStorage.getItem(DRAFT_KEY) || ''; } catch { return ''; } };
export const saveDraft = (text) => { try { text ? localStorage.setItem(DRAFT_KEY, text) : localStorage.removeItem(DRAFT_KEY); } catch { /* private mode */ } };

const ACCESS_KEY = 'untold-access';
export const loadAccessCode = () => { try { return localStorage.getItem(ACCESS_KEY) || sessionStorage.getItem(ACCESS_KEY) || ''; } catch { return ''; } };
export const saveAccessCode = (code) => { try { code ? localStorage.setItem(ACCESS_KEY, code) : localStorage.removeItem(ACCESS_KEY); } catch { /* private mode */ } };

export function base64ToBlob(base64, type = 'application/pdf') {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
