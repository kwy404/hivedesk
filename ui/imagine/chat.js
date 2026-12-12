// Pictures and videos inside the chat. "crie uma imagem de..." writes a strong prompt (the chat model, or rules
// without one), makes the pictures with live progress and an honest time estimate, and shows them with save,
// edit, variations, upscale, regenerate and shape options. A follow-up like "agora deixa o fundo azul" changes
// only that on the last picture (the instruction editor when installed, else a close img2img pass). Photos sent
// with "crie uma imagem dessa pessoa na praia" become reference pictures that keep the same person or product.
// Videos: a plan the user can edit (scenes, captions, narration, shape), then progress and the MP4.
import { h } from '../js/dom.js';
import { createPlayer } from '../js/widgets/player.js';
import { t, locale, fmtBytes } from '../js/i18n.js';
import { openDialog } from '../js/dialog.js';
import { place as placeFloating } from '../js/position.js';
import { ii } from './icons.js';
import { cmd, start, jobDone, imageUrl, videoUrl, errorText, ensureInstalled, watch } from './api.js';
import { estimateWords, remaining, detectEdit, isEditRequest, editChain, mentionsReference, lastPicture, contextOf, ASPECT_CHOICES } from './logic.js';
import * as net from '../js/net.js';

/** The chat's live handle (features get it on every call; cards get it as a second argument). */
let chatApi = null;
const repaint = () => window.hivedeskChat?.chat?.refresh?.();

/**
 * Saves the conversation that holds a changed message and repaints the thread. When the user reopened that
 * conversation meanwhile (a fresh copy), the message is copied into the open one so nothing newer is lost.
 * @param {{ msg: object, conv: object }} holder
 */
async function persist(holder) {
  let conv = holder?.conv;
  if (!conv) return;
  const open = chatApi?.current;
  if (open && open !== conv && open.id === conv.id) {
    const m = open.messages.find((x) => x.id === holder.msg.id);
    if (m) { m.content = holder.msg.content; m.images = holder.msg.images; holder.msg = m; }
    holder.conv = conv = open;
  }
  try {
    const store = await import('/chat/store.js');
    conv.updated = Date.now();
    await store.put({ ...conv, messages: conv.messages.map(({ streaming, ...m }) => m) });
  } catch (err) { console.warn('[imagine] could not save the conversation', err?.message); }
  if (chatApi?.current === conv) repaint();
}

/** An assistant message made by a picture or video feature; returns { msg, conv } to update later. */
async function addMessage(chat, content, images) {
  const msg = await chat.addAssistant({ content, images });
  return { msg, conv: chat.current };
}

/** Finds the message and conversation that hold a card entry (cards get only their entry). */
function holderOf(entry) {
  const conv = chatApi?.current;
  const msg = conv?.messages?.find((m) => (m.images || []).includes(entry));
  return msg ? { msg, conv } : null;
}

/* ---------- jobs that live across repaints ---------- */

/** Running picture or video jobs by id: their last progress, so a repaint shows the same state. */
const jobs = new Map();

function track(jobId, holder, onDone) {
  const j = { fraction: 0, phase: 'waiting', startedAt: Date.now(), listeners: new Set() };
  jobs.set(jobId, j);
  const notify = () => { for (const fn of j.listeners) fn(j); };
  const stop = watch(jobId, (kind, d) => {
    if (kind === 'progress') { j.fraction = d.fraction || 0; j.phase = d.phase || d.stage || j.phase; j.step = d.step; j.steps = d.steps; j.index = d.index; j.count = d.count; j.scene = d.scene; j.scenes = d.scenes; notify(); return; }
    stop();
    jobs.delete(jobId);
    onDone(kind === 'done' ? d : null, kind === 'error' ? d : null).catch((err) => console.error(err)).finally(() => persist(holder));
  });
  return j;
}

/* ---------- making pictures ---------- */

let declinedEditor = false;

/** A new picture request: prompt writing, then generation. `req` may carry refs (reference pictures). */
async function makePictures(chat, text, req = {}) {
  const entry = { pending: true, phase: 'writing', prompt: text, startedAt: Date.now() };
  const holder = await addMessage(chat, t('im.chat.writing'), [entry]);
  let prompt = text, negative, aspect = req.aspect || null, brief = null;
  try {
    if (!req.raw) {
      const e = await cmd('image.enhance', { text, context: contextOf(chat.current?.messages?.slice(0, -2) || []) }, 120000);
      if (e.refused) return refuse(holder, e);
      prompt = e.prompt; negative = e.negative; aspect = aspect || e.aspect; brief = e.brief || null;
    }
  } catch { /* the plain request still makes a picture */ }
  return runPictureJob(holder, entry, 'image.generate', { prompt, negative, aspect: aspect || undefined, count: req.count || 1, size: req.size, refs: req.refs }, { request: text, brief });
}

function refuse(holder, r) {
  holder.msg.content = r.text || (r.key && t(r.key) !== r.key ? t(r.key) : r.message);
  holder.msg.images = [];
  return persist(holder);
}

/**
 * Starts a picture job for an entry of a message and follows it to the end.
 * @param {{ msg, conv }} holder
 * @param {object} entry the pending card entry (replaced by the results)
 */
async function runPictureJob(holder, entry, type, data, extra = {}) {
  let r;
  try { r = await start(type, data); } catch (err) {
    holder.msg.content = errorText(err);
    holder.msg.images = [];
    return persist(holder);
  }
  if (!r) { holder.msg.content = t('im.chat.notInstalled'); holder.msg.images = []; return persist(holder); }
  if (r.refused) return refuse(holder, r);
  if (r.plan?.route === 'close' && extra.closeNote) extra = { ...extra, note: extra.closeNote, doneNote: extra.closeDone };
  Object.assign(entry, { phase: 'waiting', jobId: r.jobId, estimate: r.estimate, count: r.count, startedAt: Date.now(), req: { type, data, ...extra } });
  holder.msg.content = extra.note || t(type === 'image.generate' ? 'im.chat.making' : 'im.chat.editing');
  await persist(holder);
  track(r.jobId, holder, async (done, error) => {
    const i = holder.msg.images.indexOf(entry);
    if (error) {
      Object.assign(entry, { pending: false, failed: true, error: errorText(error), phase: 'failed' });
      holder.msg.content = '';
      return;
    }
    const pics = (done.images || []).map((x) => ({ id: x.id, prompt: x.prompt || data.prompt, seed: x.seed, width: x.width, height: x.height, model: x.modelName || x.model, ms: x.ms, fromPhoto: x.fromPhoto, parent: x.parent || undefined, words: x.words || undefined, req: { type, data, ...extra } }));
    holder.msg.images.splice(i < 0 ? holder.msg.images.length : i, i < 0 ? 0 : 1, ...pics);
    const secs = Math.round((Date.now() - entry.startedAt) / 1000);
    holder.msg.content = extra.doneNote || t(pics.length > 1 ? 'im.chat.donePlural' : 'im.chat.done', { n: pics.length, s: secs });
  });
}

/** "agora deixa o fundo azul": the change only on the given picture. */
async function editPicture(chat, text, target) {
  const entry = { pending: true, phase: 'writing', prompt: text, startedAt: Date.now() };
  const holder = await addMessage(chat, t('im.chat.writing'), [entry]);
  let st = null;
  try { st = await cmd('image.status'); } catch { /* answered below */ }
  let e;
  try { e = await cmd('image.enhance', { text, edit: true, previous: target.prompt, withPhoto: !!target.fromPhoto }, 120000); } catch { e = { instruction: text, prompt: `${target.prompt ? `${target.prompt}, ` : ''}${text}` }; }
  if (e.refused) return refuse(holder, e);
  const input = target.id ? { imageId: target.id } : { image: target.dataUrl };
  let useEditor = !!st?.capabilities?.instruct;
  if (!useEditor && st?.recommendedEditor && !declinedEditor) {
    useEditor = await ensureInstalled({ kind: 'image', id: st.recommendedEditor.id }).catch(() => false);
    if (!useEditor) declinedEditor = true;
  }
  // The words mode (src/image/wordedit.js) takes the editor when installed, else a close redraw on this machine
  // with an automatic mask for the background, sky or clothes; the note says which way was taken.
  return runPictureJob(holder, entry, 'image.edit', { mode: 'words', ...input, prompt: text, basePrompt: target.prompt || e.prompt || undefined, preferClose: !useEditor || undefined },
    { request: text, closeNote: t('im.chat.editingClose'), closeDone: t('im.chat.doneClose') });
}

/* ---------- the cards ---------- */

function progressCard(entry) {
  const bar = h('div', { class: 'im-bar' }, h('i'));
  const line = h('div', { class: 'im-prog-t' });
  const sub = h('div', { class: 'im-muted im-small' });
  const stopBtn = h('button', { type: 'button', class: 'im-btn', ta: 'im.stop', title: t('im.stop') }, ii('stop'));
  stopBtn.addEventListener('click', () => { if (entry.jobId) cmd(entry.kind === 'video' ? 'video.cancel' : 'image.cancel', { jobId: entry.jobId }).catch(() => {}); });
  const box = h('div', { class: 'im-card im-prog', 'aria-live': 'polite' }, h('div', { class: 'im-prog-row' }, h('div', { class: 'im-shimmer' }), h('div', { class: 'im-grow' }, line, sub)), bar, h('div', { class: 'im-row' }, h('span', { class: 'im-grow' }), entry.jobId ? stopBtn : null));
  const est = estimateWords(entry.estimate, t);
  const paint = (j) => {
    const f = j?.fraction || 0;
    bar.firstChild.style.width = `${Math.max(2, Math.round(f * 100))}%`;
    const phase = entry.phase === 'writing' ? 'writing' : j?.phase || 'waiting';
    line.textContent = t(`im.phase.${['writing', 'waiting', 'loading', 'sampling', 'decoding', 'saved', 'upscaling', 'narration', 'scenes', 'render'].includes(phase) ? phase : 'working'}`, { i: (j?.index || 0) + 1, n: j?.count || entry.count || 1, step: j?.step || 0, steps: j?.steps || 0, scene: j?.scene || 0, scenes: j?.scenes || 0 });
    const left = j ? remaining(f, Date.now() - (j.startedAt || entry.startedAt)) : null;
    sub.textContent = left != null ? t('im.est.left', { s: left > 90 ? `${Math.round(left / 60)} min` : `${left} s` }) : est ? t('im.est.about', { e: est }) : '';
  };
  const j = entry.jobId ? jobs.get(entry.jobId) : null;
  if (entry.jobId && !j && entry.phase !== 'writing') {
    // the app was closed while it ran: the job is gone
    return stoppedCard(entry, t('im.chat.interrupted'));
  }
  paint(j);
  if (j) {
    const fn = (x) => { if (!box.isConnected) { j.listeners.delete(fn); return; } paint(x); };
    j.listeners.add(fn);
  }
  return box;
}

function stoppedCard(entry, text) {
  const retry = h('button', { type: 'button', class: 'im-btn im-btn-t' }, ii('retry'), h('span', { tx: 'im.retry' }));
  retry.addEventListener('click', () => {
    const holder = holderOf(entry);
    if (!holder || !entry.req) return;
    Object.assign(entry, { pending: true, failed: false, phase: 'waiting', error: undefined });
    if (entry.kind === 'video') return startVideo(holder, entry, entry.req.plan);
    runPictureJob(holder, entry, entry.req.type, entry.req.data, entry.req);
  });
  return h('div', { class: 'im-card im-failed' }, h('p', { text }), entry.req ? h('div', { class: 'im-row' }, retry) : null);
}

/** A finished picture with its actions. */
function pictureCard(im) {
  const src = imageUrl(im.id);
  const img = h('img', { class: 'im-pic', src, alt: im.prompt || '', loading: 'lazy', width: im.width || undefined, height: im.height || undefined });
  img.addEventListener('click', () => openEditorFor(im));
  const act = (icon, key, fn) => {
    const b = h('button', { type: 'button', class: 'im-btn', title: t(key), ta: key }, ii(icon));
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
    return b;
  };
  const save = h('a', { class: 'im-btn', href: imageUrl(im.id, true), download: `${im.id}.png`, title: t('im.save'), 'aria-label': t('im.save') }, ii('download'));
  const bar = h('div', { class: 'im-actions' },
    save,
    act('brush', 'im.edit', () => openEditorFor(im)),
    act('variations', 'im.variations', () => followUp(im, 'image.edit', { mode: 'variations', imageId: im.id, count: 4 }, 'im.chat.variations')),
    im.parent ? act('compare', 'media14.im.compare', () => compareDialog(im)) : null,
    act('upscale', 'im.upscale', () => followUp(im, 'image.upscale', { imageId: im.id }, 'im.chat.upscaling')),
    act('retry', 'im.regenerate', () => regenerate(im)),
    act('styleIc', 'im.shape', (b) => shapeMenu(b, im)));
  const holder = holderOf(im);
  const many = holder && holder.msg.images.filter((x) => x.id && !x.kind).length > 1;
  if (many) {
    const pick = act('check', 'im.pick', () => {
      for (const x of holder.msg.images) delete x.picked;
      im.picked = true;
      persist(holder);
    });
    if (im.picked) pick.classList.add('on');
    bar.append(pick);
  }
  const info = h('details', { class: 'im-info' }, h('summary', { tx: 'im.promptUsed' }),
    briefList(im.req),
    promptEditor(im),
    h('p', { class: 'im-muted im-small', text: [im.model, im.width && im.height ? `${im.width} x ${im.height}` : '', im.seed != null ? `seed ${im.seed}` : '', im.ms ? `${Math.round(im.ms / 1000)} s` : ''].filter(Boolean).join(' · ') }));
  return h('figure', { class: `im-card im-figure${im.picked ? ' im-picked' : ''}` }, img, bar, info);
}

/** Gallery record of a picture (prompt, parent, words) for the edit chain. */
async function pictureMeta(id) {
  const r = await fetch(net.withToken(`/api/image/file?id=${encodeURIComponent(id)}&meta=1`));
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/**
 * Before and after with a slider over the two pictures, and the chain of edits that led here (each step can be
 * the "before"), so chained edits keep their history.
 */
async function compareDialog(im) {
  const chain = await editChain(im.id, pictureMeta).catch(() => [{ id: im.id }]);
  let beforeId = chain[1]?.id || im.parent;
  const base = h('img', { class: 'imc-img', src: imageUrl(beforeId), alt: t('media14.im.before') });
  const top = h('img', { class: 'imc-img', src: imageUrl(im.id), alt: t('media14.im.after') });
  const over = h('div', { class: 'imc-over' }, top);
  const slider = h('input', { type: 'range', min: 0, max: 100, value: 50, class: 'imc-range', 'aria-label': t('media14.im.compare') });
  const set = () => { over.style.clipPath = `inset(0 0 0 ${slider.value}%)`; };
  slider.addEventListener('input', set);
  set();
  const steps = h('ol', { class: 'imc-steps' }, ...chain.slice(1).reverse().map((c) => {
    const b = h('button', { type: 'button', class: 'imc-step', title: c.words || c.prompt || '' }, h('img', { src: imageUrl(c.id), alt: '' }), h('span', { class: 'im-small', text: c.words || c.prompt || t('media14.im.original') }));
    b.addEventListener('click', () => { beforeId = c.id; base.src = imageUrl(c.id); });
    return h('li', {}, b);
  }));
  const body = h('div', { class: 'imc' },
    h('div', { class: 'imc-stage' }, base, over),
    h('div', { class: 'im-row imc-labels' }, h('span', { class: 'im-small', tx: 'media14.im.before' }), slider, h('span', { class: 'im-small', tx: 'media14.im.after' })),
    chain.length > 1 ? h('h3', { class: 'im-small', tx: 'media14.im.steps' }) : null, chain.length > 1 ? steps : null);
  openDialog({ titleKey: 'media14.im.compare', body, wide: true });
}

/** The brief the prompt writer made from the request (what was asked, subject, style, mood, details, words). */
function briefList(req) {
  const b = req?.brief;
  if (!b || typeof b !== 'object') return null;
  const rows = [['request', req.request], ['subject', b.subject], ['style', b.style], ['mood', b.mood], ['details', b.details],
    ['text', Array.isArray(b.text) ? b.text.map((x) => `"${x}"`).join(', ') : '']]
    .filter(([, v]) => v && String(v).trim());
  if (!rows.length) return null;
  return h('dl', { class: 'im-brief im-small' }, ...rows.flatMap(([k, v]) => [h('dt', { tx: `im.brief.${k}` }), h('dd', { text: String(v) })]));
}

/** The description that made the picture, editable: "Make again" uses the changed words as they are. */
function promptEditor(im) {
  const ta = h('textarea', { class: 'im-input im-small', rows: 3, ta: 'im.promptUsed' });
  ta.value = im.prompt || '';
  const go = h('button', { type: 'button', class: 'im-btn im-btn-t' }, ii('retry'), h('span', { tx: 'im.remake' }));
  go.addEventListener('click', () => {
    const p = ta.value.trim();
    if (p) regenerate(im, { prompt: p });
  });
  return h('div', { class: 'im-col' }, ta, h('div', { class: 'im-row im-end' }, go));
}

/** Variations and upscale answer in the same conversation as a new message. */
async function followUp(im, type, data, noteKey) {
  const c = chatApi;
  if (!c) return;
  const entry = { pending: true, phase: 'waiting', prompt: im.prompt, startedAt: Date.now() };
  const holder = await addMessage(c, t(noteKey), [entry]);
  return runPictureJob(holder, entry, type, data, { note: t(noteKey) });
}

function regenerate(im, change = {}) {
  const req = im.req?.type === 'image.generate' ? im.req.data : { prompt: im.prompt };
  const c = chatApi;
  if (!c) return;
  const data = { ...req, seed: undefined, count: 1, ...change };
  const entry = { pending: true, phase: 'waiting', prompt: data.prompt, startedAt: Date.now() };
  addMessage(c, t('im.chat.making'), [entry]).then((holder) => runPictureJob(holder, entry, 'image.generate', data, { request: im.req?.request, brief: im.req?.brief }));
}

function shapeMenu(anchor, im) {
  document.querySelector('.im-pop')?.remove();
  const pop = h('div', { class: 'im-pop', role: 'menu' },
    h('div', { class: 'im-pop-t', tx: 'im.shape' }),
    ...ASPECT_CHOICES.map((a) => {
      const b = h('button', { type: 'button', role: 'menuitem', class: 'im-pop-i' }, h('span', { class: 'im-aspect', style: aspectBox(a) }), h('span', { tx: `im.aspect.${a.replace(':', 'x')}` }));
      b.addEventListener('click', () => { pop.remove(); regenerate(im, { aspect: a }); });
      return b;
    }),
    (() => {
      const b = h('button', { type: 'button', role: 'menuitem', class: 'im-pop-i' }, ii('variations'), h('span', { tx: 'im.four' }));
      b.addEventListener('click', () => { pop.remove(); regenerate(im, { count: 4 }); });
      return b;
    })());
  document.body.append(pop);
  placeFloating(pop, anchor, { placement: 'bottom-start', fallbacks: ['top-start'], offset: 6 });
  const off = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
}

const aspectBox = (a) => {
  const [w, hh] = a.split(':').map(Number);
  const k = 16 / Math.max(w, hh);
  return `width:${Math.round(w * k)}px;height:${Math.round(hh * k)}px`;
};

async function openEditorFor(im) {
  const m = await import('./editor.js');
  m.openEditor({ imageId: im.id, prompt: im.prompt, fromPhoto: !!im.fromPhoto });
}

/* ---------- video ---------- */

async function makeVideoPlan(chat, text) {
  const entry = { kind: 'video-plan', pending: true, phase: 'writing', startedAt: Date.now() };
  const holder = await addMessage(chat, t('im.video.planning'), [entry]);
  let plan;
  try { plan = await cmd('video.plan', { text, context: contextOf(chat.current?.messages?.slice(0, -2) || []) }, 180000); } catch (err) {
    holder.msg.content = errorText(err);
    holder.msg.images = [];
    return persist(holder);
  }
  if (plan.refused) return refuse(holder, plan);
  Object.assign(entry, { pending: false, phase: 'draft', plan });
  holder.msg.content = t('im.video.planReady');
  return persist(holder);
}

function planCard(entry) {
  const plan = entry.plan;
  const box = h('div', { class: 'im-card im-plan' });
  const scenesEl = h('ol', { class: 'im-scenes' });
  const paintScenes = () => {
    scenesEl.replaceChildren(...plan.scenes.map((s, i) => {
      const prompt = h('textarea', { class: 'im-input', rows: 2, value: s.prompt, ta: 'im.video.scenePrompt' });
      prompt.value = s.prompt;
      prompt.addEventListener('input', () => { s.prompt = prompt.value; });
      const cap = h('input', { class: 'im-input', type: 'text', value: s.caption || '', tp: 'im.video.caption' });
      cap.addEventListener('input', () => { s.caption = cap.value; });
      const sec = h('input', { class: 'im-input im-num', type: 'number', min: 2, max: 20, value: s.seconds || 4, title: t('im.video.seconds') });
      sec.addEventListener('input', () => { s.seconds = Math.max(2, Math.min(20, Number(sec.value) || 4)); });
      const del = h('button', { type: 'button', class: 'im-btn', title: t('im.video.removeScene'), ta: 'im.video.removeScene', disabled: plan.scenes.length < 2 }, ii('trash'));
      del.addEventListener('click', () => { plan.scenes.splice(i, 1); paintScenes(); });
      return h('li', { class: 'im-scene' }, prompt, h('div', { class: 'im-row' }, cap, sec, h('span', { class: 'im-muted im-small', tx: 'im.video.sec' }), del));
    }));
  };
  paintScenes();
  const add = h('button', { type: 'button', class: 'im-btn im-btn-t' }, ii('plus'), h('span', { tx: 'im.video.addScene' }));
  add.addEventListener('click', () => { if (plan.scenes.length < 12) { plan.scenes.push({ prompt: '', caption: '', seconds: 4 }); paintScenes(); } });
  const narr = h('textarea', { class: 'im-input', rows: 3, tp: 'im.video.narrationPh' });
  narr.value = plan.narration || '';
  narr.addEventListener('input', () => { plan.narration = narr.value; });
  const size = h('select', { class: 'im-input' }, ...['landscape', 'portrait', 'square'].map((s) => h('option', { value: s, tx: `im.video.size.${s}`, selected: plan.size === s })));
  size.addEventListener('change', () => { plan.size = size.value; });
  const ai = h('input', { type: 'checkbox' });
  const aiNote = h('span', { class: 'im-muted im-small' });
  const aiRow = h('label', { class: 'im-row im-check' }, ai, h('span', { tx: 'im.video.ai' }), aiNote);
  ai.checked = !!plan.ai;
  ai.addEventListener('change', () => { plan.ai = ai.checked; });
  cmd('video.status').then((st) => {
    if (!st.ai?.available) { ai.disabled = true; aiNote.textContent = t(`im.video.aiNo.${st.ai?.reason || 'no_gpu'}`); }
    else aiNote.textContent = t('im.video.aiYes', { size: st.ai.model?.size || '' });
  }).catch(() => { ai.disabled = true; });
  const go = h('button', { type: 'button', class: 'btn btn-primary' }, h('span', { tx: 'im.video.make' }));
  go.addEventListener('click', () => {
    const holder = holderOf(entry);
    plan.scenes = plan.scenes.filter((s) => String(s.prompt || '').trim());
    if (!holder || !plan.scenes.length) return;
    const vid = { kind: 'video', pending: true, phase: 'waiting', startedAt: Date.now() };
    holder.msg.images.push(vid);
    entry.phase = 'used';
    startVideo(holder, vid, JSON.parse(JSON.stringify(plan)));
  });
  box.append(
    h('div', { class: 'im-plan-h' }, h('b', { text: plan.title || t('im.video.title') }), h('span', { class: 'im-muted im-small', tx: 'im.video.total', txArgs: { s: plan.scenes.reduce((n, s) => n + (Number(s.seconds) || 4), 0) } })),
    scenesEl, h('div', { class: 'im-row' }, add),
    h('label', { class: 'im-label', tx: 'im.video.narration' }), narr,
    h('div', { class: 'im-row' }, h('label', { class: 'im-label', tx: 'im.video.shape' }), size),
    aiRow,
    h('div', { class: 'im-row im-end' }, go));
  return box;
}

async function startVideo(holder, entry, plan) {
  const data = { scenes: plan.scenes.map((s) => ({ prompt: s.prompt, caption: s.caption, seconds: s.seconds, imageId: s.imageId })), narration: plan.narration || '', size: plan.size, ai: !!plan.ai, voice: locale() };
  let r;
  try { r = await start('video.make', data, { kind: 'video' }); } catch (err) {
    Object.assign(entry, { pending: false, failed: true, error: errorText(err), req: { plan } });
    return persist(holder);
  }
  if (!r) { Object.assign(entry, { pending: false, failed: true, error: t('im.chat.notInstalled'), req: { plan } }); return persist(holder); }
  if (r.refused) return refuse(holder, r);
  Object.assign(entry, { jobId: r.jobId, estimate: r.estimate, startedAt: Date.now(), req: { plan } });
  holder.msg.content = t('im.video.making', { e: estimateWords(r.estimate, t) || '?' });
  await persist(holder);
  track(r.jobId, holder, async (done, error) => {
    if (error) { Object.assign(entry, { pending: false, failed: true, error: errorText(error) }); return; }
    const v = done.video || {};
    Object.assign(entry, { pending: false, id: v.id, seconds: v.seconds, width: v.width, height: v.height, bytes: v.bytes, warnings: v.warnings });
    holder.msg.content = t('im.video.done', { s: Math.round((Date.now() - entry.startedAt) / 1000) });
  });
}

function videoCard(entry) {
  const v = createPlayer({ src: videoUrl(entry.id), title: entry.id, compact: true }).el;
  const dl = h('a', { class: 'im-btn im-btn-t', href: videoUrl(entry.id, true), download: `${entry.id}.mp4` }, ii('download'), h('span', { tx: 'im.video.download' }));
  const meta = [entry.seconds ? `${Math.round(entry.seconds)} s` : '', entry.width ? `${entry.width} x ${entry.height}` : '', entry.bytes ? fmtBytes(entry.bytes) : ''].filter(Boolean).join(' · ');
  return h('figure', { class: 'im-card im-figure' }, v, h('div', { class: 'im-actions' }, dl, h('span', { class: 'im-muted im-small', text: meta })),
    (entry.warnings || []).length ? h('p', { class: 'im-muted im-small', text: entry.warnings.join(' ') }) : null);
}

/** Renders one entry of a message's images (pictures, progress, video plans and videos). */
export function imageCard(im, chat) {
  if (chat) chatApi = chat;
  if (!im || typeof im !== 'object') return h('span');
  if (im.failed) return stoppedCard(im, im.error || t('im.err.failedPlain'));
  if (im.kind === 'video-plan') return im.pending ? progressCard(im) : im.phase === 'used' ? h('span', { class: 'im-hide' }) : planCard(im);
  if (im.kind === 'video') return im.pending ? progressCard(im) : videoCard(im);
  if (im.pending) return progressCard(im);
  if (im.id) return pictureCard(im);
  return h('img', { class: 'cx-img', src: im.url || im.dataUrl, alt: im.prompt || '', loading: 'lazy' });
}

/* ---------- entry points for the chat ---------- */

/** The quick card for the tools menu without text: describe, shape, how many. */
function quickCreate(chat) {
  const ta = h('textarea', { class: 'im-input', rows: 3, tp: 'im.quick.ph', 'data-autofocus': '' });
  let aspect = '1:1';
  let count = 1;
  const shapes = h('div', { class: 'im-seg', role: 'radiogroup', ta: 'im.shape' }, ...ASPECT_CHOICES.map((a) => {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(a === aspect), title: t(`im.aspect.${a.replace(':', 'x')}`) }, h('span', { class: 'im-aspect', style: aspectBox(a) }));
    b.addEventListener('click', () => { aspect = a; for (const x of shapes.children) x.setAttribute('aria-checked', String(x === b)); });
    return b;
  }));
  const counts = h('div', { class: 'im-seg', role: 'radiogroup', ta: 'im.count' }, ...[1, 2, 4].map((n) => {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(n === count), text: String(n) });
    b.addEventListener('click', () => { count = n; for (const x of counts.children) x.setAttribute('aria-checked', String(x === b)); });
    return b;
  }));
  const go = h('button', { type: 'button', class: 'btn btn-primary', tx: 'im.quick.go' });
  const body = h('div', { class: 'im-quick' }, ta, h('div', { class: 'im-row' }, h('span', { class: 'im-label', tx: 'im.shape' }), shapes), h('div', { class: 'im-row' }, h('span', { class: 'im-label', tx: 'im.count' }), counts),
    h('div', { class: 'im-row im-end' }, go));
  const dlg = openDialog({ titleKey: 'im.quick.title', body });
  const run = async () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    dlg.close();
    await chat.addUser(text);
    makePictures(chat, text, { aspect, count });
  };
  go.addEventListener('click', run);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run(); } });
}

/** The newest picture anywhere in the conversation (for "edit this picture: ..." after other messages). */
function anyPicture(messages) {
  for (let i = (messages || []).length - 1; i >= 0; i--) {
    const pics = (messages[i].images || []).filter((x) => x && x.id && !x.pending && !x.kind);
    if (pics.length) { const p = pics.find((x) => x.picked) || pics[0]; return { id: p.id, prompt: p.prompt || '', fromPhoto: !!p.fromPhoto }; }
  }
  return null;
}

/** The chat features this module adds (see ui/chat/app.js: features.image, video, editor, imageCard, route). */
export function chatFeatures() {
  return {
    image({ prompt, text, chat }) {
      chatApi = chat;
      if (prompt) return makePictures(chat, prompt);
      if (text) return chat.addUser(text).then(() => makePictures(chat, text));
      return quickCreate(chat);
    },
    video({ topic, text, chat }) {
      chatApi = chat;
      const what = topic || text;
      if (!what) { chat.toast(t('im.video.describe')); chat.focus(); return; }
      if (!topic && text) return chat.addUser(text).then(() => makeVideoPlan(chat, text));
      return makeVideoPlan(chat, what);
    },
    editor({ chat }) {
      chatApi = chat;
      import('./editor.js').then((m) => m.openEditor({}));
    },
    gallery({ chat }) {
      chatApi = chat;
      import('./gallery.js').then((m) => m.openGallery());
    },
    imageCard,
    /**
     * Takes a message before the text answer when it is a change to the last picture, or a new picture of the
     * person or product in the attached photos. Returns true when it handled the message.
     * @param {{ text: string, images?: Array<{ name: string, dataUrl: string }>, chat: object }} o
     */
    async route({ text, images = [], chat }) {
      chatApi = chat;
      if (!text) return false;
      const { detectImage, detectVideo } = await import('/chat/intents.js');
      // "passa a limpo" with a page photo is for the notebook reader (ui/absurd/index.js notebookRoute)
      if (images.length && (await import('../absurd/notebook-intent.js').catch(() => null))?.isNotebookRequest(text)) return false;
      const explicit = isEditRequest(text);
      if (images.length && explicit) {
        await chat.addUser(text, { attachments: images.map((a) => ({ name: a.name })) });
        editPicture(chat, text, { dataUrl: images[0].dataUrl, fromPhoto: true, prompt: '' });
        return true;
      }
      if (explicit) {
        const target = lastPicture(chat.current?.messages) || anyPicture(chat.current?.messages);
        await chat.addUser(text);
        if (!target) { await addMessage(chat, t('media14.im.attachToEdit'), []); return true; }
        editPicture(chat, text, target);
        return true;
      }
      if (images.length) {
        const wantsNew = detectImage(text);
        if (wantsNew && (mentionsReference(text) || images.length > 0)) {
          await chat.addUser(text, { attachments: images.map((a) => ({ name: a.name })) });
          makePictures(chat, wantsNew.prompt || text, { refs: images.map((a) => a.dataUrl) });
          return true;
        }
        if (detectEdit(text)) {
          await chat.addUser(text, { attachments: images.map((a) => ({ name: a.name })) });
          editPicture(chat, text, { dataUrl: images[0].dataUrl, fromPhoto: true, prompt: '' });
          return true;
        }
        return false;
      }
      if (detectImage(text) || detectVideo(text) || !detectEdit(text)) return false;
      const target = lastPicture(chat.current?.messages);
      if (!target) return false;
      await chat.addUser(text);
      editPicture(chat, text, target);
      return true;
    }
  };
}
