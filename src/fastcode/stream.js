// Streaming writes: while the model is still writing a tool call like
//   {"thought": "...", "tool": "write", "args": {"path": "index.html", "content": "<!doctype html>...
// the file text so far is read out of the unfinished JSON and handed on (at most every minMs), so the editor
// and the preview show the code as it is generated instead of after the last token.

const TOOL = /"tool"\s*:\s*"([\w.-]+)"/;
const PATH = /"path"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const BODY = /"(content|replace)"\s*:\s*"/;
export const WRITE_TOOLS = Object.freeze(['write', 'write_file', 'append_file', 'edit', 'edit_file']);

/**
 * Decodes as much of a JSON string body as is complete (stops before a cut escape or at the closing quote).
 * @param {string} s text right after the opening quote
 * @returns {{ text: string, closed: boolean }}
 */
export function decodePartial(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') return { text: out, closed: true };
    if (c !== '\\') { out += c; continue; }
    const n = s[i + 1];
    if (n === undefined) break;
    if (n === 'u') {
      const hex = s.slice(i + 2, i + 6);
      if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) break;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
      continue;
    }
    out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' }[n] ?? n;
    i++;
  }
  return { text: out, closed: false };
}

/**
 * Reads the file being written from an unfinished tool call.
 * @param {string} partial
 * @returns {{ tool: string, path: string, field: 'content'|'replace', text: string, closed: boolean } | null}
 */
export function readDraft(partial) {
  const s = String(partial || '');
  const tool = TOOL.exec(s)?.[1];
  if (!tool || !WRITE_TOOLS.includes(tool)) return null;
  const p = PATH.exec(s);
  const body = BODY.exec(s);
  if (!p || !body) return null;
  let path = '';
  try { path = JSON.parse(`"${p[1]}"`); } catch { return null; }
  const d = decodePartial(s.slice(body.index + body[0].length));
  return { tool, path, field: body[1], ...d };
}

/**
 * Feeds model tokens, calls onDraft({ path, tool, text, closed }) when the file grew (throttled) and once more
 * at the end.
 * @param {{ onDraft: (d: object) => void, minMs?: number, now?: () => number }} o
 */
export function createDraftStream(o) {
  const now = o.now || Date.now;
  const minMs = o.minMs ?? 120;
  let buf = '';
  let last = 0;
  let sentLen = -1;
  let lastDraft = null;
  const emit = (force) => {
    const d = readDraft(buf);
    if (!d) return;
    lastDraft = d;
    if (d.text.length === sentLen && !d.closed) return;
    if (!force && !d.closed && now() - last < minMs) return;
    last = now();
    sentLen = d.text.length;
    o.onDraft(d);
  };
  return {
    push(token) { buf += String(token || ''); emit(false); },
    done() { if (lastDraft || readDraft(buf)) emit(true); return readDraft(buf); },
    get text() { return buf; }
  };
}
