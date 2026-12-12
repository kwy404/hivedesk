// The window side of the picture and video engines: commands, live job frames, file addresses, and the
// install card (what downloads, how big, from where, under which license) shown before anything downloads.
import { h } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, fmtBytes } from '../js/i18n.js';
import { openDialog } from '../js/dialog.js';

/** Commands that start work answer fast; long ones (the prompt writer) get more time. */
export const cmd = (type, data = {}, timeout = 60000) => net.command(type, data, { timeout });

/** The address of a gallery picture (download=1 asks the browser to save it). */
export const imageUrl = (id, download = false) => net.withToken(`/api/image/file?id=${encodeURIComponent(id)}${download ? '&download=1' : ''}`);
export const videoUrl = (id, download = false) => net.withToken(`/api/video/file?id=${encodeURIComponent(id)}${download ? '&download=1' : ''}`);

const watchers = new Map();
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  net.on('live', (f) => {
    const type = f?.type || '';
    const d = f?.data || {};
    if (!/^(image|video)\.(progress|done|error|download)$/.test(type)) return;
    const kind = type.split('.')[1];
    const key = kind === 'download' ? `dl:${d.id}` : d.jobId;
    for (const fn of watchers.get(key) || []) { try { fn(kind, d); } catch (err) { console.error(err); } }
    for (const fn of watchers.get('*') || []) { try { fn(type, d); } catch (err) { console.error(err); } }
  });
}

/**
 * Follows a job (or a download with key `dl:<id>`): fn(kind, data) with kind progress | done | error | download.
 * @returns {() => void} stop following
 */
export function watch(key, fn) {
  wire();
  if (!watchers.has(key)) watchers.set(key, new Set());
  watchers.get(key).add(fn);
  return () => { watchers.get(key)?.delete(fn); if (!watchers.get(key)?.size) watchers.delete(key); };
}

/** A job as a promise: resolves with the done data, rejects with the error frame. onProgress(data) while it runs. */
export function jobDone(jobId, onProgress) {
  return new Promise((resolve, reject) => {
    const stop = watch(jobId, (kind, d) => {
      if (kind === 'progress') onProgress?.(d);
      else if (kind === 'done') { stop(); resolve(d); }
      else if (kind === 'error') { stop(); reject(Object.assign(new Error(d.message || 'failed'), { code: d.code, hint: d.hint })); }
    });
  });
}

/** The plain message of a refusal answer (the two hard content blocks). */
export const refusalText = (r) => (r?.key && t(r.key) !== r.key ? t(r.key) : r?.message || t('im.err.refused'));

/** A plain message for an error code. */
export function errorText(err) {
  const code = err?.code || '';
  if (code === 'cancelled') return t('im.err.cancelled');
  if (code === 'out_of_memory') return t('im.err.memory');
  if (code === 'virtual_gpu') return t('im.err.virtualGpu');
  if (code === 'timeout') return t('im.err.timeout');
  return err?.message ? t('im.err.failed', { msg: err.message }) : t('im.err.failedPlain');
}

/**
 * The install card: asks the engine what would download (nothing downloads yet), shows it, and downloads only
 * after the user agrees. Resolves true once everything is in place, false when the user said no.
 * @param {{ kind: 'image' | 'video', id?: string, what?: string }} o
 */
export async function ensureInstalled(o) {
  const isVideo = o.kind === 'video';
  const req = isVideo ? { what: o.what || 'ffmpeg' } : (o.id ? { id: o.id } : {});
  const p = await cmd(isVideo ? 'video.install' : 'image.install', req);
  if (p.installed) return true;
  const items = p.items || [];
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const bar = h('div', { class: 'im-bar', hidden: true }, h('i'));
    const note = h('p', { class: 'im-note' });
    const list = h('ul', { class: 'im-dl-list' }, ...items.map((x) => h('li', null,
      h('b', { text: x.name || x.id || '' }), ' ', h('span', { class: 'im-muted', text: x.size || fmtBytes(x.bytes || 0) }),
      h('div', { class: 'im-muted im-small' }, t('im.install.license', { license: x.license?.name || x.license || '?' }), ' · ',
        ...(String(x.source || '').split(' ').filter(Boolean).slice(0, 2).map((s) => h('span', { class: 'im-src', text: s.replace(/^https:\/\//, '') })))))));
    const yes = h('button', { type: 'button', class: 'btn btn-primary', tx: 'im.install.yes' });
    const no = h('button', { type: 'button', class: 'btn', tx: 'im.install.no' });
    const body = h('div', { class: 'im-install' },
      h('p', { tx: isVideo ? (o.what === 'ai' ? 'im.install.videoAi' : 'im.install.video') : 'im.install.image', txArgs: { size: p.size || fmtBytes(p.bytes || 0) } }),
      list, h('p', { class: 'im-muted im-small', tx: 'im.install.privacy' }), bar, note, h('div', { class: 'im-row im-end' }, no, yes));
    const dlg = openDialog({ titleKey: 'im.install.title', body, onClose: () => finish(false) });
    no.addEventListener('click', () => dlg.close());
    yes.addEventListener('click', async () => {
      yes.disabled = true;
      bar.hidden = false;
      note.textContent = t('im.install.downloading');
      const id = isVideo ? items[0]?.id || o.what : p.id;
      const stop = watch(`dl:${id}`, (kind, d) => {
        if (d.error) { stop(); note.textContent = t('im.install.failed', { msg: d.hint || d.error }); yes.disabled = false; return; }
        if (d.total) bar.firstChild.style.width = `${Math.round((d.received / d.total) * 100)}%`;
        note.textContent = d.done ? t('im.install.done') : t('im.install.progress', { got: fmtBytes(d.received || 0), total: fmtBytes(d.total || 0) });
        if (d.done) { stop(); done = true; resolve(true); setTimeout(() => dlg.close(), 400); }
      });
      try {
        const r = await cmd(isVideo ? 'video.install' : 'image.install', { ...req, yes: true });
        if (r.installed) { stop(); done = true; resolve(true); dlg.close(); }
      } catch (err) { stop(); note.textContent = t('im.install.failed', { msg: err.message }); yes.disabled = false; }
    });
  });
}

/**
 * Runs a start command, handling the install card and refusals. Resolves with the start answer, or
 * { refused, text } or null when the user declined an install.
 */
export async function start(type, data, { kind = 'image' } = {}) {
  for (let i = 0; i < 3; i++) {
    const r = await cmd(type, data, 120000);
    if (r?.refused) return { refused: true, text: refusalText(r) };
    if (!r?.needsInstall) return r;
    // a video can need the picture engine first (what: 'image'), or ffmpeg, or the AI clip model
    const ok = kind === 'video' && r.what !== 'image' ? await ensureInstalled({ kind: 'video', what: r.what }) : await ensureInstalled({ kind: 'image', id: r.id });
    if (!ok) return null;
  }
  return null;
}
