// The side canvas of the chat: a long answer, a document or code opens in an editor beside the conversation.
// The person edits by hand, or selects a part and asks for a change ("make it shorter", "more formal") and only
// that part is rewritten. "Save to chat" puts the edited text back as a new answer; Copy and Download too.
import { h } from '../js/dom.js';
import { t, locale } from '../js/i18n.js';
import { ic } from './icons.js';

/** The text with [start, end) replaced. */
export function spliceText(full, start, end, repl) {
  const s = String(full || '');
  const a = Math.max(0, Math.min(s.length, start));
  const b = Math.max(a, Math.min(s.length, end));
  return s.slice(0, a) + repl + s.slice(b);
}

/** What the model gets to rewrite one part: the whole text for context, the part between markers, the request. */
export function rewriteMessages({ full, start, end, instruction, lang = 'en' }) {
  const s = String(full || '');
  const part = s.slice(start, end);
  const before = s.slice(Math.max(0, start - 1500), start);
  const after = s.slice(end, end + 1500);
  return [
    { role: 'system', content: `You edit one part of a text. Rewrite ONLY the part between <part> and </part> as asked. Answer with the new part alone: no quotes, no explanations, no markers, same format (Markdown or code) as the part. Keep the language of the part unless asked to translate. Locale of the person: ${lang}.` },
    { role: 'user', content: `Text around it:\n${before}<part>${part}</part>${after}\n\nRequest: ${instruction}\n\nThe part to rewrite:\n<part>${part}</part>` }
  ];
}

/** The model's answer as the new part: no reasoning, no markers, no wrapping quotes or fence the part did not have. */
export function cleanRewrite(text, part = '') {
  let s = String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/<\/?part>/g, '').trim();
  const fence = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(s);
  if (fence && !/^```/.test(String(part).trim())) s = fence[1];
  if (/^".*"$/s.test(s) && !/^".*"$/s.test(String(part).trim())) s = s.slice(1, -1);
  // keep the spacing around the part as it was
  const lead = /^\s*/.exec(part)[0];
  const tail = /\s*$/.exec(part)[0];
  return lead + s + tail;
}

/**
 * The new part while the model is still writing it: reasoning, markers, an opening fence or quote the part did not
 * have are left out, so the selection shows clean text as it streams in.
 */
export function partialRewrite(raw, part = '') {
  let s = String(raw || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/<\/?part>?/g, '').replace(/<\/?p(a(r(t)?)?)?$/, '').replace(/^\s+/, '');
  const p = String(part).trim();
  if (!/^```/.test(p)) s = s.replace(/^```[\w-]*\n?/, '').replace(/\n?`{1,3}$/, '');
  if (!/^"/.test(p)) s = s.replace(/^"/, '');
  return /^\s*/.exec(part)[0] + s;
}

/** The whole text while a part streams in, and where the new part ends (to keep it selected). */
export function mergeStream(full, start, end, raw, part) {
  const next = partialRewrite(raw, part);
  return { text: spliceText(full, start, end, next), selEnd: start + next.length };
}

/** Adds a version to the history (newest last), skipping one equal to the last, keeping at most max. */
export function addVersion(list, text, label, max = 30, at = Date.now()) {
  const out = Array.isArray(list) ? list.slice() : [];
  if (out.length && out[out.length - 1].text === text) return out;
  out.push({ text: String(text || ''), label: String(label || ''), at });
  while (out.length > max) out.splice(1, 1); // the original stays first
  return out;
}

/** A long document or long code: opens by itself beside the chat when the answer ends. */
export function autoOpenWorthy(md) {
  const s = String(md || '');
  return s.length > 3500 || /```[\w-]*\n[\s\S]{1500,}```/.test(s) || ((s.match(/^#{1,3}\s/gm) || []).length >= 4 && s.length > 1800);
}

/** Whether an answer is worth opening in the canvas by default (long, a document or code). */
export function canvasWorthy(md) {
  const s = String(md || '');
  return s.length > 1200 || /```[\w-]*\n[\s\S]{200,}```/.test(s) || (s.match(/^#{1,3}\s/gm) || []).length >= 3;
}

/**
 * @param {{ host: HTMLElement, backend: any, toast: (s: string) => void, onSave: (text: string, from: any) => Promise<void>|void, effort?: () => string, onState?: (open: boolean) => void }} o
 */
export function createCanvas(o) {
  let from = null;
  let busy = null;
  let versions = [];
  const kept = new WeakMap(); // the versions of each answer, so opening it again keeps them
  const titleEl = h('h2', { class: 'cx-cv-title' });
  const area = h('textarea', { class: 'cx-cv-text', spellcheck: 'true', 'aria-label': t('cx.cv.editor') });
  const ask = h('input', { class: 'cx-cv-ask', type: 'text', tp: 'cx.cv.askPh', 'aria-label': t('cx.cv.askPh') });
  const askBtn = h('button', { type: 'button', class: 'cx-btn cx-btn-s', on: { click: () => rewrite() } }, ic('spark'), h('span', { tx: 'cx.cv.ask' }));
  const hint = h('p', { class: 'cx-cv-hint', tx: 'cx.cv.hint' });
  const note = h('span', { class: 'cx-cv-note', role: 'status' });
  const histList = h('ol', { class: 'cx-cv-hlist' });
  const hist = h('div', { class: 'cx-cv-hist', hidden: true, role: 'dialog', 'aria-label': t('cx.cv.history') },
    h('div', { class: 'cx-cv-hist-h' }, ic('clock'), h('strong', { tx: 'cx.cv.history' })), histList);
  const histBtn = h('button', { type: 'button', class: 'cx-ib cx-cv-hbtn', ta: 'cx.cv.history', title: t('cx.cv.history'), 'aria-expanded': 'false', on: { click: () => toggleHistory() } }, ic('clock'));
  const quick = ['shorter', 'longer', 'formal', 'simpler', 'fix'].map((k) => h('button', { type: 'button', class: 'cx-chip-b', tx: `cx.cv.q.${k}`, on: { click: () => rewrite(t(`cx.cv.q.${k}.p`)) } }));
  const el = h('aside', { class: 'cx-canvas', 'aria-label': t('cx.cv.title'), hidden: true },
    h('div', { class: 'cx-cv-head' }, ic('file'), titleEl, h('span', { class: 'cx-grow' }), histBtn,
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.copy', title: t('cx.copy'), on: { click: () => copy() } }, ic('copy')),
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.cv.download', title: t('cx.cv.download'), on: { click: () => download() } }, ic('download')),
      h('button', { type: 'button', class: 'cx-ib cx-cv-close', ta: 'cx.cv.close', title: t('cx.cv.close'), on: { click: () => close() } }, ic('x'))),
    area, hist,
    h('div', { class: 'cx-cv-tools' }, hint, h('div', { class: 'cx-cv-quick' }, quick), h('div', { class: 'cx-cv-askrow' }, ask, askBtn), note,
      h('div', { class: 'cx-cv-foot' }, h('button', { type: 'button', class: 'cx-btn', on: { click: () => save() } }, ic('check'), h('span', { tx: 'cx.cv.save' })))));
  o.host.append(el);
  ask.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); rewrite(); } });
  area.addEventListener('keydown', (e) => { if (e.key === 'Escape' && busy) { busy.abort(); } });
  // a hand edit becomes a version when the person leaves the editor
  area.addEventListener('change', () => remember(t('cx.cv.v.edit')));

  function remember(label) {
    versions = addVersion(versions, area.value, label);
    if (from) kept.set(from, versions);
    if (!hist.hidden) paintHistory();
  }

  function paintHistory() {
    const fmt = (at) => { try { return new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
    histList.replaceChildren(...versions.map((v, i) => ({ v, i })).reverse().map(({ v, i }) => h('li', {},
      h('button', { type: 'button', class: `cx-cv-hitem${v.text === area.value ? ' on' : ''}`, dataset: { v: String(i) }, on: { click: () => restore(i) } },
        h('span', { class: 'cx-cv-hl', text: v.label }), h('span', { class: 'cx-cv-ht', text: fmt(v.at) }),
        h('span', { class: 'cx-cv-hp', text: v.text.replace(/\s+/g, ' ').slice(0, 90) })))));
  }

  function toggleHistory(show = hist.hidden) {
    hist.hidden = !show;
    histBtn.setAttribute('aria-expanded', String(show));
    if (show) paintHistory();
  }

  function restore(i) {
    const v = versions[i];
    if (!v || busy) return;
    remember(t('cx.cv.v.edit'));
    area.value = v.text;
    remember(t('cx.cv.v.restored'));
    note.textContent = t('cx.cv.restoredNote');
    toggleHistory(false);
    area.focus();
  }

  function open({ text, title, msg, focus = true } = {}) {
    from = msg || null;
    area.value = String(text || '');
    area.classList.toggle('cx-cv-code', /^```/.test(area.value.trim()) && area.value.trim().endsWith('```'));
    titleEl.textContent = title || t('cx.cv.title');
    note.textContent = '';
    versions = (from && kept.get(from)) || [];
    if (!versions.length) remember(t('cx.cv.v.original'));
    else remember(t('cx.cv.v.edit'));
    toggleHistory(false);
    el.hidden = false;
    o.onState?.(true);
    if (focus) { area.focus(); area.setSelectionRange(0, 0); }
    area.scrollTop = 0;
  }

  function close() {
    busy?.abort();
    el.hidden = true;
    o.onState?.(false);
  }

  /** Rewrites the selected part (the whole text when nothing is selected) with the request. */
  async function rewrite(instruction = ask.value.trim()) {
    if (busy || !instruction) { if (!instruction) ask.focus(); return; }
    const full = area.value;
    let start = area.selectionStart;
    let end = area.selectionEnd;
    if (end <= start) { start = 0; end = full.length; }
    const part = full.slice(start, end);
    if (!part.trim()) return;
    busy = new AbortController();
    remember(t('cx.cv.v.edit'));
    el.classList.add('cx-cv-busy');
    area.readOnly = true;
    note.textContent = t('cx.cv.working');
    // the new part streams into the selection as the model writes it
    let raw = '';
    let frame = 0;
    const show = () => {
      frame = 0;
      if (!busy) return;
      const m = mergeStream(full, start, end, raw, part);
      area.value = m.text;
      try { area.setSelectionRange(start, m.selEnd); } catch { /* not focused */ }
    };
    const onToken = (tk) => { raw += tk; if (!frame) frame = (globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16)))(show); };
    try {
      const r = await o.backend.chat({ messages: rewriteMessages({ full, start, end, instruction, lang: locale() }), effort: 'fast', lang: locale(), signal: busy.signal, onToken });
      if (busy.signal.aborted) throw Object.assign(new Error('stopped'), { code: 'stopped' });
      const next = cleanRewrite(r?.text || raw, part);
      if (!next.trim()) throw new Error(t('cx.cv.failed'));
      area.value = spliceText(full, start, end, next);
      area.setSelectionRange(start, start + next.length);
      remember(instruction.slice(0, 60));
      note.textContent = t('cx.cv.done');
      ask.value = '';
    } catch (err) {
      // a stopped or failed change leaves the text as it was
      area.value = full;
      note.textContent = err?.code === 'stopped' ? '' : t('cx.cv.failed');
    } finally {
      area.readOnly = false;
      el.classList.remove('cx-cv-busy');
      busy = null;
      area.focus();
    }
  }

  async function save() { remember(t('cx.cv.v.saved')); await o.onSave(area.value, from); note.textContent = t('cx.cv.saved'); }
  async function copy() { try { await navigator.clipboard.writeText(area.value); o.toast(t('cx.copied')); } catch { o.toast(t('cx.copyFailed')); } }
  function download() {
    const code = /^```([\w-]*)\n([\s\S]*?)\n```\s*$/.exec(area.value.trim());
    const ext = code ? ({ js: 'js', javascript: 'js', python: 'py', py: 'py', html: 'html', css: 'css', json: 'json', ts: 'ts', java: 'java', c: 'c', cpp: 'cpp', sql: 'sql', sh: 'sh', bash: 'sh' }[code[1].toLowerCase()] || 'txt') : 'md';
    const blob = new Blob([code ? code[2] : area.value], { type: 'text/plain' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${(titleEl.textContent || 'hivedesk').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'hivedesk'}.${ext}` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  return { el, open, close, rewrite, restore, toggleHistory, get versions() { return versions; }, get isOpen() { return !el.hidden; }, get text() { return area.value; }, area, ask };
}
