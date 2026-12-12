// "What I learned about you": everything the assistant learned on this computer (src/learn), to view, edit, export
// and erase. Memories (add, edit, remove), the writing style (set by you or learned), the answers you rated, the
// documents of the personal knowledge base (add a file, remove), the switches of what it may learn, a JSON export
// and erase per part or everything. Commands learn.*; live frame learn.changed repaints.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtDateTime } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, call, ask, saveText } from '../js/panel.js';

const SWITCHES = ['memory', 'learnStyle', 'learnFeedback', 'kbSearch'];
const PARTS = ['memory', 'style', 'feedback', 'kb'];

function build(host, ctx) {
  host.classList.add('wp');
  let st = null;
  let tab = 'memory';
  let editing = null;
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const body = h('div', { class: 'wp-list' });
  const intro = h('p', { class: 'wp-muted', tx: 'wiring.learn.intro' });
  host.append(intro, tabs, body);

  async function load() {
    st = await call('learn.state', {}, { quiet: true });
    paint();
  }

  function paint() {
    clear(tabs);
    for (const id of ['memory', 'style', 'feedback', 'kb', 'data']) {
      tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(tab === id), tx: `wiring.learn.tab.${id}`, on: { click: () => { tab = id; paint(); } } }));
    }
    clear(body);
    if (!st) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.learn.unavailable' })); return; }
    ctx.setSub?.(t('wiring.learn.sub', { memories: st.memories.length, docs: st.kb.length }));
    if (tab === 'memory') paintMemory();
    else if (tab === 'style') paintStyle();
    else if (tab === 'feedback') paintFeedback();
    else if (tab === 'kb') paintKb();
    else paintData();
  }

  function paintMemory() {
    const inp = h('input', { class: 'wp-in wp-grow', tp: 'wiring.learn.mem.add', maxlength: 400 });
    const add = async () => {
      const text = inp.value.trim();
      if (!text) return;
      if (await call('learn.memory.add', { text, kind: 'preference' })) { inp.value = ''; load(); }
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    body.append(h('div', { class: 'wp-row' }, inp, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.add', on: { click: add } })));
    if (!st.memories.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.learn.mem.empty' })); return; }
    for (const m of st.memories) {
      if (editing === m.id) {
        const e = h('input', { class: 'wp-in wp-grow', value: m.text, maxlength: 400 });
        const save = async () => { if (await call('learn.memory.update', { id: m.id, text: e.value.trim() })) { editing = null; load(); } };
        e.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') save(); if (ev.key === 'Escape') { editing = null; paint(); } });
        body.append(h('div', { class: 'wp-item' }, e,
          h('button', { type: 'button', class: 'btn btn-xs btn-primary', tx: 'wiring.save', on: { click: save } })));
        setTimeout(() => e.focus(), 0);
        continue;
      }
      body.append(h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' }, h('span', { text: m.text }),
          h('span', { class: 'wp-muted', text: `${t(`wiring.learn.kind.${m.kind}`)} · ${t(m.source === 'chat' ? 'wiring.learn.fromChat' : 'wiring.learn.fromYou')}` })),
        h('button', { type: 'button', class: 'ibtn', ta: 'wiring.edit', title: t('wiring.edit'), on: { click: () => { editing = m.id; paint(); } } }, icon('wand')),
        h('button', { type: 'button', class: 'ibtn', ta: 'wiring.remove', title: t('wiring.remove'), on: { click: async () => { if (await call('learn.memory.remove', { id: m.id })) load(); } } }, icon('x'))));
    }
  }

  function paintStyle() {
    body.append(h('p', { class: 'wp-muted', tx: 'wiring.learn.style.intro' }));
    for (const [k, options] of Object.entries(st.styleOptions || {})) {
      const id = `wl-style-${k}`;
      const sel = h('select', { class: 'wp-sel', id, on: { change: async (e) => { if (await call('learn.style.set', { [k]: e.target.value })) load(); } } },
        options.map((v) => h('option', { value: v, selected: st.style?.[k] === v, text: t(`wiring.learn.style.${k}.${v}`) })));
      const src = st.styleSource?.[k] || 'auto';
      body.append(h('div', { class: 'wp-item' },
        h('label', { class: 'wp-grow', for: id }, h('b', { tx: `wiring.learn.style.${k}` }), h('span', { class: 'wp-muted', tx: `wiring.learn.src.${src}` })), sel));
    }
  }

  function paintFeedback() {
    const s = st.feedbackStats || {};
    body.append(h('p', { class: 'wp-muted', text: t('wiring.learn.fb.stats', { up: s.up || 0, down: s.down || 0, edited: s.edits || 0 }) }));
    if (!st.feedback.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.learn.fb.empty' })); return; }
    for (const f of st.feedback) {
      body.append(h('div', { class: 'wp-item' },
        h('span', { class: `hchip ${f.rating > 0 ? 'hchip-ok' : f.rating < 0 ? 'hchip-bad' : ''}`, tx: f.rating > 0 ? 'wiring.learn.fb.up' : f.rating < 0 ? 'wiring.learn.fb.down' : 'wiring.learn.fb.edited' }),
        h('div', { class: 'wp-grow' }, h('b', { text: f.prompt }), h('span', { class: 'wp-muted', text: f.edited || f.answer }), h('span', { class: 'wp-muted', text: fmtDateTime(f.at) })),
        h('button', { type: 'button', class: 'ibtn', ta: 'wiring.remove', title: t('wiring.remove'), on: { click: async () => { if (await call('learn.feedback.remove', { id: f.id })) load(); } } }, icon('x'))));
    }
  }

  function paintKb() {
    const file = h('input', { type: 'file', hidden: true, accept: '.pdf,.txt,.md,.docx,.html,.htm,.rtf,.csv,.json', on: { change: () => upload(file.files?.[0]) } });
    body.append(h('div', { class: 'wp-row' },
      h('p', { class: 'wp-muted wp-grow', tx: 'wiring.learn.kb.intro' }), file,
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.learn.kb.add', on: { click: () => file.click() } })));
    if (!st.kb.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.learn.kb.empty' })); return; }
    for (const d of st.kb) {
      body.append(h('div', { class: 'wp-item' }, icon(d.kind === 'chat' ? 'chat' : 'words'),
        h('div', { class: 'wp-grow' }, h('b', { text: d.name }), h('span', { class: 'wp-muted', text: `${d.pages ? t('wiring.learn.kb.pages', { n: d.pages }) : t('wiring.learn.kb.chars', { n: d.chars || 0 })} · ${fmtDateTime(d.addedAt)}` })),
        h('button', { type: 'button', class: 'ibtn', ta: 'wiring.remove', title: t('wiring.remove'), on: { click: async () => { if (await call('learn.kb.remove', { id: d.id })) load(); } } }, icon('x'))));
    }
  }

  async function upload(f) {
    if (!f) return;
    try {
      const r = await fetch(net.withToken(`/api/learn/kb/file?name=${encodeURIComponent(f.name)}`), { method: 'POST', body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error?.message || String(r.status));
      notify({ title: t('wiring.learn.kb.added'), body: f.name, tone: 'ok' });
      load();
    } catch (err) { notify({ title: t('wiring.failed'), body: err.message, tone: 'bad' }); }
  }

  function paintData() {
    const sw = h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.learn.switches' }));
    for (const k of SWITCHES) {
      const id = `wl-sw-${k}`;
      sw.append(h('div', { class: 'wp-row' },
        h('label', { class: 'wp-grow', for: id, tx: `wiring.learn.sw.${k}` }),
        h('input', { type: 'checkbox', class: 'toggle toggle-primary', id, checked: st.settings?.[k] !== false, on: { change: async (e) => { if (await call('learn.settings', { [k]: e.target.checked })) load(); } } })));
    }
    const exp = h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.learn.export' }), h('p', { class: 'wp-muted', tx: 'wiring.learn.exportText' }),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: exportAll } }, icon('download'), h('span', { tx: 'wiring.learn.exportBtn' }))));
    const er = h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.learn.erase' }), h('p', { class: 'wp-muted', tx: 'wiring.learn.eraseText' }));
    const row = h('div', { class: 'wp-row' });
    for (const p of PARTS) row.append(h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: `wiring.learn.erase.${p}`, on: { click: () => erase(p) } }));
    row.append(h('button', { type: 'button', class: 'btn btn-xs btn-bad', tx: 'wiring.learn.erase.all', on: { click: () => erase('all') } }));
    er.append(row);
    body.append(sw, exp, er, loraCard());
  }

  // The personal model (LoRA): what this computer can do, the approved examples as JSONL for a trainer, and the
  // way back to the previous model. Filled when learn.lora answers.
  function loraCard() {
    const card = h('div', { class: 'wp-card' }, h('h3', { tx: 'learnlora.title' }), h('p', { class: 'wp-muted', tx: 'learnlora.text' }));
    const status = h('p', { class: 'wp-muted' });
    const row = h('div', { class: 'wp-row' });
    card.append(status, row);
    call('learn.lora', {}, { quiet: true }).then((lo) => {
      if (!lo) { card.hidden = true; return; }
      status.textContent = t(`learnlora.state.${lo.state}`, { n: lo.examples || 0, min: lo.minExamples || 50 });
      const exp = async () => {
        const r = await call('learn.lora.dataset', {});
        if (r) notify({ title: t('learnlora.exported', { n: r.counts.train + r.counts.test }), body: r.dir, tone: 'ok' });
      };
      row.append(h('button', { type: 'button', class: 'btn btn-sm btn-quiet', disabled: !(lo.examples > 0), on: { click: exp } }, icon('download'), h('span', { tx: 'learnlora.export' })));
      if ((lo.adapters || []).length) {
        row.append(h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'learnlora.rollback', on: { click: async () => { if (await call('learn.adapter.rollback', {})) notify({ title: t('learnlora.rolledBack'), tone: 'ok' }); } } }));
      }
    });
    return card;
  }

  async function exportAll() {
    const r = await call('learn.export', {}, { timeout: 60000 });
    if (r) saveText(`hivedesk-learned-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(r, null, 2));
  }

  async function erase(what) {
    const yes = await ask({ title: t('wiring.learn.erase'), text: t(`wiring.learn.eraseAsk.${what}`), yes: t('wiring.learn.eraseYes') });
    if (!yes) return;
    const r = await call('learn.erase', { what });
    if (r) { st = r; paint(); notify({ title: t('wiring.learn.erased'), tone: 'ok' }); }
  }

  const off = net.on('live', (f) => { if (f.type === 'learn.changed') load(); });
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { off(); offL(); });
  load();
}

definePanel({ id: 'learned', titleKey: 'wiring.learn.title', icon: 'user', size: [720, 600], build });

/** Opens the page. */
export const open = () => openPanel('learned');

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [{ group: t('wiring.group'), label: t('wiring.learn.title'), icon: 'user', chat: true, run: open }]);
  window.hivedeskChat?.addFeatures?.({ learned: () => open() });
  window.hivedeskLearn = { open };
}
