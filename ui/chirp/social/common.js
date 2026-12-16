// Shared pieces of the social tabs of Chirp (DMs, groups, love, Carreira, Fotos): the engine link, live frames,
// avatars, pictures and voice notes. The engine link can be swapped (tests run the views against the engine
// module in the same process).
import { h, icon } from '../../js/dom.js';
import * as net from '../../js/net.js';
import { t, fmtTime, fmtDate } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';

let link = {
  command: (type, data) => net.command(type, data, { timeout: 120000 }),
  on: (fn) => net.on('live', (f) => { if (f && typeof f.type === 'string') fn(f.type, f.data || {}); }),
  imageUrl: (id) => net.withToken(`/api/image/file?id=${encodeURIComponent(id)}`),
  tts: (body) => fetch('/api/voice/tts', { method: 'POST', headers: { 'content-type': 'application/json', ...(net.token ? { authorization: `Bearer ${net.token}` } : {}) }, body: JSON.stringify(body) }),
};
/** What the person is looking at right now (no toast for a chat already on screen). */
export const focus = { thread: null, group: null };

/** Replaces the engine link (tests). */
export function setLink(next) { link = { ...link, ...next }; }

export const cmd = (type, data = {}) => link.command(type, data);
/** Live frames whose type starts with one of the prefixes. Returns the unsubscribe function. */
export function onLive(prefixes, fn) {
  const list = Array.isArray(prefixes) ? prefixes : [prefixes];
  return link.on((type, data) => { if (list.some((p) => type === p || type.startsWith(`${p}.`))) fn(type, data); });
}

/** Shows an engine error as a short toast. */
export function oops(err) {
  try { notify({ title: t('chirp.social.error'), body: String(err?.message || err), tone: 'warn', timeout: 5000 }); } catch { console.warn(err); }
}
/** Runs a command, shows a failure, returns null on failure. */
export async function run(type, data) {
  try { return await cmd(type, data); } catch (err) { oops(err); return null; }
}

/** People known to the views: id -> { id, name, handle, avatarImageId }. */
export const people = new Map();
export async function loadPeople() {
  try {
    const r = await cmd('chirp.characters', {});
    for (const c of r?.cast || []) people.set(c.id, c);
  } catch { /* core without the command: names come from each list */ }
  return people;
}
export const nameOf = (id) => (id === 'me' ? t('chirp.social.you') : people.get(id)?.name || id || '');
export const handleOf = (id) => people.get(id)?.handle || id;

/** A round avatar: the character's portrait when ready, else initials. */
export function avatar(id, size = 36) {
  const p = people.get(id);
  const img = p?.avatarImageId || p?.avatar;
  const initials = String(id === 'me' ? t('chirp.social.you') : p?.name || id).split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
  return h('span', { class: 'cs-ava', style: { width: `${size}px`, height: `${size}px` }, 'aria-hidden': 'true' },
    img && typeof img === 'string' && !img.includes('/') ? h('img', { src: link.imageUrl(img), alt: '', loading: 'lazy' }) : initials);
}

export const when = (at) => {
  const d = new Date(at);
  return Date.now() - at < 20 * 3600e3 ? fmtTime(at) : fmtDate(d.getTime(), { dateStyle: 'short' });
};

/**
 * A picture of a post or message: image engine id, a file the user sent (socialMedia), or a placeholder while it
 * is being made.
 */
export function picture(media, { filter = 'none', cls = '' } = {}) {
  const box = h('div', { class: `cs-pic f-${filter} ${cls}` });
  if (!media) return box;
  if (media.status === 'pending') { box.classList.add('cs-pending'); box.append(icon('image'), h('span', { tx: 'chirp.social.making' })); return box; }
  if (media.status === 'failed') { box.classList.add('cs-pending'); box.append(icon('image'), h('span', { tx: 'chirp.social.noPicture' })); return box; }
  const img = h('img', { alt: '', loading: 'lazy' });
  if (media.imageId) img.src = link.imageUrl(media.imageId);
  else if (media.url) img.src = media.url;
  else if (media.socialMedia) cmd('chirp.dm.media', { id: media.socialMedia }).then((r) => { if (r?.url) img.src = r.url; }).catch(() => {});
  box.append(img);
  return box;
}
/** An audio clip the user recorded (voice note). */
export function audioOf(media) {
  const a = h('audio', { controls: true, preload: 'none', class: 'cs-audio' });
  if (media?.socialMedia) cmd('chirp.dm.media', { id: media.socialMedia }).then((r) => { if (r?.url) a.src = r.url; }).catch(() => {});
  return a;
}

let playing = null;
/** A voice note of a character: read aloud with the character's local voice (src/voice) when played. */
export function voiceNote(text, voice) {
  const btn = h('button', { type: 'button', class: 'cs-voice', ta: 'chirp.social.playVoice' }, icon('play'), h('span', { class: 'cs-wave', 'aria-hidden': 'true' }, Array.from({ length: 16 }, () => h('i'))), h('span', { class: 'cs-vlen', text: `0:${String(Math.min(59, Math.max(2, Math.round(String(text || '').length / 14)))).padStart(2, '0')}` }));
  btn.addEventListener('click', async () => {
    if (playing) { playing.pause(); playing = null; }
    btn.classList.add('on');
    try {
      const r = await link.tts({ text, voice: voice?.voice || undefined, lang: voice?.lang || undefined, rate: voice?.rate || 1 });
      if (!r.ok) throw new Error(t('chirp.social.noVoice'));
      const url = URL.createObjectURL(await r.blob());
      playing = new Audio(url);
      playing.onended = () => { btn.classList.remove('on'); URL.revokeObjectURL(url); };
      await playing.play();
    } catch (err) { btn.classList.remove('on'); oops(err); }
  });
  return h('div', { class: 'cs-vn' }, btn, h('details', { class: 'cs-transcript' }, h('summary', { tx: 'chirp.social.transcript' }), h('p', { text })));
}

/** Reads a picked file as base64 and uploads it. Returns the media ref { socialMedia, mime }. */
export function upload(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = async () => {
      try { resolve(await cmd('chirp.dm.upload', { data: String(r.result).replace(/^data:[^,]*,/, ''), mime: file.type })); } catch (err) { reject(err); }
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
/** Opens the file picker for a picture. */
export function pickPicture() {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', style: 'display:none' });
    inp.addEventListener('change', () => { resolve(inp.files?.[0] || null); inp.remove(); });
    document.body.append(inp);
    inp.click();
  });
}

/** Records a voice note from the microphone until stop() is called. */
export async function recordVoice() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream);
  const chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.start();
  return {
    stop: () => new Promise((resolve) => {
      rec.onstop = () => { for (const tr of stream.getTracks()) tr.stop(); resolve(new File(chunks, 'voice.webm', { type: (rec.mimeType || 'audio/webm').split(';')[0] })); };
      rec.stop();
    }),
  };
}

/** A small modal for forms (new group, poll, event, PIN). Resolves with the value of done() or null. */
export function sheet(title, build) {
  return new Promise((resolve) => {
    let closed = false;
    const close = (v) => { if (closed) return; closed = true; back.remove(); resolve(v); };
    const body = h('div', { class: 'cs-sheet-b' });
    const back = h('div', { class: 'cs-sheet-back', on: { click: (e) => { if (e.target === back) close(null); } } },
      h('div', { class: 'cs-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('div', { class: 'cs-sheet-h' }, h('b', { text: title }), h('button', { type: 'button', class: 'cs-ib', ta: 'chirp.social.close', on: { click: () => close(null) } }, icon('x'))), body));
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(null); });
    build(body, close);
    document.body.append(back);
    back.querySelector('input,textarea,button')?.focus();
  });
}

/** A button with an icon and a translated label. */
export const btn = (label, iconName, onClick, cls = 'btn btn-sm btn-quiet') =>
  h('button', { type: 'button', class: cls, on: { click: onClick } }, iconName ? icon(iconName) : null, label ? h('span', { tx: label }) : null);
/** An icon only button with a translated label for screen readers. */
export const ib = (label, iconName, onClick, extra = {}) => h('button', { type: 'button', class: 'cs-ib', ta: label, title: t(label), on: { click: onClick }, ...extra }, icon(iconName));
