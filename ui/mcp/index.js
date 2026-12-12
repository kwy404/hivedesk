// MCP servers and the MCP store: the servers this person added (on or off, permission, tools and what each tool
// may do, update, remove), the built in tools (a folder, web search), the store with the public MCP registry
// and the recommended list (search, categories, one click install with the keys an entry asks for), and a form
// to add a server by hand. The engine side is src/mcp/index.js (commands mcp.*; live frames mcp.server and
// mcp.store.progress); the pure parts are ui/mcp/view.js; questions before writing tools are ui/mcp/confirm.js.
import { h, icon, clear, append } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtNumber } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { initConfirm } from './confirm.js';
import { PERMISSIONS, stateTone, stateKey, toolModeKey, addData, installValues, firstOption, withInstalled, updateFor } from './view.js';

const PAGE = 30;
const tr = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };

function build(host, ctx, opts = {}) {
  host.classList.add('wp');
  const S = { tab: opts.tab || 'servers', servers: [], builtin: null, updates: [], tools: {}, store: null, items: [], total: 0, q: '', cat: '', rec: false, cats: [], status: null, install: null };
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const body = h('div', { class: 'wp-list' });
  host.append(tabs, body);

  function paint() {
    clear(tabs);
    for (const id of ['servers', 'store', 'add']) tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.tab === id), tx: `wiring.mcp.tab.${id}`, on: { click: () => { S.tab = id; S.install = null; load(); } } }));
    clear(body);
    if (S.install) paintInstall();
    else ({ servers: paintServers, store: paintStore, add: paintAdd })[S.tab]();
  }

  async function load() {
    if (S.tab === 'servers') {
      const [l, u] = await Promise.all([call('mcp.list', {}, { quiet: true }), call('mcp.store.updates', {}, { quiet: true })]);
      S.servers = l?.servers || [];
      S.builtin = l?.builtin || null;
      S.updates = u?.updates || [];
      ctx.setSub?.(t('wiring.mcp.sub', { n: S.servers.length }));
    } else if (S.tab === 'store') {
      if (!S.cats.length) { const c = await call('mcp.store.categories', {}, { quiet: true }); S.cats = c?.categories || []; }
      S.status = await call('mcp.store.status', {}, { quiet: true });
      await search(true);
      return;
    }
    paint();
  }

  /* ---------- my servers ---------- */
  function paintServers() {
    if (S.builtin) paintBuiltin();
    if (!S.servers.length) {
      body.append(h('div', { class: 'wp-empty' }, h('p', { tx: 'wiring.mcp.none' }),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.mcp.browse', on: { click: () => { S.tab = 'store'; load(); } } })));
      return;
    }
    for (const s of S.servers) {
      const newer = updateFor(s.id, S.updates);
      const perm = h('select', { class: 'wp-sel', 'aria-label': t('wiring.mcp.perm'), on: { change: async (e) => { await call('mcp.permission', { id: s.id, permission: e.target.value }); load(); } } },
        PERMISSIONS.map((p) => h('option', { value: p, selected: s.permission === p, text: t(`wiring.mcp.perm.${p}`) })));
      const card = h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' },
          h('div', { class: 'wp-grow' }, h('b', { text: s.title || s.name }), h('div', { class: 'wp-muted', text: s.url || [s.command, ...(s.args || [])].filter(Boolean).join(' ') })),
          h('span', { class: `hchip hchip-${stateTone(s)}`, tx: stateKey(s) }),
          h('input', { type: 'checkbox', class: 'toggle toggle-primary', 'aria-label': t('wiring.mcp.enabled'), checked: s.enabled, on: { change: async (e) => { await call('mcp.enable', { id: s.id, on: e.target.checked }, { timeout: 60000 }); load(); } } })),
        s.error ? h('p', { class: 'wp-err', text: s.error }) : null,
        h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'wiring.mcp.perm' }), perm, h('span', { class: 'wp-grow' }),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.mcp.tools', on: { click: () => tools(s.id) } }),
          newer ? h('button', { type: 'button', class: 'btn btn-xs btn-primary', text: t('wiring.mcp.update', { version: newer }), on: { click: async () => { await call('mcp.store.update', { id: s.id }, { timeout: 300000 }); load(); } } }) : null,
          h('button', { type: 'button', class: 'btn btn-xs btn-bad', tx: 'wiring.remove', on: { click: async () => {
            if (!(await ask({ title: t('wiring.remove'), text: t('wiring.mcp.removeAsk', { name: s.title || s.name }), yes: t('wiring.remove') }))) return;
            await call('mcp.remove', { id: s.id });
            load();
          } } })));
      const list = S.tools[s.id] || s.tools;
      if (list) {
        const box = h('div', { class: 'wp-list' });
        if (!list.length) box.append(h('p', { class: 'wp-muted', tx: 'wiring.mcp.noTools' }));
        for (const tl of list) {
          const sel = h('select', { class: 'wp-sel', 'aria-label': t('wiring.mcp.toolRule'), on: { change: async (e) => { await call('mcp.toolPermission', { id: s.id, tool: tl.name, value: e.target.value === 'default' ? null : e.target.value }); tools(s.id); } } },
            ['default', 'allow', 'ask'].map((v) => h('option', { value: v, selected: (s.toolPermissions?.[tl.name] || 'default') === v, text: t(`wiring.mcp.rule.${v}`) })));
          box.append(h('div', { class: 'wp-item' }, h('div', { class: 'wp-grow' }, h('b', { text: tl.title || tl.name }), h('span', { class: 'wp-muted', text: tl.description || '' })),
            h('span', { class: 'hchip', tx: toolModeKey(tl) }), sel));
        }
        card.append(box);
      }
      body.append(card);
    }
  }

  async function tools(id) {
    const r = await call('mcp.tools', { id }, { timeout: 90000 });
    if (r) { S.tools[id] = r.tools || []; const l = await call('mcp.list', {}, { quiet: true }); if (l) S.servers = l.servers || S.servers; paint(); }
  }

  function paintBuiltin() {
    const b = S.builtin;
    const folder = h('input', { class: 'wp-in wp-grow', value: b.folder || '', tp: 'wiring.mcp.folderPh', 'aria-label': t('wiring.mcp.folder') });
    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.mcp.builtin' }), h('p', { class: 'wp-muted', tx: 'wiring.mcp.builtinText' }),
      h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'wiring.mcp.folder' }), folder,
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.save', on: { click: async () => { await call('mcp.builtin.set', { folder: folder.value.trim() || null }); load(); } } })),
      h('label', { class: 'wp-row' }, h('input', { type: 'checkbox', class: 'toggle toggle-primary', checked: !!b.webSearch, on: { change: async (e) => { await call('mcp.builtin.set', { webSearch: e.target.checked }); load(); } } }), h('span', { tx: 'wiring.mcp.web' }))));
  }

  /* ---------- store ---------- */
  async function search(reset) {
    if (reset) { S.items = []; S.total = 0; }
    const r = await call('mcp.store.list', { query: S.q, category: S.cat || undefined, recommended: S.rec || undefined, offset: S.items.length, limit: PAGE }, { quiet: true, timeout: 60000 });
    S.items = [...S.items, ...withInstalled(r?.items || [], S.servers)];
    S.total = r?.total || 0;
    paint();
  }

  function paintStore() {
    const q = h('input', { class: 'wp-in wp-grow', type: 'search', value: S.q, tp: 'wiring.mcp.search', 'aria-label': t('wiring.mcp.search') });
    let timer = null;
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { S.q = q.value.trim(); search(true).then(() => body.querySelector('input[type=search]')?.focus()); }, 300); });
    const cat = h('select', { class: 'wp-sel', 'aria-label': t('wiring.mcp.category'), on: { change: (e) => { S.cat = e.target.value; search(true); } } },
      h('option', { value: '', text: t('wiring.mcp.allCats') }),
      S.cats.map((c) => h('option', { value: c.id, selected: S.cat === c.id, text: `${tr(`wiring.mcp.cat.${c.id}`, c.id)} (${fmtNumber(c.count)})` })));
    const st = S.status;
    body.append(
      h('div', { class: 'wp-row' }, q, cat,
        h('label', { class: 'wp-row' }, h('input', { type: 'checkbox', checked: S.rec, on: { change: (e) => { S.rec = e.target.checked; search(true); } } }), h('span', { tx: 'wiring.mcp.recommended' }))),
      h('div', { class: 'wp-row' },
        h('span', { class: 'wp-muted wp-grow', text: st ? t(st.offline ? 'wiring.mcp.offline' : 'wiring.mcp.count', { n: fmtNumber(st.count || 0) }) : '' }),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.mcp.refresh', on: { click: async () => { S.status = await call('mcp.store.refresh', { force: true }, { timeout: 300000 }); search(true); } } })));
    if (!S.items.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.mcp.noResults' })); return; }
    for (const e of S.items) {
      body.append(h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' },
          h('div', { class: 'wp-row' }, h('b', { text: e.title || e.name }), e.recommended ? h('span', { class: 'hchip hchip-honey', tx: 'wiring.mcp.recommended' }) : null, h('span', { class: 'hchip', text: tr(`wiring.mcp.cat.${e.category}`, e.category || '') })),
          h('span', { class: 'wp-muted', text: e.description || '' })),
        e.installed ? h('span', { class: 'hchip hchip-ok', tx: 'wiring.mcp.installed' })
          : h('button', { type: 'button', class: 'btn btn-xs btn-primary', tx: 'wiring.mcp.install', on: { click: () => startInstall(e.id) } })));
    }
    if (S.items.length < S.total) body.append(h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: t('wiring.mcp.more', { shown: fmtNumber(S.items.length), total: fmtNumber(S.total) }), on: { click: () => search(false) } }));
  }

  async function startInstall(id) {
    const r = await call('mcp.store.get', { id });
    if (!r) return;
    S.install = { ...r, option: firstOption(r.options)?.key || null, raw: {}, permission: 'auto', missing: [] };
    paint();
  }

  function paintInstall() {
    const x = S.install;
    const e = x.entry;
    const opt = x.options.find((o) => o.key === x.option) || null;
    body.append(h('div', { class: 'wp-row' },
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => { S.install = null; paint(); } } }, h('span', { tx: 'wiring.back' })),
      h('h3', { class: 'wp-grow', text: e.title || e.name })));
    body.append(h('p', { class: 'wp-muted', text: e.description || '' }));
    if (e.repository || e.website) body.append(h('p', { class: 'wp-muted', text: e.repository || e.website }));
    if (!x.options.some((o) => o.available)) { body.append(h('p', { class: 'wp-err', text: x.options[0]?.why || t('wiring.mcp.cannot') })); return; }
    body.append(h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'wiring.mcp.how' }),
      h('select', { class: 'wp-sel', on: { change: (ev) => { x.option = ev.target.value; x.raw = {}; paint(); } } },
        x.options.map((o) => h('option', { value: o.key, disabled: !o.available, selected: o.key === x.option, text: o.label })))));
    const form = h('div', { class: 'wp-card' });
    for (const inp of opt?.inputs || []) {
      const id = `wm-in-${inp.key.replace(/[^a-z0-9]/gi, '')}`;
      const field = inp.choices?.length
        ? h('select', { class: 'wp-sel', id, on: { change: (ev) => { x.raw[inp.key] = ev.target.value; } } }, inp.choices.map((c) => h('option', { value: c, text: c, selected: (x.raw[inp.key] ?? inp.default) === c })))
        : h('input', { class: 'wp-in', id, type: inp.secret ? 'password' : 'text', autocomplete: 'off', value: x.raw[inp.key] ?? '', placeholder: inp.placeholder || inp.default || '', on: { input: (ev) => { x.raw[inp.key] = ev.target.value; } } });
      // append() of dom.js skips the empty parts; the native one would write "null"
      append(form, [h('label', { for: id }, h('b', { text: `${inp.label}${inp.required ? ' *' : ''}` })), inp.description ? h('span', { class: 'wp-muted', text: inp.description }) : null, field,
        x.missing.includes(inp.key) ? h('span', { class: 'wp-err', tx: 'wiring.mcp.required' }) : null]);
    }
    if (!(opt?.inputs || []).length) form.append(h('p', { class: 'wp-muted', tx: 'wiring.mcp.noInputs' }));
    form.append(h('p', { class: 'wp-muted', tx: 'wiring.mcp.keysLocal' }));
    body.append(form,
      h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'wiring.mcp.perm' }),
        h('select', { class: 'wp-sel', on: { change: (ev) => { x.permission = ev.target.value; } } }, PERMISSIONS.map((p) => h('option', { value: p, selected: x.permission === p, text: t(`wiring.mcp.perm.${p}`) }))),
        h('span', { class: 'wp-grow' }),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.mcp.install', on: { click: async () => {
          const { values, missing } = installValues(opt?.inputs || [], x.raw);
          x.missing = missing;
          if (missing.length) { paint(); return; }
          const r = await call('mcp.store.install', { id: e.id, option: x.option, values, permission: x.permission }, { timeout: 300000 });
          if (r?.server) { notify({ title: t('wiring.mcp.added', { name: r.server.title || r.server.name }), tone: 'ok' }); S.install = null; S.tab = 'servers'; load(); }
        } } })));
  }

  /* ---------- add by hand ---------- */
  function paintAdd() {
    const f = { type: 'command', permission: 'auto' };
    const err = h('p', { class: 'wp-err' });
    const fields = h('div', { class: 'wp-list' });
    const inp = (key, ph, area) => h(area ? 'textarea' : 'input', { class: area ? 'wp-area' : 'wp-in', tp: ph, 'aria-label': t(ph), rows: area ? 3 : undefined, on: { input: (e) => { f[key] = e.target.value; } } });
    const paintFields = () => {
      clear(fields).append(inp('name', 'wiring.mcp.f.name'));
      if (f.type === 'url') fields.append(inp('url', 'wiring.mcp.f.url'), inp('headers', 'wiring.mcp.f.headers', true));
      else fields.append(inp('command', 'wiring.mcp.f.command'), inp('env', 'wiring.mcp.f.env', true));
    };
    paintFields();
    body.append(h('div', { class: 'wp-card' }, h('p', { class: 'wp-muted', tx: 'wiring.mcp.addText' }),
      h('div', { class: 'wp-row' },
        h('select', { class: 'wp-sel', 'aria-label': t('wiring.mcp.f.type'), on: { change: (e) => { f.type = e.target.value; paintFields(); } } },
          h('option', { value: 'command', text: t('wiring.mcp.f.typeCommand') }), h('option', { value: 'url', text: t('wiring.mcp.f.typeUrl') })),
        h('select', { class: 'wp-sel', 'aria-label': t('wiring.mcp.perm'), on: { change: (e) => { f.permission = e.target.value; } } }, PERMISSIONS.map((p) => h('option', { value: p, text: t(`wiring.mcp.perm.${p}`) })))),
      fields, err,
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.add', on: { click: async () => {
        const r = addData(f);
        if (!r.ok) { err.textContent = t(r.error); return; }
        const s = await call('mcp.add', r.data, { timeout: 60000 });
        if (s?.server) { notify({ title: t('wiring.mcp.added', { name: s.server.title || s.server.name }), tone: 'ok' }); S.tab = 'servers'; load(); }
      } } }))));
  }

  const off = net.on('live', (f) => { if (f.type === 'mcp.server' && S.tab === 'servers' && !S.install) load(); });
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { off(); offL(); });
  load();
}

definePanel({ id: 'mcp', titleKey: 'wiring.mcp.title', icon: 'link', size: [860, 640], build });

/** Opens MCP servers (tab: servers | store | add). */
export const open = (tab) => openPanel('mcp', { tab });

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  initConfirm();
  (globalThis.hivedeskPalette ||= []).push(() => {
    const group = t('wiring.mcp.title');
    return [
      { group, label: t('wiring.mcp.pal.servers'), icon: 'link', run: () => open('servers') },
      { group, label: t('wiring.mcp.pal.store'), icon: 'link', run: () => open('store') },
    ];
  });
  window.hivedeskChat?.addFeatures?.({ mcp: () => open('store') });
  window.hivedeskMcp = { open };
}
