// Share and export a whole chat as a clean Markdown file, a web page (HTML, one file, no scripts) or a PDF
// (the engine's files.make, from the Markdown), with an option to hide personal data: e-mails, phone numbers,
// CPF and CNPJ, card numbers, IP addresses and street addresses become a neutral mark. Pure, tested in node.
import { renderMarkdown } from './markdown.js';

const RULES = [
  ['email', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu],
  ['cpf', /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g],
  ['cnpj', /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g],
  ['card', /\b(?:\d{4}[ -]?){3}\d{1,7}\b/g],
  ['ip', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ['phone', /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,3}\)\s?|\b\d{2,3}[\s.-])?\d{4,5}[\s.-]?\d{4}\b/g],
  ['address', /\b(?:rua|r\.|avenida|av\.|travessa|alameda|rodovia|street|st\.|avenue|ave\.|road|calle|rue|stra(?:ss|ß)e)\s+[^\n,;]{2,60},?\s*(?:n[º°o.]?\s*)?\d{1,6}\b/giu],
];

/** The text with personal data replaced by [email], [phone], [cpf], [cnpj], [card], [ip], [address]. */
export function redact(text, labels = {}) {
  let s = String(text || '');
  for (const [kind, re] of RULES) s = s.replace(re, `[${labels[kind] || kind}]`);
  return s;
}

const who = (m, L) => (m.role === 'user' ? L.you || 'You' : L.assistant || 'hivedesk');

/** The messages that are shown (no errors, no empty answers). */
const shown = (conv) => (conv?.messages || []).filter((m) => !m.error && (m.role === 'user' || (m.content || '').trim()));

/**
 * The chat as Markdown.
 * @param {any} conv
 * @param {{ hide?: boolean, labels?: Record<string, string>, date?: string }} [o]
 */
export function chatMarkdown(conv, o = {}) {
  const L = o.labels || {};
  const clean = (s) => (o.hide ? redact(s, L) : String(s || ''));
  const head = `# ${clean(conv?.title || L.untitled || 'Chat')}\n\n${o.date ? `_${o.date}_\n\n` : ''}`;
  const body = shown(conv).map((m) => {
    const files = (m.attachments || []).map((a) => `> ${L.file || 'File'}: ${clean(a.name)}`).join('\n');
    const cites = (m.cites || []).length ? `\n\n${L.sources || 'Sources'}: ${m.cites.map((c) => clean(c.file)).join(', ')}` : '';
    return `### ${who(m, L)}\n\n${files ? `${files}\n\n` : ''}${clean(m.content)}${cites}`;
  }).join('\n\n---\n\n');
  return `${head}${body}\n`;
}

const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * The chat as one clean web page: no scripts, its own light and dark styles, readable when printed.
 * @param {any} conv
 * @param {{ hide?: boolean, labels?: Record<string, string>, date?: string, lang?: string }} [o]
 */
export function chatHtml(conv, o = {}) {
  const L = o.labels || {};
  const clean = (s) => (o.hide ? redact(s, L) : String(s || ''));
  const title = clean(conv?.title || L.untitled || 'Chat');
  const items = shown(conv).map((m) => {
    const body = m.role === 'user' ? `<p>${esc(clean(m.content)).replace(/\n/g, '<br>')}</p>` : renderMarkdown(clean(m.content), { copyLabel: L.copy || 'Copy' }).replace(/<button[^>]*>[\s\S]*?<\/button>/g, '');
    const cites = (m.cites || []).length ? `<p class="src">${esc(L.sources || 'Sources')}: ${m.cites.map((c) => esc(clean(c.file))).join(', ')}</p>` : '';
    return `<section class="m ${m.role === 'user' ? 'u' : 'a'}"><h2>${esc(who(m, L))}</h2>${body}${cites}</section>`;
  }).join('\n');
  const css = [
    ':root{color-scheme:light dark;--bg:#fff;--fg:#1d1f23;--mut:#5b616b;--line:#dfe2e6;--u:#f3f4f6}',
    '@media (prefers-color-scheme:dark){:root{--bg:#121316;--fg:#e8eaed;--mut:#a5abb4;--line:#2d3036;--u:#1b1d21}}',
    'body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    'main{max-width:760px;margin:0 auto;padding:32px 20px}h1{font-size:1.6em;margin:0 0 4px}.d{color:var(--mut);margin:0 0 24px}',
    '.m{border-top:1px solid var(--line);padding:14px 0}.m h2{font-size:.8em;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);margin:0 0 6px}',
    '.u p{background:var(--u);border-radius:8px;padding:10px 12px}pre{overflow:auto;background:var(--u);padding:10px;border-radius:6px}',
    'table{border-collapse:collapse}td,th{border:1px solid var(--line);padding:4px 8px}.src{color:var(--mut);font-size:.9em}',
    '@media print{body{background:#fff;color:#000}}'
  ].join('');
  return `<!doctype html>\n<html lang="${esc(o.lang || 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`
    + `<title>${esc(title)}</title><style>${css}</style></head><body><main><h1>${esc(title)}</h1>${o.date ? `<p class="d">${esc(o.date)}</p>` : ''}\n${items}\n</main></body></html>\n`;
}
