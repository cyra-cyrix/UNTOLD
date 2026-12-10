// Body reading that works both on a plain Node server and on hosts whose runtime helpers already consumed the
// request stream and exposed the parsed body as req.body (Vercel's Node.js helpers do this).
export async function readJsonBody(req, limit) {
  if (req.body !== undefined && req.body !== null && !Buffer.isBuffer(req.body)) {
    if (typeof req.body === 'string') return parse(req.body);
    if (typeof req.body === 'object') return req.body;
  }
  if (Buffer.isBuffer(req.body)) return parse(req.body.toString('utf8'));
  const chunks = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > limit) { const e = new Error('The request is too large for this host. Remove large uploads and try again.'); e.status = 413; throw e; }
    chunks.push(chunk);
  }
  return parse(Buffer.concat(chunks).toString('utf8'));
}

function parse(text) {
  try { return JSON.parse(text); } catch { const e = new Error('Malformed JSON body.'); e.status = 400; throw e; }
}

/** JSON upload descriptors ({ name, type, size, dataBase64 }) → the multer-like shape prepareUploads() expects. */
export function filesFromJson(files, { maxFiles, maxFileBytes }) {
  const out = [];
  for (const f of Array.isArray(files) ? files.slice(0, maxFiles) : []) {
    if (!f || typeof f.dataBase64 !== 'string') continue;
    const buffer = Buffer.from(f.dataBase64, 'base64');
    if (!buffer.length) continue;
    if (buffer.length > maxFileBytes) { const e = new Error(`Each file must be under ${Math.round(maxFileBytes / 1048576)} MB.`); e.status = 413; throw e; }
    out.push({ originalname: String(f.name || 'file').slice(0, 120), mimetype: String(f.type || 'application/octet-stream').slice(0, 80), size: buffer.length, buffer });
  }
  return out;
}
