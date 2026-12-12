// Dev mode, chat first. It opens as a plain chat with one question ("What do you want to create?") and nothing
// else in the way. A request splits the screen: on the left the chat with the agents' short steps in plain
// words, on the right what is being built, live (ui/devchat/pane.js: the live canvas for a site, a phone frame
// for an app, the endpoints of an API, a terminal for a script, tables and a chart for data, the files made for a
// document). Opening a folder is one button (the native picker), a folder dropped on the window, a recent or
// pinned project, `hivedesk <folder>` or "Open with HiveDesk" in the file manager; a git link pasted here or in any
// chat is cloned. Everything advanced (crew, terminal, git, diffs, checkpoints, auto commit and push, pull
// requests, the City, lend) waits in one Advanced menu, closed by default; it opens the old desk with its windows.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import * as wm from '../js/wm.js';
import * as menu from '../js/menu.js';
import { t, locale, onLocale } from '../js/i18n.js';
import { call, ensureCss } from '../js/panel.js';
import { kindOf, layoutFor, findRepoUrls, ADVANCED } from './logic.js';
import { createPane } from './pane.js';
import { open as openWow } from './wow.js';

const S = { mode: 'start', job: null, root: null, kind: 'none', working: false, last: '', desk: false, cloning: null };
let app = null;
let layer = null;
let pane = null;
let els = {};
let installed = false;

const chatApi = () => window.hivedeskChat;
const devMode = () => (chatApi()?.mode?.() || document.documentElement.dataset.appMode) === 'dev';
const visible = () => devMode() && !S.desk;

/** The words of a canvas step (ui/canvas/logic.js stepWords) or a code engine step, short. */
async function stepText(step) {
  try {
    const { stepWords } = await import('../canvas/logic.js');
    const w = stepWords(step);
    const text = t(w.key, w.params);
    return text === w.key ? '' : text;
  } catch { return ''; }
}

function codeStepText(ev) {
  const file = String(ev.args?.path || ev.path || '').split('/').pop();
  if (ev.type === 'act') return t('devchat.step.plan');
  if (ev.type === 'change') return t('devchat.step.write', { file: ev.file?.path?.split('/').pop() || file });
  if (ev.type === 'command') return t('devchat.step.run');
  if (ev.type === 'checks') return t(ev.ok ? 'devchat.step.checksOk' : 'devchat.step.checksBad');
  if (ev.type === 'step') {
    if (/write|edit|create|patch/.test(ev.tool || '')) return t('devchat.step.write', { file });
    if (/read|search|list|grep|symbols/.test(ev.tool || '')) return t('devchat.step.read', { file: file || t('devchat.step.project') });
    if (/run|exec|test|shell/.test(ev.tool || '')) return t('devchat.step.run');
  }
  return '';
}

// ---- messages ----
function addMsg(role, text, extra = {}) {
  if (!text) return null;
  if (role === 'step' && text === S.last) return null;
  if (role === 'step') S.last = text;
  const li = h('li', { class: `dc-msg dc-${role}`, dataset: { role } }, role === 'step' ? h('span', { class: 'dc-dot', 'aria-hidden': 'true' }) : null, h('div', { class: 'dc-text', text }));
  for (const a of extra.actions || []) li.append(h('button', { type: 'button', class: 'btn btn-xs btn-quiet dc-act', on: { click: a.run } }, a.icon ? icon(a.icon) : null, h('span', { text: a.label })));
  els.msgs.append(li);
  while (els.msgs.children.length > 400) els.msgs.firstChild.remove();
  els.msgs.scrollTop = els.msgs.scrollHeight;
  return li;
}

function setWorking(on) {
  S.working = !!on;
  els.stop.hidden = !on;
  els.send.hidden = !!on;
  els.split.dataset.working = String(!!on);
  els.split.querySelectorAll('.dc-working').forEach((n) => n.remove());
  if (on) els.chatCol.querySelector('.dc-compose').before(h('div', { class: 'dc-working', 'data-agent-active': 'true', 'aria-live': 'polite' }, h('span', { class: 'dc-spin', 'aria-hidden': 'true' }), h('span', { tx: 'devchat.working' })));
}

function showSplit() {
  S.mode = 'split';
  els.start.hidden = true;
  els.split.hidden = false;
  paintHead();
  layout();
}

function showStart() {
  S.mode = 'start';
  S.job = null;
  S.root = null;
  els.start.hidden = false;
  els.split.hidden = true;
  clear(els.msgs);
  paintHead();
  paintRecent();
  requestAnimationFrame(() => els.ask.focus());
}

// ---- requests ----
async function create(text) {
  const urls = findRepoUrls(text);
  if (urls.length) return cloneFlow(urls[0]);
  if (S.root) return askFolder(text);
  if (S.job && S.working) {
    addMsg('user', text);
    const r = await call('canvas.ask', { text, jobId: S.job });
    if (r) addMsg('step', t('devchat.noted'));
    return;
  }
  S.kind = kindOf(text);
  showSplit();
  addMsg('user', text);
  await pane.set({ kind: S.kind, root: null });
  setWorking(true);
  const r = await call('job.create', { request: text, lang: locale() });
  if (!r) { setWorking(false); addMsg('bot', t('devchat.failed')); return; }
  S.job = r.jobId;
  addMsg('bot', t(`devchat.start.${S.kind}`));
}

async function askFolder(text) {
  addMsg('user', text);
  setWorking(true);
  const r = await call('code.act', { root: S.root, task: text, live: true }, { timeout: 60 * 60000 });
  setWorking(false);
  if (!r) { addMsg('bot', t('devchat.failed')); return; }
  const summary = String(r.summary || r.text || '').trim();
  addMsg('bot', summary ? summary.slice(0, 1200) : t('devchat.doneFolder'));
  pane.setResult(summary);
  pane.rescan();
}

async function stop() {
  if (S.root) await call('code.stop', { root: S.root }, { quiet: true });
  else if (S.job) await call('job.cancel', { jobId: S.job }, { quiet: true });
  setWorking(false);
}

/** Opens a folder (or a file's folder): the split with the folder's own kind of pane. */
async function openFolder(root, { file = null, from = 'app', describe = null } = {}) {
  if (!root) return;
  S.desk = false;
  app?.removeAttribute('data-dev-desk');
  if (!devMode()) chatApi()?.setMode?.('dev');
  const info = await call('code.open', { root }, { timeout: 120000, quiet: true });
  S.root = info?.root || root;
  S.job = null;
  clear(els.msgs);
  showSplit();
  const scan = await call('devchat.scan', { root: S.root }, { quiet: true });
  S.kind = scan?.kind || 'none';
  await pane.set({ kind: S.kind, root: S.root });
  if (file) pane.showTab('code');
  const name = S.root.split(/[\\/]/).filter(Boolean).pop();
  addMsg('bot', t(from === 'clone' ? 'devchat.cloned' : 'devchat.opened', { name }));
  if (describe) {
    const d = describe;
    addMsg('bot', [t('devchat.about.stack', { stack: d.stack }), d.readme ? t('devchat.about.readme', { text: d.readme }) : '', d.folders?.length ? t('devchat.about.folders', { list: d.folders.slice(0, 6).join(', ') }) : '', d.install ? t('devchat.about.install', { cmd: d.install }) : '', d.run ? t('devchat.about.run', { cmd: d.run }) : ''].filter(Boolean).join('\n'),
      { actions: [d.install && { label: t('devchat.about.doInstall'), icon: 'download', run: () => runIn(d.install) }, d.run && { label: t('devchat.about.doRun'), icon: 'play', run: () => runIn(d.run) }].filter(Boolean) });
  }
  addMsg('bot', t('devchat.askNext'));
  paintRecent();
  requestAnimationFrame(() => els.input.focus());
}

async function runIn(command) {
  if (!S.root) return;
  pane.showTab(pane.kind === 'api' ? 'logs' : 'terminal');
  addMsg('step', `$ ${command}`);
  const r = await call('code.exec', { root: S.root, command }, { timeout: 30 * 60000 });
  if (r) addMsg('step', t('devchat.term.exit', { code: r.exitCode ?? '-' }));
}

async function cloneFlow(url, { interactive = false } = {}) {
  if (!devMode()) chatApi()?.setMode?.('dev');
  S.desk = false;
  app?.removeAttribute('data-dev-desk');
  if (S.mode !== 'split') { S.kind = 'none'; showSplit(); await pane.set({ kind: 'none', root: null }); }
  addMsg('user', url);
  const line = addMsg('step', t('devchat.clone.start'));
  S.cloning = { url, line };
  setWorking(true);
  try {
    const r = await net.command('git.clone', { url, interactive }, { timeout: 30 * 60000 });
    S.cloning = null;
    setWorking(false);
    await openFolder(r.root, { from: 'clone', describe: r.project });
  } catch (err) {
    S.cloning = null;
    setWorking(false);
    if (err.code === 'auth') {
      addMsg('bot', t('devchat.clone.auth'), { actions: [
        { label: t('devchat.clone.login'), icon: 'key', run: () => cloneFlow(url, { interactive: true }) },
        { label: t('devchat.clone.token'), icon: 'lock', run: () => tokenFlow(url) }
      ] });
    } else addMsg('bot', `${t('devchat.clone.failed')} ${err.code === 'secret_in_link' ? t('devchat.clone.secret') : err.code === 'no_git' ? t('devchat.clone.noGit') : String(err.message || '')}`.trim());
  }
}

/** A token from the person, given to the system keychain (git credential approve); HiveDesk keeps nothing. */
async function tokenFlow(url) {
  const { openDialog } = await import('../js/dialog.js');
  const user = h('input', { class: 'wp-in', 'aria-label': t('devchat.clone.user'), tp: 'devchat.clone.user', autocomplete: 'username' });
  const tok = h('input', { class: 'wp-in', type: 'password', 'aria-label': t('devchat.clone.tokenField'), tp: 'devchat.clone.tokenField', autocomplete: 'off' });
  let dlg = null;
  const save = async () => {
    const r = await call('git.login.save', { url, username: user.value.trim() || undefined, token: tok.value });
    tok.value = '';
    if (!r) return;
    dlg.close();
    cloneFlow(url);
  };
  dlg = openDialog({ title: t('devchat.clone.token'), body: h('div', { class: 'wp' }, h('p', { class: 'wp-muted', tx: 'devchat.clone.tokenHint' }), user, tok,
    h('div', { class: 'wp-row', style: 'justify-content:flex-end' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: save } }, h('span', { tx: 'devchat.clone.save' })))) });
}

// ---- folders: native picker, typed path, drop, recent and pinned ----
async function pickFolder() {
  try {
    const r = await fetch(net.withToken('/api/desktop/bridge'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pickFolder', data: { title: t('devchat.openFolder') } }) });
    const p = (await r.json())?.result?.path;
    if (p) { const o = await call('folder.open', { path: p, from: 'picker' }); if (o) openFolder(o.root, { file: o.file }); return; }
    if (r.ok) return; // the person closed the picker
  } catch { /* a browser window: type the path */ }
  typePath();
}

async function typePath(hint = '') {
  const { openDialog } = await import('../js/dialog.js');
  const input = h('input', { class: 'wp-in', value: hint, 'aria-label': t('devchat.folderPath'), tp: 'devchat.folderPath' });
  let dlg = null;
  const go = async () => { const v = input.value.trim(); if (!v) return; const o = await call('folder.open', { path: v, from: 'typed' }); if (o) { dlg.close(); openFolder(o.root, { file: o.file }); } };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  dlg = openDialog({ title: t('devchat.openFolder'), body: h('div', { class: 'wp' }, input, h('div', { class: 'wp-row', style: 'justify-content:flex-end' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: go } }, h('span', { tx: 'devchat.open' })))) });
  requestAnimationFrame(() => input.focus());
}

/** A path from a drop: a file:// link (Linux and macOS file managers), a path the shell gives, else the picker. */
export function dropPath(dt) {
  const uri = (dt?.getData?.('text/uri-list') || '').split(/\r?\n/).find((l) => /^file:\/\//i.test(l.trim()));
  if (uri) {
    try {
      const u = new URL(uri.trim());
      const p = decodeURIComponent(u.pathname);
      return /^\/[A-Za-z]:\//.test(p) ? p.slice(1).replace(/\//g, '\\') : p;
    } catch { return null; }
  }
  const f = dt?.files?.[0];
  return f && typeof f.path === 'string' && f.path ? f.path : null;
}

async function paintRecent() {
  if (!els.recent) return;
  const r = await call('folder.recent', {}, { quiet: true });
  clear(els.recent);
  const pinned = r?.pinned || [];
  const recent = (r?.recent || []).filter((x) => !pinned.includes(x.root)).slice(0, 6);
  const item = (root, isPinned) => h('li', { class: 'dc-rec' },
    h('button', { type: 'button', class: 'dc-rec-open', title: root, on: { click: () => openFolder(root) } }, icon('folder'), h('span', { class: 'dc-rec-n', text: root.split(/[\\/]/).filter(Boolean).pop() || root }), h('span', { class: 'dc-rec-p', text: root })),
    h('button', { type: 'button', class: 'ibtn', 'aria-pressed': String(isPinned), ta: isPinned ? 'devchat.unpin' : 'devchat.pin', title: t(isPinned ? 'devchat.unpin' : 'devchat.pin'), on: { click: async () => { await call('folder.pin', { root, pinned: !isPinned }); paintRecent(); } } }, icon(isPinned ? 'star' : 'plus')));
  if (pinned.length) els.recent.append(h('h3', { class: 'dc-sub', tx: 'devchat.pinned' }), h('ul', { class: 'dc-recs' }, ...pinned.map((p) => item(p, true))));
  if (recent.length) els.recent.append(h('h3', { class: 'dc-sub', tx: 'devchat.recent' }), h('ul', { class: 'dc-recs' }, ...recent.map((x) => item(x.root, false))));
}

// ---- the desk and the Advanced menu ----
function setDesk(on) {
  S.desk = !!on;
  if (on) app?.setAttribute('data-dev-desk', '1'); else app?.removeAttribute('data-dev-desk');
  els.back.hidden = !on;
  if (!on) requestAnimationFrame(() => (S.mode === 'start' ? els.ask : els.input).focus());
}

function openAdvanced(a) {
  setDesk(true);
  if (a.open === 'desk') return;
  if (a.open === 'city') { import('../office/office.js').then((m) => m.setMode('city')).catch(() => {}); return; }
  if (a.open === 'dev-pro' && window.hivedeskDevPro) { window.hivedeskDevPro.open(S.root ? { root: S.root } : {}); return; }
  try { wm.open(a.open); } catch { /* a window of a part that did not load */ }
}

function advancedMenu(anchor) {
  menu.openAt(anchor, ADVANCED.map((a) => ({ label: t(a.key), icon: a.icon, action: () => openAdvanced(a) })));
}

function paintHead() {
  clear(els.headL);
  const name = S.root ? S.root.split(/[\\/]/).filter(Boolean).pop() : null;
  els.headL.append(icon(S.root ? 'folder' : 'code'), h('b', { class: 'dc-title', text: name || t(S.mode === 'split' ? 'devchat.newProject' : 'devchat.title') }));
  if (S.mode === 'split') els.headL.append(h('button', { type: 'button', class: 'btn btn-xs btn-quiet dc-new', on: { click: showStart } }, icon('plus'), h('span', { tx: 'devchat.new' })));
}

// ---- layout: side by side or stacked with a Chat | Result switch ----
function layout() {
  if (!layer) return;
  const w = layer.getBoundingClientRect().width || window.innerWidth || 1280;
  const l = layoutFor(w);
  els.split.dataset.layout = l.layout;
  els.split.style.setProperty('--dc-chat-w', `${l.chatWidth}px`);
  if (!els.split.dataset.show) els.split.dataset.show = 'chat';
}

function showSide(which) {
  els.split.dataset.show = which;
  for (const b of els.switch.children) b.setAttribute('aria-selected', String(b.dataset.side === which));
}

function build() {
  els = {};
  els.ask = h('textarea', { class: 'dc-ask-in', rows: 2, tp: 'devchat.askHint', 'aria-label': t('devchat.ask') });
  const submitStart = () => { const v = els.ask.value.trim(); if (!v) return; els.ask.value = ''; create(v); };
  els.ask.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitStart(); } });
  els.recent = h('div', { class: 'dc-recent' });
  els.start = h('section', { class: 'dc-start' },
    h('div', { class: 'dc-start-in' },
      h('h1', { class: 'dc-h1', tx: 'devchat.ask' }),
      h('form', { class: 'dc-ask', on: { submit: (e) => { e.preventDefault(); submitStart(); } } }, els.ask,
        h('button', { type: 'submit', class: 'btn btn-primary dc-go' }, icon('arrow'), h('span', { tx: 'devchat.create' }))),
      h('div', { class: 'dc-start-row' },
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet dc-open', on: { click: pickFolder } }, icon('folder'), h('span', { tx: 'devchat.openFolder' })),
        h('span', { class: 'wp-muted dc-or', tx: 'devchat.orLink' })),
      els.recent,
      h('p', { class: 'wp-muted dc-drop-hint', tx: 'devchat.dropHint' })));

  els.msgs = h('ol', { class: 'dc-msgs', 'aria-live': 'polite', 'aria-label': t('devchat.chat') });
  els.input = h('textarea', { class: 'dc-in', rows: 1, tp: 'devchat.followHint', 'aria-label': t('devchat.followHint') });
  els.send = h('button', { type: 'submit', class: 'btn btn-sm btn-primary', ta: 'devchat.send' }, icon('arrow'));
  els.stop = h('button', { type: 'button', class: 'btn btn-sm btn-bad', hidden: true, on: { click: stop } }, icon('stop'), h('span', { tx: 'devchat.stop' }));
  const submit = () => { const v = els.input.value.trim(); if (!v) return; els.input.value = ''; create(v); };
  els.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
  els.chatCol = h('div', { class: 'dc-chat' }, els.msgs, h('form', { class: 'dc-compose', on: { submit: (e) => { e.preventDefault(); submit(); } } }, els.input, els.send, els.stop));
  els.paneHost = h('div', { class: 'dc-pane' });
  els.switch = h('div', { class: 'dc-switch', role: 'tablist', 'aria-label': t('devchat.view') },
    h('button', { type: 'button', role: 'tab', dataset: { side: 'chat' }, 'aria-selected': 'true', on: { click: () => showSide('chat') } }, icon('chat'), h('span', { tx: 'devchat.chat' })),
    h('button', { type: 'button', role: 'tab', dataset: { side: 'result' }, 'aria-selected': 'false', on: { click: () => showSide('result') } }, icon('preview'), h('span', { tx: 'devchat.result' })));
  els.split = h('section', { class: 'dc-split', hidden: true, dataset: { layout: 'side', show: 'chat' } }, els.switch, els.chatCol, els.paneHost);

  els.headL = h('div', { class: 'dc-head-l' });
  els.adv = h('button', { type: 'button', class: 'btn btn-xs btn-quiet dc-adv', 'aria-haspopup': 'menu', on: { click: (e) => advancedMenu(e.currentTarget) } }, icon('plan'), h('span', { tx: 'devchat.advanced' }), icon('chevronL', 'dc-chev'));
  const head = h('header', { class: 'dc-head' }, els.headL, h('span', { class: 'wp-grow' }),
    h('button', { type: 'button', class: 'btn btn-xs btn-quiet dc-open-h', on: { click: pickFolder } }, icon('folder'), h('span', { tx: 'devchat.openFolder' })), els.adv);
  els.drop = h('div', { class: 'dc-dropzone', hidden: true, 'aria-hidden': 'true' }, h('div', {}, icon('folder'), h('span', { tx: 'devchat.dropHere' })));
  layer = h('section', { class: 'dc-layer', role: 'region', 'aria-label': t('devchat.title') }, head, els.start, els.split, els.drop);
  els.back = h('button', { type: 'button', class: 'btn btn-sm dc-back', hidden: true, on: { click: () => setDesk(false) } }, icon('chat'), h('span', { tx: 'devchat.back' }));
  pane = createPane(els.paneHost, { wow: (tab, o) => openWow({ tab, ...o }), onEditMessage: (r) => addMsg('step', t('devchat.edited', { file: r.file })) });
  paintHead();
}

function wireDrop() {
  let depth = 0;
  const has = (e) => [...(e.dataTransfer?.types || [])].some((x) => x === 'Files' || x === 'text/uri-list');
  layer.addEventListener('dragenter', (e) => { if (!has(e)) return; depth++; els.drop.hidden = false; });
  layer.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; els.drop.hidden = true; } });
  layer.addEventListener('dragover', (e) => { if (has(e)) e.preventDefault(); });
  layer.addEventListener('drop', async (e) => {
    if (!has(e)) return;
    e.preventDefault();
    depth = 0;
    els.drop.hidden = true;
    const p = dropPath(e.dataTransfer);
    if (p) { const o = await call('folder.open', { path: p, from: 'drop' }); if (o) openFolder(o.root, { file: o.file }); return; }
    // a browser window gives no path: the name helps the picker or the typed path
    const entry = e.dataTransfer.items?.[0]?.webkitGetAsEntry?.();
    if (entry) typePath(entry.name);
  });
}

function wireLive() {
  net.on('live', async (f) => {
    const d = f?.data || {};
    if (f.type === 'folder.open' && d.root) {
      if (S.cloning) return; // the clone opens it with its description
      openFolder(d.root, { file: d.file, from: d.from });
      call('folder.pending', {}, { quiet: true });
      return;
    }
    if (f.type === 'git.clone' && S.cloning && d.pct !== undefined) {
      const txt = S.cloning.line?.querySelector('.dc-text');
      if (txt) txt.textContent = t('devchat.clone.progress', { pct: d.pct });
      return;
    }
    if (f.type === 'canvas.step' && S.job && d.step?.jobId === S.job && !S.root) {
      const s = d.step;
      const text = await stepText(s);
      if (text) addMsg('step', `${d.agent?.name ? `${d.agent.name}: ` : ''}${text}`);
      if (s.kind === 'write') { clearTimeout(S.rescan); S.rescan = setTimeout(() => pane.rescan(), 800); }
      if (s.kind === 'end') {
        setWorking(false);
        addMsg('bot', t(s.status === 'done' ? 'devchat.done' : 'devchat.notDone'));
        if (s.text) pane.setResult(s.text);
        pane.rescan();
      }
      return;
    }
    if (f.type === 'code.event' && S.root && d.root === S.root && S.working) {
      const text = codeStepText(d);
      if (text) addMsg('step', text);
    }
  });
}

/**
 * The chat features: a git link pasted in any chat clones it and opens it in Dev mode.
 * @returns {boolean} true when the message was taken
 */
export function takeRepoLink({ text }) {
  const urls = findRepoUrls(text);
  if (!urls.length) return false;
  const rest = String(text).replace(urls[0], '').trim();
  if (rest.length > 160) return false;
  cloneFlow(urls[0]);
  return true;
}

/**
 * Called once by the desktop (ui/js/main.js) after Chat mode is installed.
 * @param {{ app: HTMLElement }} o
 */
export function install(o) {
  if (installed) return;
  installed = true;
  app = o.app;
  ensureCss('/devchat/devchat.css');
  build();
  const desk = app.querySelector('.desk');
  (desk || app.lastElementChild).after(layer);
  app.append(els.back);
  wireDrop();
  wireLive();
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => layout()).observe(layer);
  window.addEventListener('resize', layout);
  onLocale(() => { paintHead(); paintRecent(); layer.setAttribute('aria-label', t('devchat.title')); });
  chatApi()?.onMode?.((m) => { if (m === 'dev' && !S.desk) requestAnimationFrame(() => (S.mode === 'start' ? els.ask : els.input)?.focus?.()); });
  // A window opened from elsewhere (Ctrl K, the dock, a link) shows the desk it lives on; the canvas window of
  // the request asked here is not needed, the split shows the canvas already.
  const seen = new Set(wm.list().map((w) => w.id));
  const bootAt = Date.now();
  wm.onChange(() => {
    const now = wm.list();
    const fresh = now.filter((w) => !seen.has(w.id));
    seen.clear();
    for (const w of now) seen.add(w.id);
    if (!visible() || !fresh.length || Date.now() - bootAt < 3000) return; // the saved layout coming back
    if (fresh.every((w) => w.type === 'canvas' || String(w.id).startsWith('canvas')) && S.job) { for (const w of fresh) wm.close(w.id); return; }
    setDesk(true);
  });
  chatApi()?.addFeatures?.({ route: takeRepoLink });
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('devchat.title'), label: t('devchat.openFolder'), icon: 'folder', run: () => { chatApi()?.setMode?.('dev'); setDesk(false); pickFolder(); } },
    { group: t('devchat.title'), label: t('devchat.wow.title'), icon: 'sparkle', run: () => openWow({ root: S.root || undefined }) },
    { group: t('devchat.title'), label: t('devchat.adv.desk'), icon: 'canvas', run: () => { chatApi()?.setMode?.('dev'); setDesk(true); } }
  ]);
  window.hivedeskDevChat = { openFolder: (root) => openFolder(root), create, showStart, setDesk, state: () => ({ mode: S.mode, job: S.job, root: S.root, working: S.working, desk: S.desk, cloning: !!S.cloning, layout: els.split.dataset.layout, show: els.split.dataset.show, kind: pane.kind, tab: pane.tab }) };
  // the City, the office or the desktop asked by name in the address (?view=)
  if (new URLSearchParams(location.search).get('view')) setDesk(true);
  paintRecent();
  // a folder asked before this window was there (`hivedesk <folder>`, Open with HiveDesk)
  call('folder.pending', {}, { quiet: true }).then((r) => { const last = r?.open?.[r.open.length - 1]; if (last) openFolder(last.root, { file: last.file, from: last.from }); });
}
