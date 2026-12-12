// The person's own material as plain text for the podcast and the course: PDF, Word, text, Markdown, HTML and
// subtitles through the app's extractors (src/extract), and saved class notes (src/notes) by id.
import fs from 'node:fs';
import path from 'node:path';
import { extractPdf } from '../extract/pdf.js';
import { extractDocx } from '../extract/docx.js';
import { decodeText, htmlToText, looksBinary, subtitlesToText } from '../extract/text.js';
import { WowError, str } from './common.js';

/** The text of one file. Throws WowError('bad_request') for a file without readable text. */
export async function fileText(name, bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const ext = path.extname(String(name || '')).toLowerCase();
  let text = '';
  if (ext === '.pdf' || buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    const r = await extractPdf(buf, { maxChars: 400000 });
    if (r.error) throw new WowError('bad_request', r.error.message);
    text = r.text;
  } else if (ext === '.docx') {
    text = extractDocx(buf).text;
  } else if (looksBinary(buf)) {
    throw new WowError('bad_request', 'this kind of file has no text to read');
  } else {
    const raw = decodeText(buf);
    text = ext === '.html' || ext === '.htm' ? htmlToText(raw) : ext === '.srt' || ext === '.vtt' ? subtitlesToText(raw) : raw;
  }
  text = String(text || '').trim();
  if (text.length < 20) throw new WowError('bad_request', 'no readable text was found in this file');
  return text.slice(0, 400000);
}

/** A saved class or meeting note as a source: its summary, terms and the transcript. */
export function noteText(home, id) {
  if (!/^nt_[a-z0-9]{6,32}$/.test(String(id || ''))) return null;
  let n;
  try { n = JSON.parse(fs.readFileSync(path.join(home, 'notes', id, 'note.json'), 'utf8')); } catch { return null; }
  const parts = [];
  if (n.notes?.summary) parts.push(n.notes.summary);
  for (const t of n.notes?.terms || []) parts.push(`${t.term}: ${t.meaning}`);
  for (const l of n.transcript || []) parts.push(l.text);
  const text = parts.join('\n').trim();
  return text ? { name: str(n.title, 200) || 'notes', text } : null;
}
