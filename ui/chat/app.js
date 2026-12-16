// Chat mode: the everyday assistant. A conversation list on the side, the thread in the middle, the composer
// at the bottom. Works on the desktop (the engine backend) and in the Android app (on-device or paired),
// in every UI language. Developer features stay out of here; the desktop shell adds them through `features`.
import { h } from '../js/dom.js';
import { assist, ribbonOrb } from '../js/siri.js';
import { plainError } from '../js/plain-error.js';
import { place as placeFloating } from '../js/position.js';
import { t, locale, onLocale, fmtBytes, fmtKeys } from '../js/i18n.js';
import { renderMarkdown, plainText } from './markdown.js';
import { ic } from './icons.js';
import * as store from './store.js';
import { detectImage, detectVideo, detectFile, detectScreen, detectControl, detectTask, fileName } from './intents.js';
import { detectMusic, detectModel3d, detectGif, detectSvg } from './intents-media.js';
import { createPlayer, isVideoFile } from '../js/widgets/player.js';
import { contentFor, formatsFor } from './export.js';
import { createEffortPicker, defaultEffort, isCycleKey, thinkView, statsLine, debugOn } from './effort-picker.js';
import { createModelChip } from './model-chip.js';
import { tipsCard } from './tips.js';
import { createStreamRenderer } from './stream-render.js';
import { normalizeEffort } from './effort.js';
import { mountPower } from './power.js';
import { briefView, worldView } from './understand-view.js';

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|css|js|mjs|ts|tsx|jsx|py|java|c|cc|cpp|h|cs|go|rs|rb|php|sh|ps1|sql|yml|yaml|toml|ini|log|srt|vtt|tex)$/i;
const DOC_EXT = /\.(pdf|docx|pptx|xlsx|odt|odp|ods|epub|rtf)$/i;
const IMG_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
const MAX_ATTACH = 60 * 1024 * 1024;

/** Tools of the composer menu. `task` sets the assistant's focus; `action` calls a feature of the shell; `dev` tools
 * show only for the profiles that program (like the code group). */
const TOOLS = [
  // the chat's power features (ui/chat/power.js)
  { group: 'power', items: [
    { id: 'research', icon: 'search', action: 'research' },
    { id: 'compare', icon: 'compare', action: 'compare' },
    { id: 'interactive', icon: 'chart', action: 'interactive' },
    { id: 'canvas', icon: 'canvas', action: 'canvasOpen' },
    { id: 'reminders', icon: 'clock', action: 'reminders' },
    { id: 'agents', icon: 'people', action: 'agents' },
    { id: 'chirp', icon: 'people', action: 'chirp' },
    { id: 'shareChat', icon: 'share', action: 'shareChat' },
    { id: 'quickAsk', icon: 'spark', action: 'quickAsk' },
  ] },
  { group: 'study', items: [
    { id: 'explain', icon: 'book', task: 'explain' },
    { id: 'summarize', icon: 'file', task: 'summarize' },
    { id: 'quiz', icon: 'check', task: 'quiz' },
    { id: 'flashcards', icon: 'copy', task: 'flashcards' },
    { id: 'solve', icon: 'spark', task: 'solve' },
    { id: 'paper', icon: 'pen', action: 'paper' },
    { id: 'redacao', icon: 'edit', task: 'redacao' },
    { id: 'planner', icon: 'tools', task: 'planner' },
    { id: 'slides', icon: 'screen', task: 'slides' },
    { id: 'references', icon: 'book', task: 'references' },
    { id: 'citations', icon: 'book', action: 'citations' },
    { id: 'areas', icon: 'book', action: 'areas' },
    { id: 'review', icon: 'check', action: 'studyReview' },
    { id: 'notes', icon: 'mic', action: 'notes' },
    { id: 'wowCourse', icon: 'video', action: 'wowCourse' },
    { id: 'wowPodcast', icon: 'speaker', action: 'wowPodcast' },
    { id: 'abExam', icon: 'book', action: 'abExam' },
    { id: 'abNotebook', icon: 'pen', action: 'abNotebook' },
  ] },
  { group: 'write', items: [
    { id: 'formal', icon: 'pen', task: 'formal' },
    { id: 'translate', icon: 'globe', task: 'translate' },
    { id: 'essay', icon: 'file', task: 'essay' },
  ] },
  { group: 'create', items: [
    { id: 'image', icon: 'image', action: 'image' },
    { id: 'editor', icon: 'edit', action: 'editor' },
    { id: 'docs', icon: 'file', action: 'docs' },
    { id: 'video', icon: 'video', action: 'video' },
    { id: 'music', icon: 'music', action: 'music' },
    { id: 'model3d', icon: 'cube', action: 'model3d' },
    { id: 'videostudio', icon: 'video', action: 'videoStudio' },
    { id: 'gifstudio', icon: 'video', action: 'gifStudio' },
    { id: 'svgstudio', icon: 'pen', action: 'svgStudio' },
    { id: 'wowSketch', icon: 'pen', action: 'wowSketch' },
    { id: 'abGame', icon: 'spark', action: 'abGame' },
  ] },
  { group: 'screen', items: [
    { id: 'screenshot', icon: 'screen', action: 'screenshot' },
    { id: 'record', icon: 'video', action: 'record' },
    { id: 'live', icon: 'live', action: 'live' },
    { id: 'control', icon: 'spark', action: 'control' },
    { id: 'phoneControl', icon: 'phone', action: 'phoneControl' },
    { id: 'wowCamera', icon: 'image', action: 'wowCamera' },
    { id: 'wowTimeMachine', icon: 'clock', action: 'wowTimeMachine' },
    { id: 'abTeach', icon: 'screen', action: 'abTeach' },
    { id: 'abPhone', icon: 'phone', action: 'abPhone' },
  ] },
  { group: 'assist', items: [
    { id: 'talk', icon: 'speaker', action: 'talk' },
    { id: 'learned', icon: 'pin', action: 'learned' },
    { id: 'groups', icon: 'people', action: 'groups' },
    { id: 'knowledge', icon: 'book', action: 'knowledge' },
    { id: 'brain', icon: 'search', action: 'brain' },
    { id: 'captions', icon: 'globe', action: 'captions' },
    { id: 'browser', icon: 'globe', action: 'browser', dev: true },
    { id: 'matrix', icon: 'spark', action: 'matrix', dev: true },
    { id: 'mcp', icon: 'tools', action: 'mcp', dev: true },
    { id: 'wowVoice', icon: 'mic', action: 'wowVoice' },
    { id: 'wowAvatar', icon: 'live', action: 'wowAvatar' },
    { id: 'wowAirplane', icon: 'gauge', action: 'wowAirplane' },
    { id: 'abOvernight', icon: 'clock', action: 'abOvernight' },
    { id: 'abDebate', icon: 'people', action: 'abDebate' },
    { id: 'abNightly', icon: 'gauge', action: 'abNightly' },
  ] },
  { group: 'code', items: [{ id: 'code', icon: 'code', task: 'code' }, { id: 'abSiteApp', icon: 'code', action: 'abSiteApp', dev: true }] },
];

const STARTERS = {
  everyday: ['meals', 'email', 'explain', 'trip'],
  study: ['summarize', 'flashcards', 'solve', 'paper'],
  dev: ['landing', 'error', 'script', 'explainCode'],
  all: ['summarize', 'email', 'solve', 'landing'],
};

/**
 * @param {{ root: HTMLElement, backend: import('./types.js').Backend, mode?: 'desktop'|'mobile', devFeatures?: boolean,
 *   profile?: () => string, features?: Record<string, Function>, status?: () => { ready: boolean, label: string, detail?: string, action?: { label: string, run: Function }, progress?: number|null },
 *   onStatus?: (fn: Function) => () => void, highlight?: (code: string, lang: string) => string, speak?: (text: string) => void }} o
 */
export function mountChat(o) {
  const features = o.features || {};
  const profile = () => (o.profile ? o.profile() : 'all');
  const S = { convs: [], cur: null, busy: false, ctrl: null, task: null, attach: [], query: '', sideOpen: o.mode !== 'mobile', effort: defaultEffort(), control: null };
  try { const v = localStorage.getItem('hivedesk.chat.side'); if (v && o.mode !== 'mobile') S.sideOpen = v !== '0'; } catch {}

  /* ---------- layout ---------- */
  const list = h('nav', { class: 'cx-list', ta: 'cx.side.list' });
  const search = h('input', { class: 'cx-search', type: 'search', tp: 'cx.side.search', ta: 'cx.side.search', on: { input: () => { S.query = search.value; paintList(); } } });
  const side = h('aside', { class: 'cx-side' },
    h('div', { class: 'cx-side-top' },
      h('button', { type: 'button', class: 'cx-new', on: { click: () => newChat() } }, ic('plus'), h('span', { tx: 'cx.new' }), h('kbd', { text: fmtKeys('Ctrl Shift O').join(' ') })),
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.side.hide', on: { click: () => toggleSide(false) } }, ic('side'))),
    h('label', { class: 'cx-search-wrap' }, ic('search'), search),
    list,
    h('div', { class: 'cx-side-foot' }, h('span', { class: 'cx-privacy', tx: 'cx.privacy' })));
  const titleEl = h('h1', { class: 'cx-title' });
  const statusEl = h('div', { class: 'cx-status', role: 'status' });
  const head = h('header', { class: 'cx-head' },
    h('button', { type: 'button', class: 'cx-ib cx-side-btn', ta: 'cx.side.show', on: { click: () => toggleSide() } }, ic('side')),
    titleEl, statusEl);
  const thread = h('div', { class: 'cx-thread', role: 'log', 'aria-live': 'polite' });
  const scroller = h('div', { class: 'cx-scroll' }, thread);
  const jump = h('button', { type: 'button', class: 'cx-jump', hidden: true, ta: 'cx.jump', on: { click: () => toBottom(true) } }, ic('down'));

  const input = h('textarea', { class: 'cx-input', rows: 1, tp: 'cx.placeholder', 'aria-label': t('cx.placeholder') });
  const chips = h('div', { class: 'cx-chips' });
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, on: { change: () => { addFiles([...fileIn.files]); fileIn.value = ''; } } });
  const sendBtn = h('button', { type: 'button', class: 'cx-send', ta: 'cx.send', on: { click: () => (S.busy ? stop() : send()) } }, ic('send'));
  const micBtn = features.dictate ? h('button', { type: 'button', class: 'cx-ib', ta: 'cx.mic', on: { click: () => dictate() } }, ic('mic')) : null;
  const toolBtn = h('button', { type: 'button', class: 'cx-tool-btn', 'aria-haspopup': 'menu', on: { click: (e) => openTools(e.currentTarget) } }, ic('tools'), h('span', { tx: 'cx.tools' }));
  // The thinking effort: per conversation, new chats start with the last one picked (Auto at first).
  const effort = createEffortPicker({
    get: () => normalizeEffort(S.cur?.effort || S.effort),
    set: (e) => { S.effort = e; if (S.cur) { S.cur.effort = e; if (S.cur.messages.length) save(); } },
    popup: (anchor, content, dir) => popup(anchor, content, dir),
    close: () => closeMenu(),
    onDebug: () => paintThread()
  });
  // The model chip (desktop engine only): which model answers, the installed ones and Manage models.
  const modelChip = createModelChip({ backend: o.backend, popup: (anchor, content, dir) => popup(anchor, content, dir), close: () => closeMenu(), manage: features.model, toast: (s) => toast(s) });
  const composer = h('form', { class: 'cx-composer', on: { submit: (e) => { e.preventDefault(); send(); } } },
    chips,
    input,
    h('div', { class: 'cx-row' },
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.attach', on: { click: () => fileIn.click() } }, ic('clip')),
      toolBtn,
      o.backend.kind === 'engine' || o.backend.effort ? effort.el : null,
      modelChip.el,
      h('span', { class: 'cx-grow' }),
      micBtn,
      sendBtn),
    fileIn);
  const foot = h('div', { class: 'cx-foot' }, composer, h('p', { class: 'cx-note', tx: 'cx.note' }));
  const main = h('section', { class: 'cx-main' }, head, scroller, jump, foot);
  const el = h('div', { class: `cx cx-${o.mode || 'desktop'}` }, side, main, h('div', { class: 'cx-scrim', on: { click: () => toggleSide(false) } }));
  o.root.append(el);
  el.dataset.side = S.sideOpen ? 'open' : 'closed';
  // Projects, assistants, branches, canvas, live results, research, reminders, compare, quick ask, share, read
  // aloud and voice notes (ui/chat/power.js) through a few hooks below.
  const P = mountPower({ el, side, input, micBtn, backend: o.backend, features, mode: o.mode, S, toast, menu, popup, closeMenu, confirmBox, paintList, paintThread, paintChips, reload, send, save, ensureConv, newChat, openConv, answerWith, setBusy, autosize, toBottom, api: () => api, history: () => historyOf(S.cur) });
  list.before(P.sideEl);

  /* ---------- side list ---------- */
  function toggleSide(force) {
    S.sideOpen = typeof force === 'boolean' ? force : !S.sideOpen;
    el.dataset.side = S.sideOpen ? 'open' : 'closed';
    if (o.mode !== 'mobile') { try { localStorage.setItem('hivedesk.chat.side', S.sideOpen ? '1' : '0'); } catch {} }
  }

  function paintList() {
    const items = store.search(P.filter(S.convs), S.query);
    list.replaceChildren();
    const scopeHead = P.scopeHead();
    if (scopeHead) list.append(scopeHead);
    if (!items.length) {
      list.append(h('p', { class: 'cx-list-empty', tx: S.query ? 'cx.side.noMatch' : 'cx.side.empty' }));
      return;
    }
    let group = null;
    for (const c of items) {
      const g = c.pinned ? 'pinned' : store.groupOf(c.updated);
      if (g !== group) { group = g; list.append(h('div', { class: 'cx-group', tx: `cx.group.${g}` })); }
      const row = h('div', { class: `cx-item${S.cur?.id === c.id ? ' on' : ''}` },
        h('button', { type: 'button', class: 'cx-item-b', text: c.title || t('cx.untitled'), title: c.title || '', on: { click: () => openConv(c.id) } }),
        h('button', { type: 'button', class: 'cx-ib cx-item-m', ta: 'cx.item.menu', 'aria-haspopup': 'menu', on: { click: (e) => itemMenu(e.currentTarget, c) } }, ic('more')));
      P.row(row, c);
      list.append(row);
    }
  }

  function itemMenu(anchor, c) {
    menu(anchor, [
      { label: t('cx.item.rename'), icon: 'edit', run: () => rename(c) },
      { label: t(c.pinned ? 'cx.item.unpin' : 'cx.item.pin'), icon: 'pin', run: async () => { c.pinned = !c.pinned; await store.put(c); await reload(); } },
      ...P.itemMenu(c),
      // opt this chat in (or out) of the personal knowledge base and the second brain (ui/brain)
      features.rememberChat ? { label: t(c.remember ? 'kn.brain.forget' : 'kn.brain.remember'), icon: 'book', run: async () => { c.remember = !c.remember; await store.put(c); await features.rememberChat(c); await reload(); } } : null,
      { label: t('cx.item.delete'), icon: 'trash', danger: true, run: () => del(c) },
    ].filter(Boolean));
  }

  async function rename(c) {
    const row = [...list.querySelectorAll('.cx-item')].find((r) => r.querySelector('.cx-item-b')?.textContent === (c.title || t('cx.untitled')));
    const field = h('input', { class: 'cx-rename', value: c.title || '', 'aria-label': t('cx.item.rename') });
    const done = async (save) => {
      if (save && field.value.trim()) { c.title = field.value.trim().slice(0, 80); c.titled = true; await store.put(c); if (S.cur?.id === c.id) { S.cur.title = c.title; paintTitle(); } }
      await reload();
    };
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
    field.addEventListener('blur', () => done(true), { once: true });
    if (row) { row.replaceChildren(field); field.focus(); field.select(); }
  }

  async function del(c) {
    if (!(await confirmBox(t('cx.delete.title'), t('cx.delete.text', { title: c.title || t('cx.untitled') }), t('cx.delete.yes')))) return;
    await store.remove(c.id);
    if (S.cur?.id === c.id) S.cur = null;
    await reload();
    paintThread();
  }

  async function reload() {
    S.convs = await store.list();
    paintList();
  }

  /* ---------- conversations ---------- */
  function newChat() {
    if (S.busy) stop();
    S.cur = null;
    S.task = null;
    S.attach = [];
    S.effort = defaultEffort();
    effort.paint();
    paintChips();
    paintThread();
    paintList();
    if (o.mode === 'mobile') toggleSide(false);
    input.focus();
  }

  async function openConv(id) {
    if (S.busy) stop();
    S.cur = await store.get(id);
    S.task = S.cur?.task && S.cur.task !== 'chat' ? S.cur.task : null;
    if (S.cur?.effort) S.effort = normalizeEffort(S.cur.effort);
    effort.paint();
    paintChips();
    paintThread();
    paintList();
    if (o.mode === 'mobile') toggleSide(false);
    toBottom(true);
    input.focus();
  }

  function ensureConv(firstText) {
    if (S.cur) return S.cur;
    const now = Date.now();
    S.cur = { id: store.newId(), title: '', titled: false, task: S.task || 'chat', effort: normalizeEffort(S.effort), created: now, updated: now, messages: [] };
    S.cur.title = firstText.replace(/\s+/g, ' ').slice(0, 60);
    P.onNewConv(S.cur);
    return S.cur;
  }

  /* ---------- thread ---------- */
  function paintTitle() {
    titleEl.textContent = S.cur?.title || t('cx.newTitle');
  }

  function paintThread() {
    paintTitle();
    thread.replaceChildren();
    if (!S.cur || !S.cur.messages.length) { thread.append(emptyState()); return; }
    // The answer being written keeps its live node: a repaint meanwhile (language, effort, a feature message)
    // must not leave the stream writing into a detached copy.
    S.cur.messages.forEach((m, i) => thread.append(S.live?.msg === m ? S.live.node : msgEl(m, i)));
  }

  function emptyState() {
    const own = P.empty();
    if (own) return own;
    const p = profile();
    // Without developer features (the Android app, Chat mode only) the coding starters give way to everyday ones.
    const keys = (STARTERS[p] || STARTERS.all).map((k) => (o.devFeatures === false && STARTERS.dev.includes(k) ? 'explain' : k));
    const cards = [...new Set(keys)].map((k) => h('button', { type: 'button', class: 'cx-card', on: { click: () => starter(k) } },
      h('span', { class: 'cx-card-t', tx: `cx.start.${k}.title` }), h('span', { class: 'cx-card-d', tx: `cx.start.${k}.text` })));
    return h('div', { class: 'cx-empty' },
      h('div', { class: 'cx-mark cx-mark-orb' }, ribbonOrb({ size: 72, state: 'calm' })),
      h('h2', { class: 'cx-hello', tx: p === 'study' ? 'cx.hello.study' : 'cx.hello' }),
      h('div', { class: 'cx-cards' }, cards),
      features.areas ? h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-areas', on: { click: () => features.areas() } }, ic('book'), h('span', { tx: 'kits.home' })) : null,
      features.routineExamples ? features.routineExamples() : null,
      tipsCard({ mode: o.mode }));
  }

  function starter(k) {
    const tool = TOOLS.flatMap((g) => g.items).find((x) => x.id === k);
    if (tool) { pickTool(tool); return; }
    input.value = t(`cx.start.${k}.prompt`);
    autosize();
    input.focus();
  }

  function msgEl(m, i) {
    const isUser = m.role === 'user';
    const body = h('div', { class: 'cx-body' });
    if (isUser) body.append(h('div', { class: 'cx-bubble', text: m.content }));
    else body.innerHTML = renderMarkdown(m.content || '', { highlight: o.highlight, copyLabel: t('cx.copy'), streaming: m.streaming });
    const extras = h('div', { class: 'cx-extras' });
    for (const a of m.attachments || []) extras.append(h('span', { class: 'cx-att' }, ic(IMG_EXT.test(a.name) ? 'image' : 'file'), h('span', { text: a.name })));
    for (const f of m.files || []) extras.append(fileChip(f));
    for (const im of m.images || []) extras.append(imageEl(im));
    const think = !isUser && (m.thought || m.thinking) ? thinkView(m).el : null;
    const pre = understandEl(m, i);
    const node = h('article', { class: `cx-msg ${isUser ? 'cx-u' : 'cx-a'}${m.error ? ' cx-err' : ''}`, dataset: { i: String(i) } }, extras.childNodes.length && isUser ? extras : null, think, isUser ? null : pre, body, isUser ? pre : null, !isUser && extras.childNodes.length ? extras : null);
    if (m.error) node.append(errorBox(m.error));
    if (!isUser && m.stats && debugOn()) node.append(h('div', { class: 'cx-stats', text: statsLine(m.stats) }));
    P.decorate(node, m, i, body);
    if (m.streaming) node.append(h('div', { class: 'cx-typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
    else node.append(actions(m, i, body));
    return node;
  }

  /** The brief of a short or sloppy request and the live data cards of an answer (ui/chat/understand-view.js). */
  function understandEl(m, i) {
    const last = S.cur && i === S.cur.messages.length - 1;
    const kids = [
      m.brief ? briefView(m.brief, { fixes: m.briefFixes, onApply: m.role === 'assistant' && last ? (b) => regenerate({ brief: b }) : undefined }) : null,
      m.world?.length ? worldView(m.world, { onSettings: features.worldSettings }) : null
    ].filter(Boolean);
    return kids.length ? h('div', { class: 'cx-pre' }, kids) : null;
  }

  /** The brief of a request a feature runs (video, computer control), from the engine (assist.understand). */
  async function understandFor(text, mode) {
    if (!o.backend.understand) return null;
    return o.backend.understand({ text, mode, lang: locale() }).catch(() => null);
  }

  function actions(m, i, body) {
    const last = i === S.cur.messages.length - 1;
    const row = h('div', { class: 'cx-acts' });
    const btn = (icon, key, run) => h('button', { type: 'button', class: 'cx-ib cx-act', ta: key, title: t(key), on: { click: run } }, ic(icon));
    if (m.role === 'user') {
      row.append(btn('copy', 'cx.copy', () => copyText(m.content)));
      // editing any question makes a new version; the arrows go back to the old one (ui/chat/branches.js)
      if (!S.busy) row.append(btn('edit', 'cx.edit', () => P.edit(i)));
      P.actions(row, m, i, body);
      return row;
    }
    if (!m.content) return row;
    row.append(btn('copy', 'cx.copy', () => copyText(m.content)));
    if (last && !S.busy) row.append(btn('retry', 'cx.regenerate', () => regenerate()));
    // read aloud with highlighted words, open in the side canvas
    P.actions(row, m, i, body);
    row.append(h('button', { type: 'button', class: 'cx-ib cx-act cx-export', 'aria-haspopup': 'menu', title: t('cx.export'), on: { click: (e) => exportMenu(e.currentTarget, m) } }, ic('download'), h('span', { tx: 'cx.export' })));
    if (m.stopped) row.append(h('span', { class: 'cx-flag', tx: 'cx.stopped' }));
    if (m.truncated) row.append(h('button', { type: 'button', class: 'cx-flag cx-flag-b', tx: 'cx.continue', on: { click: () => { input.value = t('cx.continuePrompt'); send(); } } }));
    return row;
  }

  function lastUserIndex() {
    for (let i = S.cur.messages.length - 1; i >= 0; i--) if (S.cur.messages[i].role === 'user') return i;
    return -1;
  }

  function errorBox(err) {
    const key = { no_model: 'cx.err.noModel', model_failed: 'cx.err.failed', offline: 'cx.err.offline', timeout: 'cx.err.timeout', no_memory: 'cx.err.memory' }[err.code] || 'cx.err.generic';
    // never raw engine text up front: a plain sentence, and the technical line folded under Details
    const plain = key === 'cx.err.generic' ? plainError(err.message) : null;
    const detail = String(err.message || '').trim();
    // the phone backend's errors are already plain words ('android', 'android_setup' when a setup step helps)
    const own = (err.code === 'android' || err.code === 'android_setup') && detail;
    const box = h('div', { class: 'cx-errbox', role: 'alert' }, ic('warn'), h('div', {}, own ? h('p', { text: detail }) : h('p', { tx: plain?.key || key }),
      detail && !own && key === 'cx.err.generic' ? h('details', { class: 'cx-errdetail' }, h('summary', { tx: 'plainerr.details' }), h('p', { text: detail })) : null));
    const row = h('div', { class: 'cx-errrow' }, h('button', { type: 'button', class: 'cx-btn', tx: 'cx.retry', on: { click: () => regenerate() } }));
    if ((err.code === 'no_model' || err.code === 'android_setup') && features.model) row.append(h('button', { type: 'button', class: 'cx-btn cx-btn-q', tx: 'cx.err.setup', on: { click: () => features.model() } }));
    box.append(row);
    return box;
  }

  /** "Send to the phone" (desktop) or "Send to the computer" (phone) under a file or a picture, when paired (features.sendTo). */
  function withSend(el, item) {
    if (!features.sendTo || !(item.blob || item.url || item.dataUrl)) return el;
    const label = features.sendLabel?.() || '';
    return h('div', { class: 'cx-sendwrap' }, el,
      h('button', { type: 'button', class: 'cx-btn cx-btn-s cx-sendto', title: label, on: { click: () => features.sendTo(item) } }, ic('send'), h('span', { text: label })));
  }

  function fileChip(f) {
    if (isVideoFile(f) && (f.url || f.blob)) return withSend(createPlayer({ src: f.url || URL.createObjectURL(f.blob), title: f.name, download: f.url || null, compact: true }).el, { kind: 'file', name: f.name, mime: f.mime, blob: f.blob, url: f.url });
    if (features.fileCard) { try { return withSend(features.fileCard(f), { kind: 'file', name: f.name, mime: f.mime, blob: f.blob, url: f.url }); } catch { /* the plain chip below */ } }
    const a = h('a', { class: 'cx-file', href: f.url || (f.blob ? URL.createObjectURL(f.blob) : '#'), download: f.name }, ic('file'), h('span', { class: 'cx-file-n', text: f.name }), f.bytes ? h('span', { class: 'cx-file-s', text: fmtBytes(f.bytes) }) : null, ic('download'));
    return withSend(a, { kind: 'file', name: f.name, mime: f.mime, blob: f.blob, url: f.url });
  }

  function imageEl(im) {
    const item = { kind: 'image', name: im.name || `hivedesk-${Date.now()}.png`, url: im.url, dataUrl: im.dataUrl };
    if (features.imageCard) { try { return withSend(features.imageCard(im, api), item); } catch { /* the plain image below */ } }
    return withSend(h('img', { class: 'cx-img', src: im.url || im.dataUrl, alt: im.prompt || '', loading: 'lazy' }), item);
  }

  /* ---------- scrolling ---------- */
  let stick = true;
  scroller.addEventListener('scroll', () => {
    const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    stick = gap < 80;
    jump.hidden = stick;
  });
  function toBottom(force) {
    if (force || stick) requestAnimationFrame(() => { scroller.scrollTop = scroller.scrollHeight; });
  }

  /* ---------- composer ---------- */
  function autosize() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 240)}px`;
    sendBtn.disabled = !S.busy && !input.value.trim() && !S.attach.length;
  }
  input.addEventListener('input', autosize);
  // While the person types a follow up, the engine puts the conversation so far into the model's cache.
  let warmTimer = 0;
  let warmedAt = '';
  input.addEventListener('input', () => {
    if (!o.backend.warm || !S.cur?.messages.length || S.busy) return;
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => {
      const key = `${S.cur?.id}:${S.cur?.messages.length}`;
      if (!S.cur || S.busy || key === warmedAt) return;
      warmedAt = key;
      const history = S.cur.messages.filter((m) => !m.error && (m.role === 'user' || m.content)).map((m) => ({ role: m.role, content: m.role === 'user' ? modelContent(m) : m.content }));
      o.backend.warm({ messages: history, task: S.cur.task !== 'chat' ? S.cur.task : undefined, lang: locale(), profile: profile(), convId: S.cur.id });
    }, 900);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && o.mode !== 'mobile') { e.preventDefault(); if (!S.busy) send(); }
    else if (e.key === 'Escape' && S.busy) { e.preventDefault(); stop(); }
    else if (e.key === 'ArrowUp' && !input.value && S.cur && !S.busy) { e.preventDefault(); editLast(); }
  });
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); el.classList.add('cx-drop'); } });
  el.addEventListener('dragleave', (e) => { if (e.target === el || !el.contains(e.relatedTarget)) el.classList.remove('cx-drop'); });
  el.addEventListener('drop', (e) => { el.classList.remove('cx-drop'); if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });

  function paintChips() {
    chips.replaceChildren(...P.chips());
    const kit = features.kitChip?.();
    if (kit) {
      chips.append(h('span', { class: 'cx-chip cx-chip-task' }, ic('book'), h('button', { type: 'button', class: 'cx-chip-n', text: kit.label, on: { click: () => kit.open() } }),
        h('button', { type: 'button', class: 'cx-chip-x', ta: 'kits.leave', on: { click: () => { kit.clear(); paintChips(); } } }, ic('x'))));
    }
    if (S.task) {
      const tool = TOOLS.flatMap((g) => g.items).find((x) => x.task === S.task);
      chips.append(h('span', { class: 'cx-chip cx-chip-task' }, ic(tool?.icon || 'spark'), h('span', { tx: `cx.tool.${tool?.id || S.task}` }),
        h('button', { type: 'button', class: 'cx-chip-x', ta: 'cx.remove', on: { click: () => { S.task = null; paintChips(); } } }, ic('x'))));
    }
    for (const a of S.attach) {
      chips.append(h('span', { class: `cx-chip${a.error ? ' cx-chip-err' : ''}` }, a.preview ? h('img', { src: a.preview, alt: '' }) : ic(a.kind === 'image' ? 'image' : 'file'),
        h('span', { class: 'cx-chip-n', text: a.name }),
        h('span', { class: 'cx-chip-s', text: a.loading ? t('cx.reading') : a.error ? t('cx.attachFailed') : a.pages ? t('cx.pages', { count: a.pages }) : fmtBytes(a.size || 0) }),
        h('button', { type: 'button', class: 'cx-chip-x', ta: 'cx.remove', on: { click: () => { S.attach = S.attach.filter((x) => x !== a); paintChips(); autosize(); } } }, ic('x'))));
    }
    chips.hidden = !chips.childNodes.length;
  }

  async function addFiles(files) {
    for (const f of files) {
      if (f.size > MAX_ATTACH) { toast(t('cx.tooBig', { name: f.name })); continue; }
      const a = { name: f.name, size: f.size, kind: IMG_EXT.test(f.name) || f.type.startsWith('image/') ? 'image' : 'doc', loading: true, text: '', file: f };
      S.attach.push(a);
      paintChips();
      try {
        if (a.kind === 'image') {
          a.dataUrl = await readAs(f, 'dataURL');
          a.preview = a.dataUrl;
        } else if (TEXT_EXT.test(f.name) || f.type.startsWith('text/')) {
          a.text = await readAs(f, 'text');
        } else if (DOC_EXT.test(f.name) && o.backend.extract) {
          const r = await o.backend.extract(f);
          a.text = r.text || '';
          a.pages = r.pages;
          if (!a.text.trim()) throw Object.assign(new Error('no text'), { code: r.kind === 'pdf' ? 'no_text' : 'empty' });
        } else {
          a.text = await readAs(f, 'text');
          if (/\u0000/.test(a.text.slice(0, 2000))) throw Object.assign(new Error('binary'), { code: 'unsupported' });
        }
      } catch (err) {
        a.error = err.code || 'failed';
        toast(t(err.code === 'no_text' ? 'cx.attach.noText' : err.code === 'unsupported' ? 'cx.attach.unsupported' : 'cx.attach.failed', { name: f.name }));
      }
      a.loading = false;
      paintChips();
      autosize();
    }
  }

  /* ---------- tools ---------- */
  function openTools(anchor) {
    const dev = o.devFeatures !== false;
    const groups = TOOLS.map((g) => ({ ...g, items: g.items.filter((x) => (x.task || features[x.action]) && (!x.dev || dev)) })).filter((g) => g.items.length && (g.group !== 'code' || dev));
    const box = h('div', { class: 'cx-tools', role: 'menu' });
    for (const g of groups) {
      box.append(h('div', { class: 'cx-tools-g', tx: `cx.group.tools.${g.group}` }));
      const grid = h('div', { class: 'cx-tools-grid' });
      for (const x of g.items) {
        grid.append(h('button', { type: 'button', role: 'menuitem', class: `cx-tool${S.task && S.task === x.task ? ' on' : ''}`, on: { click: () => { closeMenu(); pickTool(x); } } },
          ic(x.icon), h('span', { class: 'cx-tool-t', tx: `cx.tool.${x.id}` }), h('span', { class: 'cx-tool-d', tx: `cx.tool.${x.id}.d` })));
      }
      box.append(grid);
    }
    popup(anchor, box, 'up');
  }

  function pickTool(x) {
    if (x.task) {
      S.task = x.task;
      paintChips();
      if (!input.value.trim()) { input.placeholder = t(`cx.tool.${x.id}.ph`); }
      input.focus();
      return;
    }
    const run = features[x.action];
    if (!run) return;
    run({ text: input.value.trim(), chat: api });
  }

  /* ---------- sending ---------- */
  function modelContent(m) {
    let s = m.content;
    for (const a of m.attachments || []) {
      if (a.text) s += `\n\n<file name="${a.name}">\n${a.text}\n</file>`;
    }
    return s;
  }

  async function send(textArg) {
    if (S.busy) return;
    const text = (textArg ?? input.value).trim();
    const ready = S.attach.filter((a) => !a.loading && !a.error);
    if (!text && !ready.length) return;
    if (S.attach.some((a) => a.loading)) { toast(t('cx.waitAttach')); return; }
    input.value = '';
    input.placeholder = t('cx.placeholder');
    autosize();
    // The GIF and SVG studios: "faz um gif disso" (an attached video or the chat's last video), "cria um icone svg de casa".
    const gifAsk = text && features.gif ? detectGif(text) : null;
    const svgAsk = text && !gifAsk && features.svg ? detectSvg(text) : null;
    if (gifAsk || svgAsk) {
      const files = S.attach.filter((a) => a.file).map((a) => a.file);
      const pics = ready.filter((a) => a.kind === 'image').map((a) => ({ name: a.name, dataUrl: a.dataUrl }));
      remember(text);
      if (S.attach.length) { S.attach = []; paintChips(); }
      if (gifAsk) features.gif({ ...gifAsk, files, chat: api }); else features.svg({ ...svgAsk, images: pics, chat: api });
      return;
    }
    // A feature may take the message first: a change to the last picture ("now make the background blue"), or a
    // new picture of the person or product in the attached photos.
    if (features.route && text) {
      const pics = ready.filter((a) => a.kind === 'image').map((a) => ({ name: a.name, dataUrl: a.dataUrl }));
      if (await Promise.resolve(features.route({ text, images: pics, chat: api })).catch(() => false)) {
        if (ready.length) { S.attach = []; paintChips(); }
        return;
      }
    }
    // Research and compare modes, and "remind me ..." sentences.
    if (text && await P.intercept(text, ready)) { if (ready.length) { S.attach = []; paintChips(); } return; }
    // Requests that go to a feature instead of a text answer.
    if (!ready.length) {
      const mus = detectMusic(text);
      if (mus && features.music) { remember(text); features.music({ prompt: mus.prompt, chat: api }); return; }
      const m3d = detectModel3d(text);
      if (m3d && features.model3d) { remember(text); features.model3d({ prompt: m3d.prompt, chat: api }); return; }
      const img = detectImage(text);
      if (img && features.image) { remember(text); features.image({ prompt: img.prompt, chat: api }); return; }
      const vid = detectVideo(text);
      if (vid && features.video) { const u = await understandFor(text, 'video'); remember(text, u); features.video({ topic: u?.brief ? u.request : vid.topic, brief: u?.brief || undefined, chat: api }); return; }
      if (detectScreen(text) && features.screenshot) { features.screenshot({ question: text, chat: api }); return; }
      if (detectControl(text) && features.control) { const u = await understandFor(text, 'control'); remember(text, u); features.control({ goal: u?.brief ? u.request : text, brief: u?.brief || undefined, chat: api }); return; }
    }
    const images = ready.filter((a) => a.kind === 'image');
    if (images.length && features.askImage) {
      const conv = ensureConv(text || images[0].name);
      conv.messages.push({ id: store.newId('m'), role: 'user', content: text, ts: Date.now(), attachments: images.map((a) => ({ name: a.name })) });
      S.attach = [];
      paintChips();
      await save();
      paintThread();
      return answerWith((onToken, signal) => features.askImage({ images: images.map((a) => a.dataUrl), question: text, onToken, signal }));
    }
    const conv = ensureConv(text || ready[0]?.name || '');
    if (!conv.titled && !conv.messages.length) conv.title = (text || ready[0]?.name || '').replace(/\s+/g, ' ').slice(0, 60);
    const task = S.task || detectTask(text) || null;
    conv.task = task || conv.task || 'chat';
    const want = detectFile(text);
    P.pushUser(conv, { id: store.newId('m'), role: 'user', content: text, ts: Date.now(), attachments: ready.map((a) => ({ name: a.name, text: a.text, pages: a.pages })) });
    S.attach = [];
    paintChips();
    await save();
    paintThread();
    toBottom(true);
    await answer({ task, want });
  }

  function remember(text, u) {
    const conv = ensureConv(text);
    conv.messages.push({ id: store.newId('m'), role: 'user', content: text, ts: Date.now(), ...(u?.brief ? { brief: u.brief, briefFixes: u.fixes } : {}) });
    save().then(() => { paintThread(); toBottom(true); });
  }

  /** The conversation as the model reads it. */
  function historyOf(conv) {
    return (conv?.messages || []).filter((m) => !m.error && (m.role === 'user' || m.content)).map((m) => ({ role: m.role, content: m.role === 'user' ? modelContent(m) : m.content }));
  }

  async function answer({ task, want, brief } = {}) {
    const conv = S.cur;
    const history = historyOf(conv);
    const lastText = [...conv.messages].reverse().find((m) => m.role === 'user')?.content || '';
    const result = await answerWith((onToken, signal, hooks) => o.backend.chat({
      messages: history, task: task || (conv.task !== 'chat' ? conv.task : undefined), lang: locale(), profile: profile(), kit: features.kit?.() || undefined,
      effort: normalizeEffort(conv.effort || S.effort), convId: conv.id, ...P.chatExtra(conv, lastText), file: want || undefined, brief: brief || undefined, onToken, signal, ...hooks
    }));
    if (result && want && !result.error && result.text) await makeFileFor(result.msg, want);
    if (result && !conv.titled && conv.messages.length <= 2 && o.backend.title) {
      const first = conv.messages.find((m) => m.role === 'user');
      o.backend.title(first?.content || '', locale()).then(async (title) => {
        if (title && !conv.titled) { conv.title = title; conv.titled = true; await store.put(conv); paintTitle(); await reload(); }
      });
    }
  }

  /**
   * Runs one streamed answer with the given call and keeps the message up to date. While it streams, only
   * the reasoning line and the last markdown block change (no repaint of the whole message, no flicker).
   * call(onToken, signal, hooks): hooks has onThought, onPhase, onStats, onReset and control for "answer now".
   */
  async function answerWith(call) {
    const conv = S.cur;
    const msg = { id: store.newId('m'), role: 'assistant', content: '', ts: Date.now(), streaming: true };
    conv.messages.push(msg);
    S.busy = true;
    S.ctrl = new AbortController();
    S.control = {};
    setBusy(true);
    const body = h('div', { class: 'cx-body' });
    const tv = thinkView(msg, { onAnswerNow: () => S.control?.answerNow?.() });
    const pre = h('div', { class: 'cx-pre' });
    const node = h('article', { class: 'cx-msg cx-a', dataset: { i: String(conv.messages.length - 1) } }, tv.el, pre, body,
      h('div', { class: 'cx-typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
    const md = createStreamRenderer(body, (src, growing) => renderMarkdown(src, { highlight: o.highlight, copyLabel: t('cx.copy'), streaming: growing }));
    thread.append(node);
    S.live = { msg, node };
    toBottom(true);
    let pending = false;
    const repaint = () => {
      pending = false;
      md.update(msg.content);
      tv.update();
      toBottom();
    };
    const later = () => { if (!pending) { pending = true; requestAnimationFrame(repaint); } };
    const ticker = setInterval(() => { if (msg.thinking) tv.update(); }, 1000);
    const endThinking = () => { if (msg.thinking) { msg.thinking = false; msg.thinkMs = Date.now() - msg.thinkStart; } };
    const hooks = {
      control: S.control,
      onThought: (tk) => { if (!msg.thinking && !msg.thought) msg.thinkStart = Date.now(); if (!msg.thinkMs) msg.thinking = true; msg.thought = (msg.thought || '') + tk; later(); },
      onPhase: (p) => { if (p?.phase === 'answering') { endThinking(); if (p.cut) msg.answeredNow = true; later(); } },
      onStats: (st) => { msg.stats = st; },
      onReset: () => { msg.content = ''; md.reset(); later(); },
      // the brief of a sloppy request and the live data cards arrive before the answer
      onEvent: (e) => {
        if (e?.type === 'brief' && e.brief) { msg.brief = e.brief; msg.briefFixes = e.fixes; } else if (e?.type === 'world' && Array.isArray(e.cards)) msg.world = e.cards; else return;
        pre.replaceChildren(...[understandEl(msg, -1)].filter(Boolean));
      }
    };
    const onToken = (tk) => { endThinking(); msg.content += tk; later(); };
    let out = null;
    try {
      const r = await call(onToken, S.ctrl.signal, hooks);
      if (r?.blocked) msg.content = t(`policy.refusal.${r.rule}`) !== `policy.refusal.${r.rule}` ? t(`policy.refusal.${r.rule}`) : r.text;
      else if (typeof r?.text === 'string' && (r.text.length >= msg.content.length || !r.stopped)) msg.content = r.text;
      msg.stopped = !!r?.stopped;
      msg.truncated = !!r?.truncated;
      if (r?.cut) msg.note = 'cut';
      if (typeof r?.thought === 'string' && r.thought) msg.thought = r.thought;
      if (r?.thoughtMs) msg.thinkMs = r.thoughtMs;
      if (r?.answeredNow) msg.answeredNow = true;
      if (r?.brief && !msg.brief) msg.brief = r.brief;
      if (r?.world?.cards?.length && !msg.world) msg.world = r.world.cards;
      if (r?.stats) msg.stats = { ...r.stats, plan: r.plan ? `${t(`effort.${r.plan.effort}`)}${r.plan.requested === 'auto' ? ` (${t('effort.auto')})` : ''}` : undefined, model: r.model || undefined };
      P.after(msg, r);
      out = { msg, text: msg.content };
    } catch (err) {
      if (S.ctrl?.signal.aborted) { msg.stopped = true; out = { msg, text: msg.content }; }
      else { msg.error = { code: err.code || 'failed', message: String(err.message || '') }; if (err.partial) msg.content = err.partial; out = { msg, error: true }; }
    } finally {
      clearInterval(ticker);
      if (S.live?.msg === msg) S.live = null;
      endThinking();
      delete msg.thinkStart;
      msg.streaming = false;
      S.busy = false;
      S.ctrl = null;
      S.control = null;
      conv.updated = Date.now();
      // the finished answer is on screen before the busy mark goes: screen reader mode reads the answer when the
      // mark goes, and it read the last streamed frame (half an answer) while the save was still running
      paintThread();
      toBottom();
      setBusy(false);
      await save();
    }
    return out;
  }

  function setBusy(on) {
    sendBtn.replaceChildren(ic(on ? 'stop' : 'send'));
    sendBtn.setAttribute('aria-label', t(on ? 'cx.stop' : 'cx.send'));
    sendBtn.classList.toggle('busy', on);
    el.classList.toggle('cx-busy', on);
    assist('chat', on ? 'thinking' : null);
    autosize();
  }

  function stop() { S.ctrl?.abort(); }

  async function regenerate({ brief } = {}) {
    if (S.busy || !S.cur) return;
    const msgs = S.cur.messages;
    while (msgs.length && msgs[msgs.length - 1].role === 'assistant') msgs.pop();
    if (!msgs.length) return;
    paintThread();
    await answer({ brief });
  }

  function editLast() {
    if (S.busy || !S.cur) return;
    const i = lastUserIndex();
    if (i >= 0) P.edit(i);
  }

  async function save() {
    if (!S.cur) return;
    S.cur.updated = Date.now();
    await store.put({ ...S.cur, messages: S.cur.messages.map(({ streaming, thinking, thinkStart, ...m }) => m) });
    if (S.cur.remember && !S.cur.messages.some((m) => m.streaming)) features.rememberChat?.(S.cur);
    await reload();
  }

  /* ---------- files ---------- */
  function exportMenu(anchor, m) {
    const task = S.cur?.task;
    menu(anchor, formatsFor(m.content, task).map((f) => ({ label: t(`cx.fmt.${f}`), icon: 'file', run: () => makeFileFor(m, f) })));
  }

  async function makeFileFor(m, format) {
    const title = S.cur?.title || 'hivedesk';
    if (['md', 'txt'].includes(format) || !o.backend.makeFile) { saveFile(format, format === 'txt' ? plainText(m.content) : m.content, title); return; }
    try {
      const f = await o.backend.makeFile({ format, name: fileName(title, format), content: contentFor(format, m.content, title) });
      m.files = [...(m.files || []), f];
      await save();
      paintThread();
    } catch (err) {
      toast(t('cx.fileFailed', { format: format.toUpperCase() }) + (err?.message ? ` ${err.message}` : ''));
    }
  }

  function saveFile(format, text, title) {
    const blob = new Blob([text], { type: format === 'md' ? 'text/markdown' : 'text/plain' });
    const a = h('a', { href: URL.createObjectURL(blob), download: fileName(title || 'hivedesk', format) });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  /* ---------- small UI helpers ---------- */
  let openPop = null;
  function closeMenu() { openPop?.remove(); openPop = null; document.removeEventListener('pointerdown', outside, true); }
  function outside(e) { if (openPop && !openPop.contains(e.target)) closeMenu(); }
  function popup(anchor, content, dir = 'down') {
    closeMenu();
    const box = h('div', { class: 'cx-pop' }, content);
    document.body.append(box);
    // The shared placement (ui/js/position.js): flips above or below, stays inside the screen and scrolls
    // inside when taller than the room (a long list on a 125 % or 150 % scaled laptop screen).
    const first = dir === 'up' ? 'top-start' : 'bottom-start';
    placeFloating(box, anchor, { placement: first, fallbacks: [dir === 'up' ? 'bottom-start' : 'top-start'], offset: 6, maxWidth: 560 });
    openPop = box;
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); anchor.focus(); } });
    box.querySelector('button')?.focus();
  }
  function menu(anchor, items) {
    const box = h('div', { class: 'cx-menu', role: 'menu' }, items.map((x) => h('button', { type: 'button', role: 'menuitem', class: x.danger ? 'danger' : '', on: { click: () => { closeMenu(); x.run(); } } }, ic(x.icon || 'spark'), h('span', { text: x.label }))));
    popup(anchor, box);
  }
  function toast(text) {
    const n = h('div', { class: 'cx-toast', role: 'status', text });
    el.append(n);
    setTimeout(() => n.classList.add('out'), 3800);
    setTimeout(() => n.remove(), 4300);
  }
  function confirmBox(title, text, yes) {
    return new Promise((resolve) => {
      const done = (v) => { scrim.remove(); resolve(v); };
      const no = h('button', { type: 'button', class: 'cx-btn cx-btn-q', tx: 'cx.cancel', on: { click: () => done(false) } });
      const ok = h('button', { type: 'button', class: 'cx-btn cx-btn-danger', text: yes, on: { click: () => done(true) } });
      const scrim = h('div', { class: 'cx-modal-scrim', on: { keydown: (e) => { if (e.key === 'Escape') done(false); } } },
        h('div', { class: 'cx-modal', role: 'alertdialog', 'aria-modal': 'true' }, h('h3', { text: title }), h('p', { text }), h('div', { class: 'cx-modal-row' }, no, ok)));
      el.append(scrim);
      no.focus();
    });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast(t('cx.copied')); } catch { toast(t('cx.copyFailed')); }
  }
  thread.addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy-code]');
    if (b) copyText(b.closest('.cx-code')?.querySelector('code')?.textContent || '');
  });

  /* ---------- voice dictation ---------- */
  async function dictate() {
    if (!features.dictate) return;
    micBtn.classList.add('on');
    try {
      const text = await features.dictate({ lang: locale() });
      if (text) { input.value = input.value ? `${input.value} ${text}` : text; autosize(); input.focus(); }
    } catch (err) {
      toast(err?.message || t('cx.micFailed'));
    } finally { micBtn.classList.remove('on'); }
  }

  /* ---------- status ---------- */
  function paintStatus() {
    const s = o.status ? o.status() : null;
    statusEl.replaceChildren();
    statusEl.dataset.wide = head.dataset.wide = '0';
    if (!s) return;
    // The model chip names the new model once a switch or a first load is done.
    if (statusEl.dataset.ready !== (s.ready ? '1' : '0') && s.ready) modelChip.paint();
    statusEl.dataset.ready = s.ready ? '1' : '0';
    // A status with a button or progress (a download) gets its own row under the header on phones.
    statusEl.dataset.wide = head.dataset.wide = s.action || s.progress != null ? '1' : '0';
    statusEl.append(h('span', { class: 'cx-dot' }), h('span', { class: 'cx-status-t', text: s.label }));
    if (s.progress != null) statusEl.append(h('span', { class: 'cx-bar' }, h('i', { style: `width:${Math.round(s.progress * 100)}%` })));
    if (s.action) statusEl.append(h('button', { type: 'button', class: 'cx-btn cx-btn-s', text: s.action.label, on: { click: s.action.run } }));
    statusEl.title = s.detail || '';
  }
  const offStatus = o.onStatus ? o.onStatus(paintStatus) : null;

  /* ---------- keys ---------- */
  const onKey = (e) => {
    if (!el.isConnected || el.offsetParent === null) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'O' || e.key === 'o')) { e.preventDefault(); newChat(); }
    else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'S' || e.key === 's')) { e.preventDefault(); toggleSide(); }
    else if (isCycleKey(e) && effort.el.isConnected) { e.preventDefault(); const next = effort.cycle(e.altKey ? -1 : 1); toast(`${t('effort.title')}: ${t(`effort.${next}`)}`); }
    else if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); input.focus(); }
  };
  document.addEventListener('keydown', onKey);
  const offLocale = onLocale(() => { paintThread(); paintList(); paintChips(); paintStatus(); effort.paint(); modelChip.paint(); });

  /* ---------- the public handle for features ---------- */
  const api = {
    /** Adds an assistant message made by a feature (an image, a video, a screen answer). */
    async addAssistant(m) {
      const conv = ensureConv(m.title || m.content || t('cx.newTitle'));
      const msg = { id: store.newId('m'), role: 'assistant', content: m.content || '', ts: Date.now(), files: m.files, images: m.images, ...(Array.isArray(m.world) ? { world: m.world } : {}) };
      conv.messages.push(msg);
      await save();
      paintThread();
      toBottom(true);
      return msg;
    },
    async addUser(text, extra = {}) {
      const conv = ensureConv(text);
      conv.messages.push({ id: store.newId('m'), role: 'user', content: text, ts: Date.now(), ...extra });
      await save();
      paintThread();
      toBottom(true);
    },
    /** Streams an answer from a feature's call (onToken, signal) => Promise<{ text }>. */
    stream: (call) => { ensureConv(''); return answerWith(call); },
    send: (text) => send(text),
    setTask: (task) => { S.task = task; paintChips(); },
    refreshChips: () => paintChips(),
    /** The thinking effort of the current chat ('auto', 'fast', 'balanced', 'think', 'max'). */
    get effort() { return normalizeEffort(S.cur?.effort || S.effort); },
    setEffort: (e) => { S.effort = normalizeEffort(e); if (S.cur) S.cur.effort = S.effort; effort.paint(); },
    toast,
    focus: () => input.focus(),
    newChat,
    openConv,
    get current() { return S.cur; },
    /** The power features (projects, assistants, canvas, research, compare, share, voice notes). */
    get power() { return P; },
  };

  reload().then(() => { paintThread(); paintStatus(); autosize(); });
  // Chats that changed on the other device (phone or computer, ui/chat/continuity.js): the list, and the open one when idle.
  const offSync = store.onChange(async (e) => {
    if (!e?.synced) return;
    await reload();
    if (!S.cur || S.busy || !e.ids?.includes(S.cur.id)) return;
    S.cur = await store.get(S.cur.id);
    paintThread();
  });
  paintThread();
  paintChips();
  // Copied with their getters: a spread would freeze `current` and `effort` at their first value (null).
  return Object.defineProperties({ el, refreshStatus: paintStatus, refresh: () => paintThread(), destroy() { document.removeEventListener('keydown', onKey); P.destroy(); offLocale(); offStatus?.(); offSync(); el.remove(); } }, Object.getOwnPropertyDescriptors(api));
}

function readAs(file, how) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    if (how === 'dataURL') r.readAsDataURL(file); else r.readAsText(file);
  });
}

// The brand mark of the empty state: a calm abstract orb (the assistant), not a character.
const MARK = '<svg viewBox="0 0 64 64" aria-hidden="true"><defs><radialGradient id="cxg" cx="38%" cy="32%" r="70%"><stop offset="0" style="stop-color:var(--cx-accent-2)"/><stop offset="1" style="stop-color:var(--cx-accent)"/></radialGradient></defs><circle cx="32" cy="32" r="22" fill="url(#cxg)"/><circle cx="32" cy="32" r="28.5" fill="none" style="stroke:var(--cx-accent)" stroke-opacity=".28"/></svg>';
