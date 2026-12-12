// Second brain: a private timeline of what the person studied, read and chatted about (chats only when they
// opted that chat in), searchable with questions in plain words ("o que eu estudei de bioquimica mes passado?"),
// the topics it found and how they connect, notes of their own, export (Markdown, JSON) and erase. Off until the
// person turns it on. Engine side: brain.* (src/learn/second-brain.js).
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtDate, fmtNumber } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, call, ask, saveText } from '../js/panel.js';

const KINDS = ['study', 'read', 'chat', 'note'];
const KIND_ICON = { study: 'cap', read: 'book', chat: 'chat', note: 'notes' };
const SOURCES = ['study', 'reading', 'chats'];

function build(host, ctx, opts = {}) {
  host.classList.add('wp');
  const S = { tab: ['timeline', 'topics', 'data'].includes(opts.tab) ? opts.tab : 'timeline', st: null, list: null, answer: null, query: '', kind: '', topic: '', graph: null };
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const body = h('div', { class: 'wp-list' });
  host.append(tabs, body);

  async function load() {
    S.st = await call('brain.state', {}, { quiet: true });
    if (S.st?.settings?.enabled) {
      if (S.tab === 'timeline' && !S.answer) S.list = await call('brain.timeline', { kind: S.kind || undefined, topic: S.topic || undefined, limit: 200 }, { quiet: true });
      if (S.tab === 'topics') S.graph = await call('brain.graph', { limit: 40 }, { quiet: true });
    }
    paint();
  }

  function paint() {
    clear(tabs);
    clear(body);
    const on = !!S.st?.settings?.enabled;
    ctx.setSub?.(on ? t('kn.brain.sub', { n: S.st.stats?.entries || 0 }) : '');
    if (!S.st) { body.append(h('div', { class: 'wp-empty', tx: 'kn.brain.unavailable' })); return; }
    if (!on) { paintOff(); return; }
    for (const id of ['timeline', 'topics', 'data']) tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.tab === id), tx: `kn.brain.tab.${id}`, on: { click: () => { S.tab = id; S.answer = null; load(); } } }));
    ({ timeline: paintTimeline, topics: paintTopics, data: paintData })[S.tab]();
  }

  function paintOff() {
    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.brain.offTitle' }), h('p', { tx: 'kn.brain.offText' }), h('p', { class: 'wp-muted', tx: 'kn.brain.private' }),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'kn.brain.turnOn', on: { click: async () => { if (await call('brain.settings', { enabled: true })) load(); } } }))));
  }

  /* ---------- timeline ---------- */
  function paintTimeline() {
    const q = h('input', { class: 'wp-in wp-grow', type: 'search', value: S.query, tp: 'kn.brain.askPh', on: { keydown: (e) => { if (e.key === 'Enter') askBrain(q.value); } } });
    body.append(h('div', { class: 'wp-row' }, q, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => askBrain(q.value) } }, icon('search'), h('span', { tx: 'kn.brain.ask' }))));
    if (S.answer) {
      const a = S.answer;
      body.append(h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => { S.answer = null; S.query = ''; load(); } } }, icon('arrow'), h('span', { tx: 'kn.brain.all' })),
        h('span', { class: 'wp-muted wp-grow', text: t('kn.brain.found', { n: a.total }) })));
      if (a.topics?.length) body.append(chips(a.topics.map((x) => [x.topic, x.count])));
      paintEntries(a.hits || []);
      return;
    }
    const kind = h('select', { class: 'wp-sel', 'aria-label': t('kn.brain.kind'), on: { change: () => { S.kind = kind.value; load(); } } },
      [h('option', { value: '', text: t('kn.brain.k.all') }), ...KINDS.map((k) => h('option', { value: k, text: t(`kn.brain.k.${k}`), selected: S.kind === k }))]);
    body.append(h('div', { class: 'wp-row' }, kind, S.topic ? h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => { S.topic = ''; load(); } } }, h('span', { text: S.topic }), icon('x')) : null));
    paintEntries(S.list?.entries || []);
  }

  function paintEntries(list) {
    if (!list.length) { body.append(h('div', { class: 'wp-empty', tx: 'kn.brain.empty' })); return; }
    let day = '';
    for (const e of list) {
      const d = fmtDate(e.at, { dateStyle: 'full' });
      if (d !== day) { body.append(h('h3', { class: 'wp-muted', text: d })); day = d; }
      body.append(h('div', { class: 'wp-item' }, icon(KIND_ICON[e.kind] || 'notes'),
        h('div', { class: 'wp-grow' }, h('b', { text: e.title }),
          h('span', { class: 'wp-muted', text: `${t(`kn.brain.k.${e.kind}`)}${e.topics?.length ? ` · ${e.topics.join(', ')}` : ''}` }),
          e.text ? h('details', {}, h('summary', { class: 'wp-muted', tx: 'kn.brain.more' }), h('pre', { class: 'wp-pre', text: e.text })) : null),
        h('button', { type: 'button', class: 'ibtn', ta: 'wiring.remove', title: t('wiring.remove'), on: { click: async () => {
          if (await call('brain.remove', { id: e.id })) { if (S.answer) S.answer.hits = S.answer.hits.filter((x) => x.id !== e.id); load(); }
        } } }, icon('trash'))));
    }
  }

  async function askBrain(text) {
    S.query = String(text || '').trim();
    if (!S.query) { S.answer = null; load(); return; }
    S.answer = await call('brain.search', { query: S.query, limit: 30 });
    paint();
  }

  /* ---------- topics ---------- */
  const chips = (pairs) => h('div', { class: 'wp-row' }, ...pairs.map(([topic, n]) => h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => { S.tab = 'timeline'; S.answer = null; S.topic = topic; load(); } } }, h('span', { text: topic }), h('span', { class: 'wp-muted', text: fmtNumber(n) }))));

  function paintTopics() {
    const g = S.graph;
    body.append(h('p', { class: 'wp-muted', tx: 'kn.brain.topicsIntro' }));
    if (!g?.nodes?.length) { body.append(h('div', { class: 'wp-empty', tx: 'kn.brain.empty' })); return; }
    body.append(chips(g.nodes.map((n) => [n.label, n.count])));
    // the strongest connections: topics that come up together
    const links = g.edges.slice(0, 20);
    if (links.length) {
      body.append(h('h3', { tx: 'kn.brain.links' }));
      for (const l of links) body.append(h('div', { class: 'wp-item' }, icon('link'), h('div', { class: 'wp-grow' }, h('b', { text: `${l.a} + ${l.b}` }), h('span', { class: 'wp-muted', text: t('kn.brain.together', { n: l.w }) }))));
    }
  }

  /* ---------- data ---------- */
  function paintData() {
    const s = S.st.settings;
    const box = h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.brain.sources' }));
    for (const k of SOURCES) {
      const cb = h('input', { type: 'checkbox', checked: s[k] !== false, on: { change: async () => { if (await call('brain.settings', { [k === 'reading' ? 'reading' : k]: cb.checked })) load(); } } });
      box.append(h('label', { class: 'wp-row' }, cb, h('span', { tx: `kn.brain.src.${k}` })));
    }
    box.append(h('p', { class: 'wp-muted', tx: 'kn.brain.chatsNote' }));
    body.append(box);

    const title = h('input', { class: 'wp-in', tp: 'kn.brain.noteTitle' });
    const text = h('textarea', { class: 'wp-area', rows: 3, tp: 'kn.brain.noteText' });
    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.brain.addNote' }), title, text,
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.add', on: { click: async () => {
        if (!title.value.trim() && !text.value.trim()) return;
        if (await call('brain.add', { title: title.value.trim(), text: text.value })) { notify({ title: t('kn.brain.kept'), tone: 'ok' }); title.value = ''; text.value = ''; load(); }
      } } }))));

    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.brain.yours' }), h('p', { class: 'wp-muted', tx: 'kn.brain.private' }),
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => exportAs('md') } }, icon('download'), h('span', { tx: 'kn.brain.exportMd' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => exportAs('json') } }, icon('download'), h('span', { tx: 'kn.brain.exportJson' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: eraseAll } }, icon('trash'), h('span', { tx: 'kn.brain.eraseAll' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: async () => { if (await call('brain.settings', { enabled: false })) load(); } } }, h('span', { tx: 'kn.brain.turnOff' })))));
  }

  async function exportAs(format) {
    const labels = { title: t('kn.brain.title'), topics: t('kn.brain.topicsWord'), study: t('kn.brain.k.study'), read: t('kn.brain.k.read'), chat: t('kn.brain.k.chat'), note: t('kn.brain.k.note') };
    const r = await call('brain.export', { format, labels });
    if (r) saveText(r.name, r.text, r.mime);
  }

  async function eraseAll() {
    if (!(await ask({ title: t('kn.brain.eraseAll'), text: t('kn.brain.eraseAsk'), yes: t('kn.brain.eraseYes') }))) return;
    if (await call('brain.erase', { all: true })) { notify({ title: t('kn.brain.erased'), tone: 'ok' }); load(); }
  }

  const off = net.on('live', (f) => { if (f.type === 'brain.changed' && !S.answer) load(); });
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { off(); offL(); });
  load();
}

definePanel({ id: 'brain', titleKey: 'kn.brain.title', icon: 'notes', size: [720, 620], build });

/** Opens the second brain: timeline | topics | data. */
export const open = (tab) => openPanel('brain', { tab });

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('kn.brain.title'), label: t('kn.brain.title'), icon: 'notes', chat: true, run: () => open('timeline') },
    { group: t('kn.brain.title'), label: t('kn.brain.pal.topics'), icon: 'link', chat: true, run: () => open('topics') }
  ]);
  window.hivedeskChat?.addFeatures?.({
    brain: () => open(),
    // a chat the person chose to remember: its messages go to the personal knowledge base (learn.kb.chat), which the
    // second brain reads; forgetting it removes them
    rememberChat: (c) => net.command('learn.kb.chat', c.remember
      ? { chatId: c.id, title: c.title || '', messages: (c.messages || []).map((m) => ({ role: m.role, content: String(m.content || '') })) }
      : { chatId: c.id, on: false }).catch(() => null)
  });
  window.hivedeskBrain = { open };
}
