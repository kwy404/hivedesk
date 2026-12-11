// Files from answers on the phone (PDF, DOCX, XLSX, PPTX, CSV, TXT, MD, HTML, JSON): made in the WebView by
// the same isomorphic generators as the desktop (src/files, copied into the app by assemble.mjs), then
// handed to the Android share sheet. Uses makeFile from src/files/index.js (contracts: "Files"); when a
// build does not have it yet, the document writers that are there (PDF, DOCX, XLSX) and plain text are
// used directly.

const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv', txt: 'text/plain', md: 'text/markdown', html: 'text/html', json: 'application/json', zip: 'application/zip'
};

export const mimeOf = (format) => MIME[format] || 'application/octet-stream';

const textOf = (content) => (typeof content === 'string' ? content : JSON.stringify(content, null, 2));

/**
 * A makeFile for the phone. `load(path)` imports a module (a dynamic import in the app, a fake in tests).
 * Resolves { name, mime, bytes: Uint8Array }.
 * @param {(path: string) => Promise<any>} load
 */
export function createMakeFile(load) {
  const get = (p) => load(p).catch(() => null);
  return async function makeFile({ format, name, content }) {
    const fmt = String(format || 'txt').toLowerCase();
    const file = name || `hivedesk.${fmt}`;
    const lib = await get('../src/files/index.js');
    let libErr = null;
    if (lib?.makeFile) {
      try {
        const r = await lib.makeFile({ format: fmt, name: file, content });
        if (r?.bytes instanceof Uint8Array) return { name: r.name || file, mime: r.mime || mimeOf(fmt), bytes: r.bytes };
      } catch (e) {
        libErr = e; // the writers below may still make it
      }
    }
    if (['txt', 'md', 'csv', 'html', 'json'].includes(fmt)) return { name: file, mime: mimeOf(fmt), bytes: new TextEncoder().encode(textOf(content)) };
    if (fmt === 'pdf' || fmt === 'docx') {
      const md = await get('../src/files/markdown.js');
      const writer = await get(fmt === 'pdf' ? '../src/files/pdf.js' : '../src/files/docx.js');
      const fn = writer?.[fmt === 'pdf' ? 'documentPdf' : 'documentDocx'];
      if (md?.toDocument && fn) return { name: file, mime: mimeOf(fmt), bytes: fn(md.toDocument(content)).bytes };
    }
    if (fmt === 'xlsx') {
      const x = await get('../src/files/xlsx.js');
      const spec = content && typeof content === 'object' ? content : linesSheet(textOf(content), file);
      if (x?.workbookXlsx) return { name: file, mime: mimeOf(fmt), bytes: x.workbookXlsx(spec).bytes };
    }
    if (fmt === 'pptx') {
      const z = await get('../src/files/zip.js');
      const p = await get('./pptx.js');
      const deck = content && typeof content === 'object' && Array.isArray(content.slides) ? content : { title: file.replace(/\.pptx$/i, ''), slides: [{ title: file.replace(/\.pptx$/i, ''), bullets: textOf(content).split('\n').map((s) => s.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim()).filter(Boolean).slice(0, 10) }] };
      if (z?.zip && p?.deckPptx) return { name: file, mime: mimeOf(fmt), bytes: p.deckPptx(deck, z.zip) };
    }
    if (libErr) throw libErr;
    throw Object.assign(new Error(`${fmt.toUpperCase()} files are not in this version of the app yet`), { code: 'no_files' });
  };
}

/** A one column sheet from plain text (an answer without a table asked for as XLSX). */
function linesSheet(text, name) {
  const rows = String(text || '').split('\n').map((s) => s.trim()).filter(Boolean).map((s) => [s]);
  return { sheets: [{ name: String(name || 'Sheet1').replace(/\.xlsx$/i, '').replace(/[[\]*?/\\:]/g, ' ').slice(0, 31) || 'Sheet1', columns: [''], rows }] };
}

/** The shape the chat UI keeps on a message ({ name, mime, bytes: number, blob }). */
export function forChat(file) {
  const blob = new Blob([file.bytes], { type: file.mime });
  return { name: file.name, mime: file.mime, bytes: file.bytes.length, blob };
}
