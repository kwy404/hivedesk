// Sketch to app: a photo of a UI drawn by hand becomes a working app. The local vision model reads the drawing as
// a list of parts (titles, text, buttons, fields, lists, pictures, menus, check boxes); this file builds a real
// first version from that list at once (index.html, style.css and app.js: fields add to lists, check boxes and
// lists are kept in the browser, menu entries switch sections), writes it into the project folder, and hands it to
// the developer crew with the sketch's description so the agents finish it on the live build canvas. When the
// vision model answers in words instead of JSON, the parts are read from its words; when it names no part at all
// the sketch is reported as unreadable (never a made up app).
import fs from 'node:fs';
import path from 'node:path';
import { WowError, str, parseJson } from './common.js';

export const KINDS = ['heading', 'text', 'button', 'input', 'list', 'image', 'nav', 'checkbox', 'card'];
export const SKETCH_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    parts: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: KINDS }, text: { type: 'string' }, items: { type: 'array', items: { type: 'string' } } }, required: ['kind', 'text'] } }
  },
  required: ['title', 'parts']
};

export const SKETCH_PROMPT = {
  system: 'You read a photo of a user interface drawn by hand on paper or a whiteboard. List its parts from top to bottom. kind is one of heading, text, button, input (a text field), list, image (a box with a cross), nav (a menu or tabs), checkbox, card. text is the words written on or next to the part; items are the entries of a list or a menu. Answer with JSON only: {"title":"name of the app","parts":[{"kind":"heading","text":"..."},{"kind":"input","text":"..."},{"kind":"button","text":"Add"},{"kind":"list","text":"...","items":["..."]}]}',
  prompt: 'Read this sketch of an app.'
};

const WORDS = [
  ['button', /\b(button|bot[aã]o|bouton|bot[oó]n|taste|pulsante)\b/i],
  ['input', /\b(input|text ?field|field|text ?box|search ?box|campo|caixa de texto|champ|eingabe|casella)\b/i],
  ['list', /\b(list|lista|liste|elenco|items?)\b/i],
  ['image', /\b(image|picture|photo|imagem|foto|bild|immagine)\b/i],
  ['nav', /\b(menu|tabs?|navigation|nav bar|abas)\b/i],
  ['checkbox', /\b(check ?box|checkbox|caixa de sele[cç][aã]o|tick)\b/i],
  ['heading', /\b(title|heading|header|t[ií]tulo|titre|[uü]berschrift)\b/i]
];

/** The parts of a model answer: its JSON, or the parts its plain words name (one per line or sentence). */
export function parseSketch(text) {
  const j = parseJson(text);
  const clean = (p) => {
    const kind = KINDS.includes(String(p?.kind || '').toLowerCase()) ? String(p.kind).toLowerCase() : null;
    if (!kind) return null;
    const items = (Array.isArray(p.items) ? p.items : []).map((x) => str(typeof x === 'string' ? x : x?.text, 80).trim()).filter(Boolean).slice(0, 12);
    return { kind, text: str(p.text, 120).trim(), items };
  };
  if (j && Array.isArray(j.parts)) {
    const parts = j.parts.map(clean).filter(Boolean).slice(0, 30);
    if (parts.length) return { title: str(j.title, 80).trim(), parts, from: 'json' };
  }
  const parts = [];
  for (const raw of String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').split(/\n|(?<=\.)\s+/)) {
    const line = raw.replace(/^[\s*\-\d.)]+/, '').trim();
    if (!line) continue;
    const hit = WORDS.find(([, re]) => re.test(line));
    if (!hit) continue;
    const quoted = line.match(/["'“‘]([^"'”’]{1,60})["'”’]/);
    parts.push({ kind: hit[0], text: quoted ? quoted[1] : line.replace(hit[1], '').replace(/^[\s:,-]+|[\s.:,-]+$/g, '').slice(0, 60), items: [] });
    if (parts.length >= 30) break;
  }
  // a description that only names a picture is a photo, not a sketch of an app
  const app = parts.length >= 2 || parts.some((p) => ['button', 'input', 'list', 'checkbox', 'nav'].includes(p.kind));
  return app ? { title: '', parts, from: 'words' } : null;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const slug = (s) => String(s || 'app').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';

/** A working first version of the app: { 'index.html', 'style.css', 'app.js' }. */
export function buildApp(spec, { lang = 'en', labels = {} } = {}) {
  const L = { add: 'Add', empty: 'Nothing here yet', remove: 'Remove', done: 'Done', ...labels };
  const title = spec.title || spec.parts.find((p) => p.kind === 'heading')?.text || 'My app';
  const sections = [];
  let cur = { name: '', html: [] };
  const navs = spec.parts.filter((p) => p.kind === 'nav');
  const navItems = navs.flatMap((p) => (p.items.length ? p.items : p.text.split(/[|,/]/).map((x) => x.trim()).filter(Boolean))).slice(0, 6);
  let n = 0;
  const id = (k) => `${k}-${++n}`;
  for (const p of spec.parts) {
    const t = esc(p.text || '');
    if (p.kind === 'nav') continue;
    if (p.kind === 'heading') { if (cur.html.length && navItems.length) { sections.push(cur); cur = { name: '', html: [] }; } cur.html.push(`<h${sections.length || cur.html.length ? 2 : 1}>${t || esc(title)}</h${sections.length || cur.html.length ? 2 : 1}>`); }
    else if (p.kind === 'text') cur.html.push(`<p>${t}</p>`);
    else if (p.kind === 'input') { const i = id('field'); cur.html.push(`<label class="field" for="${i}"><span>${t || esc(L.add)}</span><input id="${i}" data-field type="text" autocomplete="off"></label>`); }
    else if (p.kind === 'button') cur.html.push(`<button type="button" data-action>${t || esc(L.add)}</button>`);
    else if (p.kind === 'list') { const i = id('list'); cur.html.push(`<section class="list-box"><h3>${t}</h3><ul id="${i}" data-list data-seed="${esc(JSON.stringify(p.items))}"></ul><p class="empty" data-empty>${esc(L.empty)}</p></section>`); }
    else if (p.kind === 'image') cur.html.push(`<figure class="picture" role="img" aria-label="${t}"><svg viewBox="0 0 160 90" aria-hidden="true"><rect x="1" y="1" width="158" height="88" rx="6"/><path d="M1 1l158 88M159 1L1 89"/></svg><figcaption>${t}</figcaption></figure>`);
    else if (p.kind === 'checkbox') { const i = id('check'); cur.html.push(`<label class="check" for="${i}"><input id="${i}" type="checkbox" data-check> <span>${t}</span></label>`); }
    else if (p.kind === 'card') cur.html.push(`<article class="card"><p>${t}</p>${p.items.map((x) => `<p class="muted">${esc(x)}</p>`).join('')}</article>`);
  }
  sections.push(cur);
  const tabs = navItems.length ? `<nav class="tabs" aria-label="${esc(title)}">${navItems.map((x, i) => `<button type="button" data-tab="${i}"${i ? '' : ' aria-current="page"'}>${esc(x)}</button>`).join('')}</nav>` : '';
  const body = sections.map((s, i) => `<section class="screen" data-screen="${i}"${i && navItems.length ? ' hidden' : ''}>\n${s.html.join('\n')}\n</section>`).join('\n');
  const html = `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<main class="app">
${tabs}
${body}
</main>
<script src="app.js"></script>
</body>
</html>
`;
  const css = `:root { --bg: #f6f7f9; --panel: #ffffff; --ink: #1b1f24; --muted: #5b6470; --line: #d9dde3; --accent: #2f5bd3; }
@media (prefers-color-scheme: dark) { :root { --bg: #15181c; --panel: #1e2227; --ink: #eef1f4; --muted: #a3acb8; --line: #333a42; --accent: #7fa2ff; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.app { max-width: 640px; margin: 0 auto; padding: 24px 16px 48px; display: grid; gap: 14px; }
h1 { font-size: 1.6rem; margin: 0; } h2 { font-size: 1.25rem; margin: 8px 0 0; } h3 { font-size: 1rem; margin: 0 0 6px; }
.screen { display: grid; gap: 12px; }
.field { display: grid; gap: 4px; } .field span { color: var(--muted); font-size: .9rem; }
input[type=text] { font: inherit; padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); color: var(--ink); }
button { font: inherit; padding: 10px 14px; border-radius: 6px; border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; justify-self: start; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.list-box, .card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; }
li span { flex: 1; } li.done span { text-decoration: line-through; color: var(--muted); }
li button { padding: 2px 8px; background: transparent; color: var(--muted); border-color: var(--line); }
.empty, .muted { color: var(--muted); margin: 0; }
.picture { margin: 0; } .picture svg { width: 100%; max-height: 220px; fill: var(--panel); stroke: var(--line); stroke-width: 1.5; } .picture figcaption { color: var(--muted); font-size: .9rem; }
.check { display: flex; gap: 8px; align-items: center; }
.tabs { display: flex; gap: 6px; flex-wrap: wrap; } .tabs button { background: transparent; color: var(--ink); border-color: var(--line); } .tabs button[aria-current] { border-color: var(--accent); color: var(--accent); }
.toast { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); background: var(--ink); color: var(--bg); padding: 8px 14px; border-radius: 6px; }
`;
  const js = `// The app made from the sketch. Fields add their text to the list below them, entries can be ticked and removed,
// check boxes and lists are kept in this browser, and the menu switches screens.
(function () {
  var KEY = ${JSON.stringify(`sketch-app:${slug(title)}`)};
  var T = ${JSON.stringify({ remove: L.remove, done: L.done })};
  var state = {};
  try { state = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { state = {}; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* private mode */ } }
  function toast(text) {
    var t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = text;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 1600);
  }
  function paint(ul) {
    var items = state[ul.id] || [];
    ul.textContent = '';
    items.forEach(function (it, i) {
      var li = document.createElement('li'); if (it.done) li.className = 'done';
      var box = document.createElement('input'); box.type = 'checkbox'; box.checked = !!it.done; box.setAttribute('aria-label', T.done);
      box.addEventListener('change', function () { it.done = box.checked; save(); paint(ul); });
      var span = document.createElement('span'); span.textContent = it.text;
      var del = document.createElement('button'); del.type = 'button'; del.textContent = T.remove;
      del.addEventListener('click', function () { items.splice(i, 1); state[ul.id] = items; save(); paint(ul); });
      li.append(box, span, del); ul.appendChild(li);
    });
    var empty = ul.parentNode.querySelector('[data-empty]'); if (empty) empty.hidden = items.length > 0;
  }
  document.querySelectorAll('[data-list]').forEach(function (ul) {
    if (!state[ul.id]) { var seed = []; try { seed = JSON.parse(ul.dataset.seed || '[]'); } catch (e) { seed = []; } state[ul.id] = seed.map(function (s) { return { text: s, done: false }; }); }
    paint(ul);
  });
  document.querySelectorAll('[data-check]').forEach(function (c) {
    c.checked = !!state[c.id]; c.addEventListener('change', function () { state[c.id] = c.checked; save(); });
  });
  function nearest(el, sel) {
    var scope = el.closest('.screen') || document;
    var all = Array.prototype.slice.call(scope.querySelectorAll(sel));
    var after = all.filter(function (x) { return el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING; });
    var before = all.filter(function (x) { return el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING; });
    return after[0] || before[before.length - 1] || null;
  }
  document.querySelectorAll('[data-action]').forEach(function (b) {
    b.addEventListener('click', function () {
      var field = nearest(b, '[data-field]'); var ul = nearest(b, '[data-list]');
      if (field && ul) {
        var v = field.value.trim(); if (!v) { field.focus(); return; }
        (state[ul.id] = state[ul.id] || []).push({ text: v, done: false }); save(); paint(ul); field.value = ''; field.focus();
      } else { toast(b.textContent); }
    });
  });
  document.querySelectorAll('[data-field]').forEach(function (f) {
    f.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var b = nearest(f, '[data-action]'); if (b) b.click(); } });
  });
  document.querySelectorAll('[data-tab]').forEach(function (b) {
    b.addEventListener('click', function () {
      var n = b.dataset.tab;
      document.querySelectorAll('[data-tab]').forEach(function (x) { if (x === b) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); });
      document.querySelectorAll('[data-screen]').forEach(function (s) { s.hidden = s.dataset.screen !== n && document.querySelectorAll('[data-screen]').length > 1; });
    });
  });
})();
`;
  return { title, files: { 'index.html': html, 'style.css': css, 'app.js': js } };
}

/** What the developer crew is asked to do with the first version (the crew's prompts are in English). */
export function crewRequest(folder, spec) {
  const list = spec.parts.map((p) => `${p.kind}${p.text ? ` "${p.text}"` : ''}${p.items.length ? ` (${p.items.join(', ')})` : ''}`).join('; ');
  return `Finish the app in the folder ${folder}. It was made from a photo of a hand-drawn sketch with these parts, top to bottom: ${list}. index.html, style.css and app.js already work. Keep the same parts in the same order and keep it working; make it look clean and finished on a phone and a computer, and complete what each part should do.`;
}

/**
 * @param {{ vision: object|null, workspace: string|null, run?: Function, check?: Function }} o
 */
export function createSketch(o) {
  return {
    async read({ image, signal }) {
      if (!o.vision) throw new WowError('needs_install', 'the vision model is not part of this app', { what: 'vision' });
      const st = o.vision.status();
      if (!st.ready) throw new WowError('needs_install', 'the vision model is not installed yet', { what: 'vision', size: st.download?.size });
      if (!/^data:image\/(png|jpeg|webp);base64,/.test(String(image || ''))) throw new WowError('bad_request', 'send the photo of the sketch as a PNG or JPEG data URL');
      const r = await o.vision.ask({ images: [image], prompt: SKETCH_PROMPT.prompt, system: SKETCH_PROMPT.system, schema: SKETCH_SCHEMA, maxTokens: 900, temperature: 0.1, signal });
      const spec = parseSketch(r?.text);
      if (!spec) throw new WowError('unreadable', 'the sketch could not be read: draw the parts larger, with a dark pen, and take the photo from above', { said: str(r?.text, 600) });
      return { spec, said: str(r?.text, 2000) };
    },
    /** Writes the first version into the project folder and, when asked, starts the crew on it. */
    async build({ spec, lang = 'en', labels = {}, crew = true }) {
      if (!spec || !Array.isArray(spec.parts) || !spec.parts.length) throw new WowError('bad_request', 'nothing to build');
      if (!o.workspace) throw new WowError('unavailable', 'no project folder is open');
      const c = o.check?.(spec.parts.map((p) => `${p.text} ${p.items.join(' ')}`).join(' '));
      if (c?.blocked) return { refused: true, rule: c.rule };
      const app = buildApp({ title: str(spec.title, 80), parts: spec.parts.slice(0, 30).map((p) => ({ kind: KINDS.includes(p.kind) ? p.kind : 'text', text: str(p.text, 120), items: (Array.isArray(p.items) ? p.items : []).map((x) => str(x, 80)).slice(0, 12) })) }, { lang, labels });
      let rel = `sketch-apps/${slug(app.title)}`;
      for (let i = 2; fs.existsSync(path.join(o.workspace, rel)); i++) rel = `sketch-apps/${slug(app.title)}-${i}`;
      const dir = path.join(o.workspace, rel);
      fs.mkdirSync(dir, { recursive: true });
      for (const [name, text] of Object.entries(app.files)) fs.writeFileSync(path.join(dir, name), text);
      let jobId = null;
      if (crew && o.run) {
        try { jobId = (await o.run('job.create', { request: crewRequest(rel, spec), refine: false, lang }))?.jobId || null; } catch { jobId = null; }
      }
      return { title: app.title, folder: rel, files: Object.keys(app.files).map((f) => `${rel}/${f}`), entry: `${rel}/index.html`, jobId };
    }
  };
}
