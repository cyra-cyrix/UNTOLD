// Turns uploaded files into temporary, in-memory inputs. Images become data URLs (for the design stage);
// text/PDF documents become extracted text (for the research stages). Nothing is written to disk.
// pdf-parse's package entry runs a debug block when imported from ESM; import the library file directly.
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif']);
const TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv', 'application/json']);

export async function prepareUploads(files = []) {
  const out = [];
  for (const f of files) {
    const base = { name: f.originalname.slice(0, 120), mime: f.mimetype, size: f.size };
    if (IMAGE_TYPES.has(f.mimetype)) {
      out.push({ ...base, kind: 'image', dataUrl: `data:${f.mimetype};base64,${f.buffer.toString('base64')}` });
    } else if (f.mimetype === 'application/pdf') {
      let text = '';
      try { text = (await pdfParse(f.buffer)).text || ''; } catch { text = ''; }
      out.push({ ...base, kind: 'pdf', text: text.slice(0, 20000) || '(No extractable text in this PDF.)' });
    } else if (TEXT_TYPES.has(f.mimetype) || /\.(txt|md|csv|json)$/i.test(f.originalname)) {
      out.push({ ...base, kind: 'text', text: f.buffer.toString('utf8').slice(0, 20000) });
    } else {
      out.push({ ...base, kind: 'text', text: `(Unsupported file type ${f.mimetype}; contents not read.)` });
    }
  }
  return out;
}
