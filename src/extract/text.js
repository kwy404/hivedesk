// Plain text formats: byte decoding (UTF-8, UTF-16, Windows 1252), HTML to text, basic RTF, subtitles,
// and the final clean up shared by every format.
import { walk, decodeEntities, attr, CP1252_HIGH } from './xml.js';

/** Bytes to a string: a byte order mark wins, then UTF-8 when valid, else Windows 1252. */
export function decodeText(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString('utf8');
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2, 2 + ((b.length - 2) & ~1)).toString('utf16le');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) { const c = Buffer.from(b.subarray(2, 2 + ((b.length - 2) & ~1))); c.swap16(); return c.toString('utf16le'); }
  const utf16 = looksUtf16(b);
  if (utf16 === 'le') return b.subarray(0, b.length & ~1).toString('utf16le');
  if (utf16 === 'be') { const c = Buffer.from(b.subarray(0, b.length & ~1)); c.swap16(); return c.toString('utf16le'); }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return cp1252(b); }
}

function looksUtf16(b) {
  const n = Math.min(b.length, 4096) & ~1;
  if (n < 8) return null;
  let evenZero = 0;
  let oddZero = 0;
  for (let i = 0; i < n; i += 2) { if (b[i] === 0) evenZero++; if (b[i + 1] === 0) oddZero++; }
  const half = n / 2;
  if (oddZero > half * 0.4 && evenZero < half * 0.05) return 'le';
  if (evenZero > half * 0.4 && oddZero < half * 0.05) return 'be';
  return null;
}

/** Windows 1252 bytes to a string. */
export function cp1252(b, start = 0, end = b.length) {
  let s = '';
  for (let i = start; i < end; i++) {
    const c = b[i];
    s += c >= 0x80 && c <= 0x9f ? (CP1252_HIGH[c - 0x80] ? String.fromCharCode(CP1252_HIGH[c - 0x80]) : '') : String.fromCharCode(c);
  }
  return s;
}

/** True when the first bytes look like binary data (NUL bytes or many control characters, no UTF-16). */
export function looksBinary(bytes) {
  const n = Math.min(bytes.length, 8192);
  if (looksUtf16(bytes)) return false;
  let ctrl = 0;
  for (let i = 0; i < n; i++) {
    const c = bytes[i];
    if (c === 0) return true;
    if (c < 9 || (c > 13 && c < 32 && c !== 27)) ctrl++;
  }
  return n > 0 && ctrl / n > 0.1;
}

const LIGATURES = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };

/** Shared clean up: line ends, stray control characters, ligatures, trailing spaces, blank line runs. */
export function cleanText(s) {
  return String(s || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f﻿￾]/g, '')
    .replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c])
    .replace(/ /g, ' ')
    .normalize('NFC')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'caption', 'center', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'header', 'hr', 'html', 'legend', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'ul']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'object', 'iframe', 'canvas', 'select', 'button']);
const RAW = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'title', 'xmp']);

/**
 * HTML (or XHTML) to readable text: scripts, styles and head dropped, headings, paragraphs and list
 * items on their own lines, table cells separated by tabs, entities decoded.
 * @returns {{ text: string, title: string }}
 */
export function htmlToText(html) {
  let out = '';
  const tm = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(String(html || ''));
  const title = tm ? decodeEntities(tm[1]) : '';
  let skip = 0;
  let pre = 0;
  const lists = [];
  const nl = (n = 1) => { out += n > 1 ? '\n\n' : '\n'; };
  walk(String(html || ''), {
    rawText: RAW,
    open(name, attrs, self) {
      const t = name.toLowerCase();
      if (SKIP.has(t)) { if (!self) skip++; return; }
      if (skip) return;
      if (/^h[1-6]$/.test(t)) { nl(2); out += '#'.repeat(Number(t[1])) + ' '; return; }
      if (t === 'br') { out += '\n'; return; }
      if (t === 'pre') pre++;
      if (t === 'ul' || t === 'ol') lists.push({ ordered: t === 'ol', n: 0 });
      if (t === 'li') {
        const l = lists[lists.length - 1];
        nl();
        out += '  '.repeat(Math.max(0, lists.length - 1)) + (l && l.ordered ? `${++l.n}. ` : '- ');
        return;
      }
      if (t === 'td' || t === 'th') { out += '\t'; return; }
      if (t === 'img') { const alt = attr(attrs, 'alt'); if (alt) out += ` ${alt} `; return; }
      if (t === 'p' || t === 'blockquote' || t === 'table' || t === 'pre') nl(2);
      else if (BLOCK.has(t)) nl();
    },
    close(name) {
      const t = name.toLowerCase();
      if (SKIP.has(t)) { if (skip) skip--; return; }
      if (skip) return;
      if (t === 'pre' && pre) pre--;
      if (t === 'ul' || t === 'ol') lists.pop();
      if (/^h[1-6]$/.test(t) || t === 'p' || t === 'blockquote' || t === 'table' || t === 'pre') nl(2);
      else if (BLOCK.has(t) || t === 'li') nl();
    },
    text(raw) {
      if (skip) return;
      const s = decodeEntities(raw);
      out += pre ? s.replace(/\r\n?/g, '\n').replace(/\n/g, '\u0001') : s.replace(/\s+/g, ' ');
    }
  });
  const text = out.split('\n')
    .map((l) => l.replace(/\t+/g, '\t').replace(/ *\t */g, '\t').replace(/^\t/, '').replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/\u0001/g, '\n')
    .replace(/^(#+ |- |\d+\. )\s*$/gm, '');
  return { text: cleanText(text), title: title.replace(/\s+/g, ' ').trim() };
}

const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'headerf', 'footerl', 'footerr', 'footerf', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'mmathPr', 'pgdsctbl', 'revtbl', 'filetbl', 'fldinst', 'bkmkstart', 'bkmkend', 'datafield']);

/** Basic RTF to text: paragraphs, tabs, Unicode escapes (\uN with the \uc fallback), hex bytes as Windows 1252. */
export function rtfToText(rtf) {
  const s = String(rtf || '');
  let out = '';
  const stack = [];
  let skip = false;
  let uc = 1;
  let pendingSkip = 0;
  let starDest = false;
  const emit = (t) => { if (skip) return; if (pendingSkip > 0) { const cut = Math.min(pendingSkip, t.length); pendingSkip -= cut; t = t.slice(cut); } out += t; };
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (ch === '{') { stack.push({ skip, uc }); starDest = false; i++; continue; }
    if (ch === '}') { const st = stack.pop(); if (st) { skip = st.skip; uc = st.uc; } i++; continue; }
    if (ch === '\\') {
      const nx = s[i + 1];
      if (nx === undefined) break;
      if (nx === '\\' || nx === '{' || nx === '}') { emit(nx); i += 2; continue; }
      if (nx === '*') { starDest = true; i += 2; continue; }
      if (nx === '~') { emit(' '); i += 2; continue; }
      if (nx === '-' || nx === '_') { if (nx === '_') emit('-'); i += 2; continue; }
      if (nx === '\n' || nx === '\r') { emit('\n'); i += 2; continue; }
      if (nx === "'") {
        const code = parseInt(s.substr(i + 2, 2), 16);
        if (pendingSkip > 0) pendingSkip--; else if (!skip && Number.isFinite(code)) out += cp1252(Buffer.from([code]));
        i += 4;
        continue;
      }
      const m = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(s.slice(i + 1, i + 50));
      if (!m) { i += 2; continue; }
      i += 1 + m[0].length;
      const word = m[1];
      const arg = m[2] === undefined ? null : Number(m[2]);
      if (starDest || RTF_SKIP.has(word)) { if (stack.length) skip = true; starDest = false; continue; }
      if (skip) continue;
      if (word === 'par' || word === 'line' || word === 'sect' || word === 'page') out += '\n';
      else if (word === 'tab' || word === 'cell') out += '\t';
      else if (word === 'row') out += '\n';
      else if (word === 'emdash') out += '\u2014';
      else if (word === 'endash') out += '\u2013';
      else if (word === 'bullet') out += '•';
      else if (word === 'lquote') out += '‘';
      else if (word === 'rquote') out += '’';
      else if (word === 'ldblquote') out += '“';
      else if (word === 'rdblquote') out += '”';
      else if (word === 'uc' && arg !== null) uc = arg;
      else if (word === 'u' && arg !== null) { out += String.fromCharCode(arg < 0 ? arg + 65536 : arg); pendingSkip = uc; }
      continue;
    }
    if (ch === '\r' || ch === '\n') { i++; continue; }
    starDest = false;
    let j = i;
    while (j < s.length && s[j] !== '\\' && s[j] !== '{' && s[j] !== '}' && s[j] !== '\r' && s[j] !== '\n') j++;
    emit(s.slice(i, j));
    i = j;
  }
  return cleanText(out.split('\n').map((l) => l.replace(/^\t+|\t+$/g, '').trim()).join('\n'));
}

/** SRT or WebVTT subtitles to text: numbers, timings, headers, notes and cue tags dropped, repeats merged. */
export function subtitlesToText(s) {
  const lines = String(s || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inNote = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) { inNote = false; if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
    if (inNote) continue;
    if (/^WEBVTT/.test(l) || /^(STYLE|REGION)$/.test(l)) { inNote = true; continue; }
    if (/^NOTE(\s|$)/.test(l)) { inNote = true; continue; }
    if (/-->/.test(l)) continue;
    if (/^\d+$/.test(l) && lines[i + 1] && /-->/.test(lines[i + 1])) continue;
    // A cue identifier line right before a timing line.
    if (lines[i + 1] && /-->/.test(lines[i + 1])) continue;
    const t = decodeEntities(l.replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '')).trim();
    if (!t) continue;
    // Auto captions repeat the previous line; keep each line once.
    const prev = out.filter(Boolean).slice(-2);
    if (prev.includes(t)) continue;
    out.push(t);
  }
  // Cue lines join into running text, blank lines between cues become spaces.
  return cleanText(out.filter(Boolean).join(' ').replace(/\s+/g, ' ').replace(/([.!?]["')\]]?) /g, '$1\n'));
}
