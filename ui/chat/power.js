// The chat's power features, mounted by ui/chat/app.js through a small set of hooks so the chat stays readable:
// projects and assistants in the side list, branches when a message is edited, the side canvas, live results,
// deep research with its progress, reminders, compare side by side, quick ask, share and export of a whole chat,
// read aloud with highlighted words and voice notes. Every text is in the i18n files (cx.* and agents.*).
import { h } from '../js/dom.js';
import { t, locale } from '../js/i18n.js';
import { renderMarkdown } from './markdown.js';
import * as net from '../js/net.js';
import { ic } from './icons.js';
import * as store from './store.js';
import { forkAt, branchInfo, switchBranch } from './branches.js';
import { chatMarkdown, chatHtml } from './share.js';
import { enhanceLive, LIVE_HINT } from './live-results.js';
import { createCanvas, canvasWorthy, autoOpenWorthy } from './canvas.js';
import { readAloud, stopReading } from './readaloud.js';
import { recordVoiceNote, transcribeWav, HOLD_MS } from './voicenote.js';
import { createProjects, projectContext, searchSnippet } from './projects.js';
import { createAgents } from './agents.js';
import { createQuickAsk, isQuickKey } from './quick.js';

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|css|js|mjs|ts|py|java|c|cpp|h|cs|go|rs|rb|php|sh|sql|ya?ml|toml|ini|log|srt|vtt|tex)$/i;
const DOC_EXT = /\.(pdf|docx|pptx|xlsx|odt|odp|ods|epub|rtf)$/i;

/** A request for a chart, a table to play with, a calculator, a diagram or a small app. */
export function detectLive(text) {
  const s = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return /\b(grafico|chart|graph|grafica|graphique|diagramm?a?|diagram|fluxograma|flowchart|calculadora|calculator|calculatrice|rechner|simulador|simulator|mini ?app|interativ|interactive|interactivo|interactif)/.test(s);
}

/** A sentence that asks for a reminder or a task at a time ("me lembra", "todo dia às 8h me manda"). */
export function detectReminder(text) {
  const s = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return /\b(me lembr|lembre-?me|lembrete|remind me|reminder|recuerdame|recordatorio|rappelle-?moi|rappel|erinnere mich|erinnerung|ricordami|promemoria|todo(?:s os)? dias? as|every day at|daily at|cada dia a las|chaque jour a|jeden tag um|ogni giorno alle)/.test(s);
}

/** The compare efforts offered (the two sides). */
export const COMPARE_EFFORTS = ['fast', 'balanced', 'think', 'max'];

/**
 * @param {any} X the chat's internals from app.js: { el, side, input, micBtn, backend, features, mode, S, toast, menu, popup, closeMenu,
 *   confirmBox, paintList, paintThread, paintChips, reload, send, save, ensureConv, newChat, openConv, answerWith, setBusy, autosize, api, history }
 */
export function mountPower(X) {
  const engine = typeof X.backend.command === 'function';
  const P = { scope: {}, mode: null, editAt: null, cmpEfforts: ['fast', 'think'], researchWeb: false };
  X.scope = P.scope;

  /* ---------- small dialogs and files ---------- */
  X.dialog = ({ title, body = [], actions = [], wide = false, cls = '' }) => {
    const close = () => { scrim.remove(); document.removeEventListener('keydown', onEsc, true); };
    const onEsc = (e) => { if (e.key === 'Escape' && scrim.isConnected) { e.stopPropagation(); close(); } };
    const btns = actions.map((a) => h('button', { type: 'button', class: `cx-btn${a.primary ? '' : a.danger ? ' cx-btn-danger' : ' cx-btn-q'}`, text: a.label, on: { click: async () => { if ((await a.run()) !== false) close(); } } }));
    const box = h('div', { class: `cx-modal cx-dlg${wide ? ' cx-dlg-wide' : ''} ${cls}`.trim(), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'cx-dlg-h' }, h('h3', { text: title }), h('button', { type: 'button', class: 'cx-ib', ta: 'cx.cv.close', on: { click: () => close() } }, ic('x'))),
      h('div', { class: 'cx-dlg-b' }, body), btns.length ? h('div', { class: 'cx-modal-row' }, btns) : null);
    const scrim = h('div', { class: 'cx-modal-scrim', on: { click: (e) => { if (e.target === scrim) close(); } } }, box);
    X.el.append(scrim);
    document.addEventListener('keydown', onEsc, true);
    return close;
  };
  X.prompt = (title, placeholder, value = '') => new Promise((resolve) => {
    const field = h('input', { class: 'cx-field', value, placeholder, 'aria-label': title });
    let done = false;
    const close = X.dialog({ title, body: [field], actions: [{ label: t('cx.cancel'), run: () => { done = true; resolve(''); } }, { label: t('cx.save'), primary: true, run: () => { done = true; resolve(field.value.trim()); } }] });
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done = true; resolve(field.value.trim()); close(); } });
    field.focus();
    setTimeout(() => { if (!done && !field.isConnected) resolve(''); }, 0);
  });
  X.readText = async (f) => {
    if (TEXT_EXT.test(f.name) || (f.type || '').startsWith('text/')) return f.text();
    if (DOC_EXT.test(f.name) && X.backend.extract) return (await X.backend.extract(f)).text || '';
    const s = await f.text();
    if (/\u0000/.test(s.slice(0, 2000))) throw new Error('binary');
    return s;
  };
  X.download = (name, blob) => {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  };
  let lastAnchor = null;
  X.el.addEventListener('click', (e) => { const b = e.target.closest?.('button'); if (b) lastAnchor = b; }, true);
  X.menuAt = (items) => X.menu(lastAnchor && lastAnchor.isConnected ? lastAnchor : X.input, items);

  /* ---------- scope: a project or an assistant ---------- */
  X.setScope = (s = {}) => {
    P.scope = { project: s.project || null, agent: s.agent || null };
    X.scope = P.scope;
    const cur = X.S.cur;
    const fits = cur && (P.scope.project ? cur.projectId === P.scope.project : true) && (P.scope.agent ? cur.agentId === P.scope.agent : !cur.agentId || !P.scope.project);
    if (!fits || (!P.scope.project && !P.scope.agent && cur?.agentId)) X.newChat();
    projects.paint();
    agents?.paint();
    X.paintList();
    X.paintChips();
    X.paintThread();
    if (P.scope.agent) { const a = agents?.byId(P.scope.agent); if (a?.effort) X.api().setEffort(a.effort); }
  };
  const projects = createProjects(X);
  const agents = engine ? createAgents(X) : null;
  const sideEl = h('div', { class: 'cx-secs' }, projects.el, agents?.el);
  projects.load();
  agents?.load();

  /* ---------- canvas ---------- */
  const canvas = createCanvas({
    host: X.el, backend: X.backend, toast: X.toast,
    onState: (open) => { X.el.dataset.canvas = open ? 'open' : 'closed'; },
    onSave: async (text, from) => {
      if (from && X.S.cur?.messages.includes(from)) await X.api().addAssistant({ content: text, title: X.S.cur.title });
      else await X.api().addAssistant({ content: text });
      X.toast(t('cx.cv.saved'));
    }
  });

  /* ---------- quick ask ---------- */
  const quick = createQuickAsk({ backend: X.backend, toChat: (text) => { X.newChat(); X.send(text); } });
  const onKey = (e) => { if (isQuickKey(e)) { e.preventDefault(); quick.isOpen ? quick.close() : quick.open(); } };
  document.addEventListener('keydown', onKey);
  const offLive = engine && X.backend.on ? X.backend.on('live', (f) => {
    // the global hotkey: the text selected in the other app comes along (src/live/selection.js)
    if (f?.type === 'live.hotkey' && f.data?.id === 'ask') quick.open(typeof f.data.selection === 'string' ? f.data.selection : '');
    else if (f?.type === 'reminder.fired') reminderFired(f.data || {});
  }) : null;

  /* ---------- voice notes: hold the microphone ---------- */
  if (X.micBtn) {
    let timer = 0;
    let rec = null;
    let held = false;
    const start = (e) => {
      if (e.button > 0 || X.S.busy) return;
      held = false;
      timer = setTimeout(() => {
        held = true;
        rec = recordVoiceNote();
        X.micBtn.classList.add('on', 'cx-rec');
        X.micBtn.setAttribute('aria-label', t('cx.vn.recording'));
        rec.started.catch((err) => { X.toast(err?.name === 'NotAllowedError' ? t('cx.micDenied') : t('cx.micFailed')); end(true); });
      }, HOLD_MS);
    };
    const end = async (cancel = false) => {
      clearTimeout(timer);
      if (!rec) return;
      const r = rec;
      rec = null;
      X.micBtn.classList.remove('on', 'cx-rec');
      X.micBtn.setAttribute('aria-label', t('cx.mic'));
      if (cancel) { r.cancel(); return; }
      const wav = await r.stop();
      if (!wav) { X.toast(t('cx.vn.short')); return; }
      await voiceNote(wav);
    };
    X.micBtn.addEventListener('pointerdown', start);
    X.micBtn.addEventListener('pointerup', () => end());
    X.micBtn.addEventListener('pointerleave', () => { if (rec) end(); else clearTimeout(timer); });
    // data-tt: the hint follows a language switch (i18n retranslate)
    X.micBtn.dataset.tt = 'cx.vn.hint';
    X.micBtn.setAttribute('title', t('cx.vn.hint'));
    // the click that ends a hold is not a dictation click
    X.micBtn.parentElement?.addEventListener('click', (e) => { if (held && X.micBtn.contains(e.target)) { e.stopPropagation(); e.preventDefault(); held = false; } }, true);
  }

  /** A recorded voice note: written by the local speech to text, sent and answered. */
  async function voiceNote(wav) {
    X.toast(t('cx.vn.writing'));
    try {
      const text = await transcribeWav(wav, locale());
      if (!text) { X.toast(t('cx.vn.empty')); return null; }
      P.voiceNext = true;
      try { await X.send(text); } finally { P.voiceNext = false; }
      return text;
    } catch (err) {
      X.toast(err?.code === 'needs_download' ? t('cx.micSetup') : (err?.message || t('cx.micFailed')));
      return null;
    }
  }

  /* ---------- reminders ---------- */
  async function reminderFired(d) {
    const text = d.error ? `${d.title}\n\n${t('cx.rem.failed')}` : d.text || d.title;
    X.toast(`${t('cx.rem.fired')}: ${d.title}`);
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(d.title || 'hivedesk', { body: String(text).slice(0, 200), tag: d.id });
    } catch { /* no notifications here */ }
    const content = `**${t('cx.rem.fired')}: ${d.title}**${d.ask && text !== d.title ? `\n\n${text}` : ''}`;
    const msg = { id: store.newId('m'), role: 'assistant', content, ts: Date.now(), reminder: { id: d.id, at: d.at } };
    if (d.convId && X.S.cur?.id === d.convId && !X.S.busy) { X.S.cur.messages.push(msg); await X.save(); X.paintThread(); return; }
    const conv = (d.convId && await store.get(d.convId)) || { id: d.convId || store.newId(), title: t('cx.rem.title'), titled: true, task: 'chat', created: Date.now(), updated: Date.now(), messages: [] };
    conv.messages.push(msg);
    conv.updated = Date.now();
    await store.put(conv);
    await X.reload();
  }

  async function remindersDialog() {
    const listEl = h('ul', { class: 'cx-rem-list' });
    const say = h('input', { class: 'cx-field cx-rem-say', tp: 'cx.rem.ph', 'aria-label': t('cx.rem.ph') });
    const preview = h('p', { class: 'cx-help cx-rem-preview', role: 'status' });
    const time = h('input', { class: 'cx-field cx-rem-time', type: 'time', value: '08:00', 'aria-label': t('cx.rem.time') });
    const repeat = h('select', { class: 'cx-field', 'aria-label': t('cx.rem.repeat') }, h('option', { value: 'daily', tx: 'cx.rem.daily' }), h('option', { value: 'once', tx: 'cx.rem.once' }));
    const paint = async () => {
      let list = [];
      try { list = (await X.backend.command('reminders.list', {})).reminders || []; } catch { /* none */ }
      listEl.replaceChildren(...list.map((r) => h('li', { class: `cx-rem${r.enabled ? '' : ' off'}`, dataset: { id: r.id } }, ic('clock'),
        h('div', { class: 'cx-rem-t' }, h('strong', { text: r.title }), h('span', { class: 'cx-help', text: whenText(r) })),
        h('button', { type: 'button', class: 'cx-btn cx-btn-s cx-btn-q cx-rem-try', tx: 'cx.rem.try', on: { click: async () => { await X.backend.command('reminders.run', { id: r.id }, { timeout: 10 * 60000 }).catch((err) => X.toast(err?.message)); paint(); } } }),
        h('button', { type: 'button', class: 'cx-ib', ta: 'cx.rem.delete', title: t('cx.rem.delete'), on: { click: async () => { await X.backend.command('reminders.remove', { id: r.id }); paint(); } } }, ic('trash')))));
      if (!list.length) listEl.append(h('li', { class: 'cx-sec-empty', tx: 'cx.rem.empty' }));
    };
    let parseTimer = 0;
    say.addEventListener('input', () => {
      clearTimeout(parseTimer);
      parseTimer = setTimeout(async () => {
        if (!say.value.trim()) { preview.textContent = ''; return; }
        const r = await X.backend.command('reminders.parse', { text: say.value }).catch(() => null);
        preview.textContent = r?.when ? `${whenText({ when: r.when })}: ${r.title}` : t('cx.rem.noTime');
        if (r?.when?.kind === 'daily') { time.value = `${String(r.when.hour).padStart(2, '0')}:${String(r.when.minute).padStart(2, '0')}`; repeat.value = 'daily'; }
      }, 300);
    });
    const add = async () => {
      const text = say.value.trim();
      if (!text) { say.focus(); return false; }
      const parsed = await X.backend.command('reminders.parse', { text }).catch(() => null);
      let when = parsed?.when;
      if (!when) {
        const [hh, mm] = time.value.split(':').map(Number);
        if (repeat.value === 'daily') when = { kind: 'daily', hour: hh || 0, minute: mm || 0 };
        else { const d = new Date(); d.setHours(hh || 0, mm || 0, 0, 0); if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1); when = { kind: 'once', at: d.getTime() }; }
      }
      try {
        await X.backend.command('reminders.add', { text, title: parsed?.title || text, when, lang: locale(), convId: X.S.cur?.id || null });
        say.value = '';
        preview.textContent = '';
        askNotify();
        paint();
      } catch (err) { X.toast(err?.message || t('cx.rem.noTime')); }
      return false;
    };
    say.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    X.dialog({ title: t('cx.rem.title'), wide: true, cls: 'cx-rem-dlg', body: [h('p', { class: 'cx-help', tx: 'cx.rem.help' }), say, preview, h('div', { class: 'cx-form-2' }, time, repeat), listEl], actions: [{ label: t('cx.rem.add'), primary: true, run: add }] });
    say.focus();
    paint();
  }

  const whenText = (r) => {
    const w = r.when || {};
    if (w.kind === 'daily') return t('cx.rem.everyDay', { time: `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}` });
    const at = new Date(w.at || r.next || Date.now());
    return t('cx.rem.onceAt', { time: at.toLocaleString(locale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' }) });
  };
  const askNotify = () => { try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch { /* none */ } };

  /** "todo dia às 8h me manda um resumo" typed in the chat: scheduled, and said so in the chat. */
  async function reminderFromChat(text) {
    const parsed = await X.backend.command('reminders.parse', { text }).catch(() => null);
    if (!parsed?.when) return false;
    const conv = X.ensureConv(text);
    P.pushUser(conv, { id: store.newId('m'), role: 'user', content: text, ts: Date.now() });
    const { reminder } = await X.backend.command('reminders.add', { text, title: parsed.title, when: parsed.when, ask: parsed.ask, lang: locale(), convId: conv.id });
    conv.messages.push({ id: store.newId('m'), role: 'assistant', content: t(reminder.ask ? 'cx.rem.setTask' : 'cx.rem.set', { what: reminder.title, when: whenText(reminder) }), ts: Date.now(), reminder: { id: reminder.id } });
    await X.save();
    X.paintThread();
    askNotify();
    return true;
  }

  /* ---------- deep research ---------- */
  async function research(question, files) {
    const conv = X.ensureConv(question);
    P.pushUser(conv, { id: store.newId('m'), role: 'user', content: question, ts: Date.now(), attachments: files.map((f) => ({ name: f.name, text: f.text })) });
    await X.save();
    X.paintThread();
    const steps = [];
    const project = P.scope.project ? projects.byId(P.scope.project) : conv.projectId ? projects.byId(conv.projectId) : null;
    const all = [...files, ...((project?.files) || [])].map((f) => ({ name: f.name, text: String(f.text || '').slice(0, 1_000_000) }));
    const reqId = `rs${Date.now().toString(36)}`;
    let sources = [];
    const out = await X.answerWith(async (onToken, signal, hooks) => {
      const off = X.backend.on('live', (f) => {
        if (f?.data?.reqId !== reqId) return;
        if (f.type === 'research.token') onToken(f.data.text || '');
        else if (f.type === 'research.step') { const line = stepLine(f.data); if (line) { steps.push(line); hooks.onThought(`${line}\n`); } if (f.data.phase === 'read') sources = f.data.sources || []; }
      });
      const stop = () => X.backend.command('assist.research.stop', { reqId }).catch(() => {});
      signal.addEventListener('abort', stop, { once: true });
      try {
        const r = await X.backend.command('assist.research', { reqId, question, lang: locale(), files: all, web: P.researchWeb, heading: t('cx.rs.sources') }, { timeout: 45 * 60000 });
        if (r?.stopped) return { text: '', stopped: true };
        hooks.onPhase?.({ phase: 'answering' });
        return { text: r.text || '' };
      } finally { off(); signal.removeEventListener('abort', stop); }
    });
    if (out?.msg) { out.msg.research = { steps, sources: sources.length, web: P.researchWeb }; await X.save(); X.paintThread(); }
    return out;
  }
  const SRC = { files: 'cx.rs.src.files', wiki: 'cx.rs.src.wiki', web: 'cx.rs.src.web' };
  const stepLine = (s) => {
    if (s.phase === 'plan' && s.questions) return t('cx.rs.questions', { list: s.questions.join(' | ') });
    if (s.phase === 'plan') return t('cx.rs.plan');
    if (s.phase === 'search') return s.error ? t('cx.rs.searchFailed', { source: t(SRC[s.source] || s.source) }) : t('cx.rs.search', { source: t(SRC[s.source] || s.source), q: s.question });
    if (s.phase === 'found') return t('cx.rs.found', { count: s.count || 0 });
    if (s.phase === 'write') return t('cx.rs.write');
    if (s.phase === 'done') return t('cx.rs.done', { count: s.sources || 0 });
    return '';
  };

  /* ---------- compare side by side ---------- */
  async function compare(text, attachments) {
    const conv = X.ensureConv(text);
    P.pushUser(conv, { id: store.newId('m'), role: 'user', content: text, ts: Date.now(), attachments });
    const history = X.history();
    const msg = { id: store.newId('m'), role: 'assistant', content: '', ts: Date.now(), compare: P.cmpEfforts.map((e) => ({ effort: e, text: '' })), picked: null, comparing: true };
    conv.messages.push(msg);
    await X.save();
    X.S.busy = true;
    X.S.ctrl = new AbortController();
    X.setBusy(true);
    let pending = false;
    const repaint = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; X.paintThread(); X.toBottom?.(); }); } };
    X.paintThread();
    try {
      for (const side of msg.compare) {
        if (X.S.ctrl.signal.aborted) break;
        side.busy = true;
        repaint();
        try {
          const r = await X.backend.chat({ messages: history, effort: side.effort, lang: locale(), convId: `${conv.id}:cmp`, ...P.chatExtra(conv, text), signal: X.S.ctrl.signal, onToken: (tk) => { side.text += tk; repaint(); } });
          if (typeof r?.text === 'string' && r.text) side.text = r.text;
        } catch (err) { if (!X.S.ctrl.signal.aborted) side.error = String(err?.message || err).slice(0, 300); }
        side.busy = false;
      }
    } finally {
      msg.comparing = false;
      X.S.busy = false;
      X.S.ctrl = null;
      X.setBusy(false);
      await X.save();
      X.paintThread();
    }
    return msg;
  }

  function compareView(m) {
    const cols = m.compare.map((side, k) => h('div', { class: `cx-cmp-col${m.picked === k ? ' on' : ''}`, dataset: { side: String(k) } },
      h('div', { class: 'cx-cmp-h' }, h('strong', { text: t(`effort.${side.effort}`) }), side.busy ? h('span', { class: 'cx-help', tx: 'cx.cmp.writing' }) : null),
      h('div', { class: 'cx-cmp-body cx-body', html: side.error ? '' : renderMarkdown(side.text || '', { streaming: !!side.busy }) }),
      side.error ? h('p', { class: 'cx-help', text: side.error }) : null,
      !m.comparing && m.picked == null && side.text ? h('button', { type: 'button', class: 'cx-btn cx-btn-s cx-cmp-pick', on: { click: () => pick(m, k) } }, ic('check'), h('span', { tx: 'cx.cmp.pick' })) : null));
    return h('div', { class: 'cx-cmp' }, h('p', { class: 'cx-cmp-t' }, ic('compare'), h('span', { tx: m.picked == null ? 'cx.cmp.title' : 'cx.cmp.picked' })), h('div', { class: 'cx-cmp-cols' }, cols));
  }

  async function pick(m, k) {
    m.picked = k;
    m.content = m.compare[k].text;
    await X.save();
    X.paintThread();
  }

  /* ---------- share and export a whole chat ---------- */
  function shareDialog(conv = X.S.cur) {
    if (!conv?.messages?.length) { X.toast(t('cx.sh.empty')); return; }
    const fmts = ['pdf', 'html', 'md'];
    let fmt = 'pdf';
    const radios = h('div', { class: 'cx-sh-fmts', role: 'radiogroup', 'aria-label': t('cx.sh.format') }, fmts.map((f) => h('label', { class: 'cx-check cx-sh-fmt' },
      h('input', { type: 'radio', name: 'cx-sh-fmt', value: f, checked: f === fmt, on: { change: () => { fmt = f; } } }), h('span', { tx: `cx.sh.${f}` }))));
    const hide = h('input', { type: 'checkbox', class: 'cx-sh-hide' });
    X.dialog({ title: t('cx.sh.title'), cls: 'cx-sh-dlg', body: [h('p', { class: 'cx-help', tx: 'cx.sh.help' }), radios, h('label', { class: 'cx-check' }, hide, h('span', { tx: 'cx.sh.hide' })), h('p', { class: 'cx-help', tx: 'cx.sh.hideHelp' })],
      actions: [{ label: t('cx.sh.go'), primary: true, run: async () => { await exportChat(conv, fmt, hide.checked); return true; } }] });
  }

  /** Makes the file and downloads it: { name, bytes }. */
  async function exportChat(conv, fmt, hide) {
    const labels = { you: t('cx.you'), assistant: 'hivedesk', untitled: t('cx.untitled'), sources: t('cx.rs.sources'), file: t('cx.sh.file'), copy: t('cx.copy'),
      email: t('cx.sh.r.email'), phone: t('cx.sh.r.phone'), cpf: 'CPF', cnpj: 'CNPJ', card: t('cx.sh.r.card'), ip: 'IP', address: t('cx.sh.r.address') };
    const date = new Date(conv.updated || Date.now()).toLocaleString(locale());
    const base = (conv.title || 'hivedesk').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'hivedesk';
    const md = chatMarkdown(conv, { hide, labels, date });
    if (fmt === 'md') { const b = new Blob([md], { type: 'text/markdown' }); X.download(`${base}.md`, b); return { name: `${base}.md`, bytes: b.size }; }
    if (fmt === 'html') { const b = new Blob([chatHtml(conv, { hide, labels, date, lang: locale() })], { type: 'text/html' }); X.download(`${base}.html`, b); return { name: `${base}.html`, bytes: b.size }; }
    if (!X.backend.makeFile) { X.toast(t('cx.sh.noPdf')); return null; }
    try {
      const f = await X.backend.makeFile({ format: 'pdf', name: `${base}.pdf`, content: md });
      const blob = f.blob || (f.url ? await (await fetch(f.url, { headers: net.token ? { authorization: `Bearer ${net.token}` } : {} })).blob() : f.bytes ? new Blob([f.bytes instanceof Uint8Array ? f.bytes : Uint8Array.from(atob(f.bytes), (c) => c.charCodeAt(0))], { type: 'application/pdf' }) : null);
      if (!blob) throw new Error('no file');
      X.download(f.name || `${base}.pdf`, blob);
      return { name: f.name || `${base}.pdf`, bytes: blob.size };
    } catch (err) { X.toast(t('cx.fileFailed', { format: 'PDF' }) + (err?.message ? ` ${err.message}` : '')); return null; }
  }

  /* ---------- features for the tools menu ---------- */
  const feats = {
    research: () => setMode('research'),
    compare: () => setMode('compare'),
    interactive: () => setMode('interactive'),
    shareChat: () => shareDialog(),
    quickAsk: () => quick.open(),
    canvasOpen: () => { const m = [...(X.S.cur?.messages || [])].reverse().find((x) => x.role === 'assistant' && x.content); canvas.open({ text: m?.content || '', title: X.S.cur?.title, msg: m }); },
    ...(engine ? { reminders: () => remindersDialog(), agents: () => agents.gallery() } : {})
  };
  for (const [k, fn] of Object.entries(feats)) if (!X.features[k]) X.features[k] = fn;

  function setMode(m) {
    P.mode = P.mode === m ? null : m;
    X.paintChips();
    X.input.placeholder = P.mode ? t(`cx.mode.${P.mode}.ph`) : t('cx.placeholder');
    X.input.focus();
  }

  /* ---------- hooks for app.js ---------- */
  Object.assign(P, {
    sideEl: sideEl,
    /** The chats of the open project or assistant. */
    filter(convs) {
      if (P.scope.project) return convs.filter((c) => c.projectId === P.scope.project);
      if (P.scope.agent) return convs.filter((c) => c.agentId === P.scope.agent);
      return convs;
    },
    scopeHead() { return P.scope.project ? projects.scopeHead(P.scope.project) : P.scope.agent ? agents?.scopeHead(P.scope.agent) : null; },
    /** A row of the side list: draggable onto a project, with its project or assistant mark. */
    row(row, c) {
      row.draggable = true;
      row.dataset.conv = c.id;
      row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-hivedesk-chat', c.id); e.dataTransfer.effectAllowed = 'move'; row.classList.add('cx-dragging'); });
      row.addEventListener('dragend', () => row.classList.remove('cx-dragging'));
      if (!P.scope.project && c.projectId) { const p = projects.byId(c.projectId); if (p) row.querySelector('.cx-item-b')?.prepend(h('span', { class: 'cx-item-tag', title: p.name }, ic('folder'))); }
      if (!P.scope.agent && c.agentId) { const a = agents?.byId(c.agentId); if (a) row.querySelector('.cx-item-b')?.prepend(h('span', { class: 'cx-item-tag', title: a.name }, ic(a.icon || 'spark'))); }
      // a search across chats shows the words that matched inside the messages
      const snip = X.S.query ? searchSnippet(c, X.S.query) : null;
      if (snip) row.querySelector('.cx-item-b')?.append(h('span', { class: 'cx-item-snip', text: snip }));
    },
    itemMenu(c) { return [projects.menuItem(c), { label: t('cx.sh.title'), icon: 'share', run: async () => shareDialog(await store.get(c.id)) }]; },
    empty() { return P.scope.agent ? agents?.empty(P.scope.agent) : null; },
    chips() {
      const out = [];
      if (P.scope.agent) { const a = agents?.byId(P.scope.agent); if (a) out.push(h('span', { class: 'cx-chip cx-chip-task cx-chip-agent' }, ic(a.icon || 'spark'), h('span', { text: a.name }), h('button', { type: 'button', class: 'cx-chip-x', ta: 'cx.ag.leave', on: { click: () => X.setScope({}) } }, ic('x')))); }
      if (P.scope.project) { const p = projects.byId(P.scope.project); if (p) out.push(h('span', { class: 'cx-chip cx-chip-task' }, ic('folder'), h('span', { text: p.name }), h('button', { type: 'button', class: 'cx-chip-x', ta: 'cx.proj.leave', on: { click: () => X.setScope({}) } }, ic('x')))); }
      if (P.editAt) out.push(h('span', { class: 'cx-chip cx-chip-task cx-chip-edit' }, ic('branch'), h('span', { tx: 'cx.br.editing' }), h('button', { type: 'button', class: 'cx-chip-x', ta: 'cx.cancel', on: { click: () => { P.editAt = null; X.input.value = ''; X.autosize(); X.paintChips(); } } }, ic('x'))));
      if (P.mode) {
        const chip = h('span', { class: `cx-chip cx-chip-task cx-chip-mode cx-mode-${P.mode}` }, ic({ research: 'search', compare: 'compare', interactive: 'chart' }[P.mode]), h('span', { tx: `cx.mode.${P.mode}` }));
        if (P.mode === 'research') chip.append(h('label', { class: 'cx-chip-opt' }, h('input', { type: 'checkbox', checked: P.researchWeb, on: { change: (e) => { P.researchWeb = e.target.checked; } } }), h('span', { tx: 'cx.rs.web' })));
        if (P.mode === 'compare') for (const k of [0, 1]) chip.append(h('select', { class: 'cx-chip-sel', 'aria-label': t(k ? 'cx.cmp.b' : 'cx.cmp.a'), on: { change: (e) => { P.cmpEfforts[k] = e.target.value; } } }, COMPARE_EFFORTS.map((e) => h('option', { value: e, selected: P.cmpEfforts[k] === e, text: t(`effort.${e}`) }))));
        chip.append(h('button', { type: 'button', class: 'cx-chip-x', ta: 'cx.remove', on: { click: () => setMode(P.mode) } }, ic('x')));
        out.push(chip);
      }
      return out;
    },
    /** Takes a message before the normal answer: reminders, research and compare. True when it did. */
    async intercept(text, ready) {
      if (P.mode === 'research' && engine) { await research(text, ready.filter((a) => a.text).map((a) => ({ name: a.name, text: a.text }))); return true; }
      if (P.mode === 'compare') { await compare(text, ready.map((a) => ({ name: a.name, text: a.text, pages: a.pages }))); return true; }
      if (engine && !ready.length && detectReminder(text)) return reminderFromChat(text).catch(() => false);
      return false;
    },
    /** Adds the person's message, as a new version when an earlier one is being edited. */
    pushUser(conv, msg) {
      if (P.voiceNext) { msg.voice = true; P.voiceNext = false; }
      const e = P.editAt;
      P.editAt = null;
      if (e && conv.messages[e.i]?.id === e.id) { forkAt(conv, e.i, msg); return; }
      conv.messages.push(msg);
    },
    /** Puts message i back in the box; sending it makes a new version and keeps the old one. */
    edit(i) {
      const m = X.S.cur?.messages[i];
      if (!m || m.role !== 'user' || X.S.busy) return;
      P.editAt = { i, id: m.id };
      X.input.value = m.content;
      X.S.attach = (m.attachments || []).filter((a) => a.text).map((a) => ({ name: a.name, text: a.text, pages: a.pages, kind: 'doc', size: a.text.length }));
      X.paintChips();
      X.autosize();
      X.input.focus();
      X.input.setSelectionRange(X.input.value.length, X.input.value.length);
    },
    onNewConv(conv) {
      if (P.scope.project) conv.projectId = P.scope.project;
      if (P.scope.agent) conv.agentId = P.scope.agent;
    },
    /** What a chat turn sends beside the messages: the assistant and the project's context. */
    chatExtra(conv, text = '') {
      const out = {};
      if (conv?.agentId) out.agent = conv.agentId;
      const p = conv?.projectId ? projects.byId(conv.projectId) : null;
      const parts = [p ? projectContext(p) : '', P.mode === 'interactive' || detectLive(text) ? LIVE_HINT : ''].filter(Boolean);
      if (parts.length) out.instructions = parts.join('\n\n');
      return out;
    },
    /** Extras of a message node: versions, sources, live results, compare, research steps. */
    decorate(node, m, i, body) {
      if (m.role === 'user') {
        if (m.voice) node.querySelector('.cx-bubble')?.prepend(h('span', { class: 'cx-vn-tag', title: t('cx.vn.tag') }, ic('mic')));
        return;
      }
      if (m.compare && (m.picked == null || m.comparing)) { body.replaceChildren(compareView(m)); return; }
      if (m.compare && m.picked != null) node.append(h('p', { class: 'cx-help cx-cmp-note' }, ic('compare'), h('span', { text: ` ${t('cx.cmp.chose', { effort: t(`effort.${m.compare[m.picked].effort}`) })}` })));
      if (m.cites?.length) node.append(h('div', { class: 'cx-cites', 'aria-label': t('cx.ag.cites') }, h('span', { class: 'cx-help', tx: 'cx.ag.cites' }), m.cites.map((c) => h('span', { class: 'cx-cite', title: c.quote || '' }, ic('file'), h('span', { text: c.file })))));
      if (m.research?.steps?.length) node.append(h('details', { class: 'cx-rs-steps' }, h('summary', {}, ic('search'), h('span', { text: ` ${t('cx.rs.stepsTitle', { count: m.research.steps.length })}` })), h('ol', {}, m.research.steps.map((s) => h('li', { text: s })))));
      if (!m.streaming && m.content) enhanceLive(body, { t });
    },
    /** Extra buttons of a message. */
    actions(row, m, i, body) {
      if (m.role === 'user') {
        const b = branchInfo(X.S.cur, i);
        if (b) {
          row.append(h('span', { class: 'cx-br', role: 'group', 'aria-label': t('cx.br.versions') },
            h('button', { type: 'button', class: 'cx-ib cx-br-prev', ta: 'cx.br.prev', title: t('cx.br.prev'), disabled: b.cur === 0 || X.S.busy, on: { click: () => goBranch(i, b.cur - 1) } }, ic('chevronL')),
            h('span', { class: 'cx-br-n', text: `${b.cur + 1}/${b.n}` }),
            h('button', { type: 'button', class: 'cx-ib cx-br-next', ta: 'cx.br.next', title: t('cx.br.next'), disabled: b.cur === b.n - 1 || X.S.busy, on: { click: () => goBranch(i, b.cur + 1) } }, ic('chevron'))));
        }
        return;
      }
      if (!m.content || m.compare && m.picked == null) return;
      const btn = (icon, key, run, cls = '') => h('button', { type: 'button', class: `cx-ib cx-act ${cls}`.trim(), ta: key, title: t(key), on: { click: run } }, ic(icon));
      const reading = btn('speaker', 'cx.speak', async (e) => {
        const el = e.currentTarget;
        if (el.classList.contains('on')) { stopReading(); return; }
        try { await readAloud({ body, lang: locale(), onState: (on) => el.classList.toggle('on', on) }); } catch (err) { X.toast(err?.code === 'needs_download' || err?.code === 'conflict' ? t('cx.speak.setup') : t('cx.speak.failed')); }
      }, 'cx-read');
      row.append(reading, btn('canvas', 'cx.cv.open', () => canvas.open({ text: m.content, title: X.S.cur?.title, msg: m }), 'cx-cv-open'));
      if (canvasWorthy(m.content) && i === X.S.cur.messages.length - 1 && !m.cvOffered) row.append(h('button', { type: 'button', class: 'cx-flag cx-flag-b cx-cv-offer', tx: 'cx.cv.offer', on: { click: () => { m.cvOffered = true; canvas.open({ text: m.content, title: X.S.cur?.title, msg: m }); } } }));
    },
    after(msg, r) {
      if (r?.cites?.length) msg.cites = r.cites.map(({ n, file, quote }) => ({ n, file, quote }));
      if (r?.agent?.name) msg.agent = r.agent.name;
      // a long document or long code opens by itself in the side editor once the answer is done
      if (!r?.blocked && !r?.stopped && !msg.compare && !msg.cvOffered && autoOpenWorthy(msg.content) && !canvas.isOpen) {
        msg.cvOffered = true;
        setTimeout(() => { if (X.S.cur?.messages?.includes(msg)) canvas.open({ text: msg.content, title: X.S.cur?.title, msg, focus: false }); }, 0);
      }
    },
    load() { projects.load(); agents?.load(); },
    // for the smoke test and other features
    canvas, quick, research, compare, exportChat, voiceNote, reminderFired, projects, agents, shareDialog, remindersDialog,
    /** Opens a project or an assistant ({ project } or { agent }), or the whole list ({}). */
    setScope: (s) => X.setScope(s),
    destroy() { document.removeEventListener('keydown', onKey); offLive?.(); quick.destroy(); }
  });

  async function goBranch(i, k) {
    if (X.S.busy || !switchBranch(X.S.cur, i, k)) return;
    await X.save();
    X.paintThread();
  }

  // the chat list follows a project change on the other side (a new project, a rename)
  store.onChange((e) => { if (e?.projects) projects.load(); });
  return P;
}

