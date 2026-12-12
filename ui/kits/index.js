// Areas: knowledge kits for every field (src/kits). The person picks a field (Medicina, Direito, Engenharia
// Civil, Idiomas...) and the chat switches to that kit's mode: its instructions join the chat's system prompt
// (assist.send `kit`). The window shows the kit's guided flows, suggested prompts, exam styles (a simulado in
// that style), templates, glossary, calculators and openly licensed references, and "Create my kit" asks the
// model for a new kit for any field. Opens as a panel over the chat (ui/matrix/sheet.js), from the chat home
// and from Ctrl K. Commands kits.*; live frame kits.progress.
import { h, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, locale, onLocale } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { explain } from '../js/plain-error.js';
import { openSheet, ensureCss } from '../matrix/sheet.js';
import { ic } from '../chat/icons.js';
import { pick, filterKits, groupKits, loadCurrent, saveCurrent, fmtValue } from './logic.js';

let current = loadCurrent();
let cache = null;
let sheet = null;
const listeners = new Set();

async function call(type, data = {}, { timeout = 30000, quiet = false } = {}) {
  try { return await net.command(type, data, { timeout }); } catch (err) {
    if (!quiet) notify({ title: t('kits.failed'), body: explain(err, t).text, tone: 'bad', sound: 'error' });
    return null;
  }
}

async function kitList(force = false) {
  if (!cache || force) cache = await call('kits.list', {}, { quiet: true });
  return cache;
}

const chatApi = () => window.hivedeskChat?.chat || null;

/** The kit mode of the chat: { id, flow } for assist.send, or null. */
export const currentKit = () => (current ? { id: current.id, flow: current.flow || undefined } : null);

/** Switches the chat to a kit (or back to the plain chat with null). */
export function useKit(kit, flow = null) {
  current = kit ? { id: kit.id, flow, name: pick(kit.names, locale()) } : null;
  saveCurrent(current);
  for (const fn of listeners) { try { fn(current); } catch { /* a listener must not break the switch */ } }
  chatApi()?.refreshChips?.();
  chatApi()?.refresh?.();
}

/** Puts the chat in a kit's mode and sends a message there. */
function sendInKit(kit, text, flow = null) {
  useKit(kit, flow);
  sheet?.close();
  const c = chatApi();
  if (!c) return;
  window.hivedeskChat?.setMode?.('chat');
  if (c.current?.messages?.length) c.newChat?.();
  if (text) c.send(text); else c.focus?.();
}

/* ---------- the window ---------- */

function build(host, ctx) {
  ensureCss('/kits/kits.css');
  host.classList.add('kt');
  let view = { kind: 'list' };
  let query = '';
  let creating = false;

  const search = h('input', { class: 'kt-search', type: 'search', tp: 'kits.search', on: { input: () => { query = search.value; paintList(); } } });
  const body = h('div', { class: 'kt-body' });
  host.append(body);

  async function paint() {
    if (view.kind === 'kit') return paintKit(view.id);
    if (view.kind === 'create') return paintCreate();
    return paintList();
  }

  function activeBar() {
    if (!current) return null;
    return h('div', { class: 'kt-active' },
      ic('check'), h('span', { text: t('kits.active', { name: current.name }) }),
      h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'kits.leave', on: { click: () => { useKit(null); paint(); } } }));
  }

  async function paintList() {
    view = { kind: 'list' };
    ctx.setSub?.('');
    const data = await kitList();
    clear(body);
    body.append(h('p', { class: 'kt-intro', tx: 'kits.intro' }),
      h('div', { class: 'kt-top' }, h('label', { class: 'kt-search-wrap' }, ic('search'), search),
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => { view = { kind: 'create' }; paint(); } } }, ic('plus'), h('span', { tx: 'kits.create' }))),
      activeBar());
    if (!data) { body.append(h('div', { class: 'kt-empty', tx: 'kits.unavailable' })); return; }
    const lang = locale();
    const groups = groupKits(filterKits(data.kits, query), data.categories);
    if (!groups.length) body.append(h('div', { class: 'kt-empty', tx: 'kits.none' }));
    for (const g of groups) {
      body.append(h('h3', { class: 'kt-cat', tx: `kits.cat.${g.id}` }));
      body.append(h('div', { class: 'kt-grid' }, g.items.map((k) => h('button', {
        type: 'button', class: `kt-card${current?.id === k.id ? ' on' : ''}`, on: { click: () => { view = { kind: 'kit', id: k.id }; paint(); } }
      }, h('span', { class: 'kt-card-t', text: pick(k.names, lang) }), h('span', { class: 'kt-card-d', text: pick(k.summary, lang) })))));
    }
  }

  function section(key, ...children) {
    return h('section', { class: 'kt-sec' }, h('h3', { class: 'kt-h', tx: key }), ...children);
  }

  async function paintKit(id) {
    const r = await call('kits.get', { id });
    if (!r) { view = { kind: 'list' }; return paintList(); }
    const k = r.kit;
    const lang = locale();
    const name = pick(k.names, lang);
    ctx.setSub?.(name);
    clear(body);
    const on = current?.id === k.id;
    body.append(h('div', { class: 'kt-head' },
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => paintList() } }, h('span', { tx: 'kits.back' })),
      h('span', { class: 'grow' }),
      k.custom ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'kits.remove', on: { click: async () => { if (await call('kits.remove', { id: k.id })) { if (current?.id === k.id) useKit(null); await kitList(true); paintList(); } } } }) : null,
      h('button', { type: 'button', class: `btn btn-sm ${on ? 'btn-quiet' : 'btn-primary'}`, tx: on ? 'kits.leave' : 'kits.use', on: { click: () => { if (on) { useKit(null); paintKit(id); } else sendInKit(k, ''); } } })));
    body.append(h('h2', { class: 'kt-title', text: name }), h('p', { class: 'kt-sum', text: pick(k.summary, lang) }));
    if (k.note) body.append(h('p', { class: 'kt-note', tx: `kits.note.${k.note}` }));

    if (k.flows?.length) {
      body.append(section('kits.flows', h('div', { class: 'kt-flows' }, k.flows.map((f) => h('button', { type: 'button', class: 'kt-flow', on: { click: () => sendInKit(k, t('kits.msg.flow', { title: f.title }), f.id) } },
        h('span', { class: 'kt-card-t', text: f.title }), h('span', { class: 'kt-card-d', text: f.steps.join(' › ') }))))));
    }
    body.append(section('kits.prompts', h('div', { class: 'kt-prompts' }, k.prompts.map((p) => h('button', { type: 'button', class: 'kt-prompt', text: p, on: { click: () => sendInKit(k, p) } })))));
    if (k.exams.length) {
      body.append(section('kits.exams', h('div', { class: 'kt-list' }, k.exams.map((e) => h('div', { class: 'kt-row' },
        h('div', { class: 'grow' }, h('b', { text: e.name }), h('span', { class: 'kt-muted', text: e.style })),
        h('button', { type: 'button', class: 'btn btn-xs', tx: 'kits.quiz', on: { click: () => sendInKit(k, t('kits.msg.quiz', { n: 10, kit: name, exam: e.name, style: e.style })) } }))))));
    }
    if (r.tools.length) body.append(section('kits.tools', h('div', { class: 'kt-tools' }, r.tools.map((s) => toolForm(s, k)))));
    if (k.templates.length) {
      body.append(section('kits.templates', h('div', { class: 'kt-list' }, k.templates.map((tp) => {
        const pre = h('pre', { class: 'kt-tpl', text: tp.body, hidden: true });
        return h('div', { class: 'kt-row kt-row-col' },
          h('div', { class: 'kt-row' }, h('b', { class: 'grow', text: tp.title }),
            h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'kits.show', on: { click: () => { pre.hidden = !pre.hidden; } } }),
            h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'kits.copy', on: { click: () => copy(tp.body) } }),
            h('button', { type: 'button', class: 'btn btn-xs', tx: 'kits.fill', on: { click: () => sendInKit(k, `${t('kits.msg.template', { title: tp.title })}\n\n${tp.body}`) } })),
          pre);
      }))));
    }
    body.append(section('kits.glossary', h('dl', { class: 'kt-gloss' }, k.glossary.flatMap((g) => [h('dt', { text: g.term }), h('dd', { text: g.def })]))));
    if (k.links?.length) {
      body.append(section('kits.links', h('ul', { class: 'kt-links' }, k.links.map((l) => h('li', {},
        h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.title }),
        h('span', { class: 'kt-muted', text: ` ${l.source} · ${l.license}` }))))));
    }
  }

  function toolForm(spec, kit) {
    const inputs = {};
    const out = h('div', { class: 'kt-out', 'aria-live': 'polite' });
    const fields = h('div', { class: 'kt-fields' });
    const unitSelects = [];
    for (const f of spec.fields) {
      const fid = `kt-${spec.id}-${f.id}`;
      let el;
      if (f.type === 'bool') {
        el = h('input', { type: 'checkbox', id: fid });
        fields.append(h('label', { class: 'kt-check', for: fid }, el, h('span', { tx: `kits.f.${f.id}` })));
        inputs[f.id] = el;
        continue;
      }
      if (f.type === 'select') {
        el = h('select', { id: fid, class: 'kt-in' }, f.optional ? h('option', { value: '', text: '' }) : null,
          f.options.map((o) => h('option', { value: o, text: t(`kits.o.${f.id}.${o}`) })));
        if (f.id === 'quantity') el.addEventListener('change', () => unitSelects.forEach((u) => u.fill()));
      } else if (f.type === 'unit') {
        el = h('select', { id: fid, class: 'kt-in' });
        el.fill = () => {
          const q = inputs[f.of]?.value;
          clear(el);
          for (const u of spec.units?.[q] || []) el.append(h('option', { value: u, text: u }));
          if (f.id === 'to' && el.options.length > 1) el.selectedIndex = 1;
        };
        unitSelects.push(el);
      } else if (f.type === 'text') {
        el = h('textarea', { id: fid, class: 'kt-in kt-ta', rows: 2, tp: `kits.ph.${f.id}` });
      } else {
        el = h('input', { id: fid, class: 'kt-in', type: 'text', attrs: { inputmode: 'decimal', autocomplete: 'off' } });
      }
      inputs[f.id] = el;
      fields.append(h('label', { class: 'kt-field', for: fid },
        h('span', { class: 'kt-fl' }, h('span', { tx: `kits.f.${f.id}` }), f.unit ? h('span', { class: 'kt-unit', text: f.unit }) : null, f.optional ? h('span', { class: 'kt-unit', tx: 'kits.optional' }) : null), el));
    }
    unitSelects.forEach((u) => u.fill());
    const run = async () => {
      const input = {};
      for (const [id, el] of Object.entries(inputs)) input[id] = el.type === 'checkbox' ? el.checked : el.value;
      for (const el of Object.values(inputs)) el.removeAttribute('aria-invalid');
      let r;
      try { r = await net.command('kits.tool', { tool: spec.id, input }, { timeout: 15000 }); } catch (err) {
        clear(out);
        if (err.field && inputs[err.field]) inputs[err.field].setAttribute('aria-invalid', 'true');
        out.append(h('p', { class: 'kt-warn', text: err.field ? t(`kits.bad.${err.reason || 'number'}`, { field: t(`kits.f.${err.field}`) }) : explain(err, t).text }));
        return;
      }
      paintResult(out, spec, r, kit);
    };
    const form = h('form', { class: 'kt-tool', on: { submit: (e) => { e.preventDefault(); run(); } } },
      h('h4', { class: 'kt-tool-t', tx: `kits.tool.${spec.id}` }), fields,
      h('div', { class: 'kt-row' }, h('button', { type: 'submit', class: 'btn btn-sm btn-primary', tx: 'kits.calc' })), out);
    return form;
  }

  function paintResult(out, spec, r, kit) {
    const lang = locale();
    clear(out);
    out.append(h('dl', { class: 'kt-vals' }, r.values.flatMap((v) => [
      h('dt', { tx: `kits.v.${v.id}` }),
      h('dd', { text: `${fmtValue(v.value, lang, v.digits)}${v.unit ? ` ${v.unit}` : ''}` })])));
    if (r.category) out.append(h('p', { class: 'kt-cat-r', tx: `kits.c.${spec.id}.${r.category}` }));
    for (const w of r.warnings) out.append(h('p', { class: 'kt-warn', tx: `kits.w.${w}` }));
    for (const n of r.notes) out.append(h('p', { class: 'kt-muted', tx: `kits.n.${n}` }));
    const summary = r.values.map((v) => `${t(`kits.v.${v.id}`)}: ${fmtValue(v.value, lang, v.digits)}${v.unit ? ` ${v.unit}` : ''}`).join('; ');
    out.append(h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'kits.explain', on: { click: () => sendInKit(kit, t('kits.msg.explain', { tool: t(`kits.tool.${spec.id}`), result: summary })) } }));
  }

  function paintCreate() {
    ctx.setSub?.('');
    clear(body);
    const field = h('input', { class: 'kt-in kt-grow', tp: 'kits.create.ph', attrs: { maxlength: 200 } });
    const status = h('p', { class: 'kt-muted', 'aria-live': 'polite' });
    const go = h('button', { type: 'submit', class: 'btn btn-sm btn-primary', tx: 'kits.create.go' });
    const submit = async (e) => {
      e?.preventDefault();
      const name = field.value.trim();
      if (!name || creating) return;
      creating = true;
      go.disabled = true;
      status.textContent = t('kits.create.writing', { field: name });
      const r = await call('kits.create', { field: name, lang: locale() }, { timeout: 10 * 60 * 1000 });
      creating = false;
      go.disabled = false;
      if (!r) { status.textContent = ''; return; }
      if (r.refused) { status.textContent = r.key ? t(r.key) : r.message; return; }
      await kitList(true);
      view = { kind: 'kit', id: r.kit.id };
      paint();
    };
    body.append(h('div', { class: 'kt-head' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'kits.back', on: { click: () => paintList() } })),
      h('h2', { class: 'kt-title', tx: 'kits.create' }), h('p', { class: 'kt-sum', tx: 'kits.create.intro' }),
      h('form', { class: 'kt-row', on: { submit } }, field, go), status);
    if (cache && cache.hasModel === false) status.textContent = t('kits.create.noModel');
    setTimeout(() => field.focus(), 0);
  }

  const offL = onLocale(() => paint());
  ctx.onDispose?.(() => { offL(); });
  if (ctx.start) view = ctx.start;
  paint();
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); notify({ title: t('kits.copied'), tone: 'ok' }); } catch { /* no clipboard */ }
}

/** Opens Areas (the list, or one kit with { id }). */
export function open(o = {}) {
  if (sheet) sheet.close();
  sheet = openSheet({ id: 'kits', titleKey: 'kits.title', build: (host, ctx) => {
    ctx.onDispose?.(() => { sheet = null; });
    build(host, { ...ctx, start: o.id ? { kind: 'kit', id: o.id } : o.create ? { kind: 'create' } : null });
  } });
  return sheet;
}

let installed = false;
/** Called once by the desktop (ui/js/main.js): Ctrl K entries, the chat features and window.hivedeskKits. */
export function install() {
  if (installed) return;
  installed = true;
  ensureCss('/kits/kits.css');
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const group = t('kits.title');
    const items = [{ group, label: t('kits.open'), icon: 'sparkle', chat: true, run: () => open() },
      { group, label: t('kits.create'), icon: 'sparkle', chat: true, run: () => open({ create: true }) }];
    if (current) items.push({ group, label: t('kits.leaveNamed', { name: current.name }), icon: 'x', chat: true, run: () => useKit(null) });
    const s = String(q).trim();
    if (s.length >= 2 && cache?.kits) {
      for (const k of filterKits(cache.kits, s).slice(0, 6)) items.push({ group, label: t('kits.modeOf', { name: pick(k.names, locale()) }), icon: 'sparkle', chat: true, run: () => open({ id: k.id }) });
    }
    const low = s.toLowerCase();
    return low ? items.filter((c, i) => i >= 2 + (current ? 1 : 0) || c.label.toLowerCase().includes(low) || t('kits.title').toLowerCase().includes(low)) : items;
  });
  // The chat reads the kit of each turn and shows it as a chip; the home shows an Areas entry.
  window.hivedeskChat?.addFeatures?.({
    areas: () => open(),
    kit: currentKit,
    kitChip: () => (current ? { label: current.name, clear: () => useKit(null), open: () => open({ id: current.id }) } : null)
  });
  kitList();
  window.hivedeskChat?.chat?.refresh?.();
  window.hivedeskKits = { open, use: useKit, current: currentKit, onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
}
