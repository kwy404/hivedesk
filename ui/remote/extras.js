// Remote screen extras: the scam warning (in the accept dialog, and once after the first unattended connection
// of a partner), the "being recorded" chip on the host bar, Record and Send a folder in the viewer, a notice when
// a folder arrives, and Wake-on-LAN for the person's own computers in the home window.
// The engine side is src/remote (folder.js, record.js, wol.js, desk.js notices).

import { h, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { notify } from '../js/notify.js';
import { openDialog } from '../js/dialog.js';
import { t, has, locale } from '../js/i18n.js';
import { format } from '/i18n/index.js';
import { EN } from '../phonectl/strings.js';
import { cmd, store, refresh, fmtSize } from './common.js';
import { startRecording } from './record.js';

/** A translated string of these extras (English until the language files are merged). */
export const tr2 = (k, p) => (has(k) ? t(k, p) : format(locale(), EN[k] ?? k, p || {}));

/* ---------- host: the accept dialog and the bar ---------- */

/** The warning shown above the permissions when a person (not an agent) asks to see this screen. */
export function scamNote(r) {
  if (r?.warn !== 'scam') return null;
  return h('div', { class: 'rd-scam', role: 'note' },
    h('span', { class: 'rd-scam-i', 'aria-hidden': 'true' }, icon('lock')),
    h('div', {}, h('b', { text: tr2('remote2.scam.title') }), h('p', { class: 'small', text: tr2('remote2.scam.ask') })));
}

/** The chip on the host bar while the partner records the session. */
export function recordedChip(x) {
  return x?.recorded ? h('span', { class: 'rd-chip warn', text: tr2('remote2.recorded', { name: x.name }) }) : null;
}

const shownNotices = new Set();
/** The notice after the first unattended connection of a partner: Stop (and turn unattended off) or It was me. */
export function showNotice(n) {
  if (!n || n.kind !== 'scam_warning' || shownNotices.has(n.id)) return;
  shownNotices.add(n.id);
  let dlg = null;
  const dismiss = () => net.command('remote.notice.dismiss', { id: n.id }).catch(() => {});
  const stop = async () => {
    dlg?.close();
    if (n.sessionId) await net.command('remote.stop', { sessionId: n.sessionId }).catch(() => {});
    await cmd('remote.unattended.set', { enabled: false }).catch(() => {});
    await dismiss();
    refresh();
  };
  const body = h('div', { class: 'rd-ask' },
    h('div', { class: 'rd-scam', role: 'alert' },
      h('span', { class: 'rd-scam-i', 'aria-hidden': 'true' }, icon('lock')),
      h('p', { text: tr2('remote2.scam.unattended', { name: n.name || n.address || '' }) })),
    h('div', { class: 'rd-actions' }, h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'btn btn-quiet', text: tr2('remote2.scam.ok'), on: { click: () => { dlg?.close(); } } }),
      h('button', { type: 'button', class: 'btn btn-bad', text: tr2('remote2.scam.stop'), on: { click: stop } })));
  dlg = openDialog({ title: tr2('remote2.scam.title'), body, cls: 'rd-dlg', onClose: dismiss });
}

/* ---------- viewer: Record and Send a folder ---------- */

async function pickFolder() {
  try {
    const r = await fetch(net.withToken('/api/desktop/bridge'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pickFolder', data: { title: tr2('remote2.folder.send') } }) });
    const p = (await r.json())?.result?.path;
    if (p) return p;
  } catch { /* a browser window has no native picker: ask for the path */ }
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', class: 'grow', placeholder: '/home/me/Documents', 'aria-label': tr2('remote2.folder.path') });
    let dlg = null;
    let value = null;
    const done = () => { value = input.value.trim() || null; dlg?.close(); };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); done(); } });
    dlg = openDialog({
      title: tr2('remote2.folder.send'), cls: 'rd-dlg', onClose: () => resolve(value),
      body: h('div', { class: 'rd-ask' }, h('label', { class: 'small muted', text: tr2('remote2.folder.path') }), h('div', { class: 'row' }, input,
        h('button', { type: 'button', class: 'btn btn-primary', text: tr2('remote2.folder.send'), on: { click: done } })))
    });
    setTimeout(() => input.focus(), 0);
  });
}

/**
 * The viewer's extra toolbar buttons. v is the viewer state (v.streams, v.current, v.view).
 * Returns { els, update(view), dispose() }.
 */
export function viewerExtras(sessionId, v) {
  let rec = null;
  const recBtn = h('button', { type: 'button', class: 'btn btn-xs btn-quiet rd-rec', 'aria-pressed': 'false' }, h('span', { class: 'rd-rec-dot', 'aria-hidden': 'true' }), h('span', { text: tr2('remote2.record.start') }));
  const folderBtn = h('button', { type: 'button', class: 'btn btn-xs btn-quiet', hidden: true, text: tr2('remote2.folder.send') });
  const paintRec = () => {
    recBtn.setAttribute('aria-pressed', String(!!rec));
    recBtn.lastChild.textContent = tr2(rec ? 'remote2.record.stop' : 'remote2.record.start');
  };
  const stopRec = async () => {
    const r = rec;
    rec = null;
    paintRec();
    if (!r) return;
    try {
      const out = await r.stop();
      if (out.error) notify({ title: tr2('remote2.record.failed', { message: out.error }), tone: 'bad' });
      else notify({ title: tr2('remote2.record.saved', { name: out.name || r.name }), body: out.path || '', tone: 'ok' });
    } catch (err) { notify({ title: tr2('remote2.record.failed', { message: err.message }), tone: 'bad' }); }
  };
  recBtn.addEventListener('click', async () => {
    if (rec) { await stopRec(); return; }
    const stream = v.streams[v.current] || v.streams[0];
    if (!stream) return;
    try { rec = await startRecording(stream, { sessionId }); paintRec(); } catch (err) { rec = null; paintRec(); notify({ title: tr2('remote2.record.failed', { message: err.message }), tone: 'bad' }); }
  });
  folderBtn.addEventListener('click', async () => {
    const p = await pickFolder();
    if (!p) return;
    notify({ title: tr2('remote2.folder.packing', { name: p.split(/[\\/]/).filter(Boolean).pop() || p }), tone: 'info' });
    await cmd('remote.folder.offer', { sessionId, path: p }).catch(() => {});
  });
  return {
    els: [recBtn, folderBtn],
    update(view) {
      const granted = view?.state === 'granted';
      recBtn.hidden = !granted || !v.streams.length;
      folderBtn.hidden = !granted || !view.files;
      if (!granted && rec) stopRec();
    },
    dispose() { if (rec) stopRec(); }
  };
}

/* ---------- home: Wake-on-LAN ---------- */

/** The "Wake up your computers" section of the remote home window. */
export function wolSection() {
  const list = h('div', { class: 'rd-wol-list' });
  const help = h('p', { class: 'small muted' });
  const name = h('input', { type: 'text', maxlength: '60', placeholder: tr2('remote2.wol.name'), 'aria-label': tr2('remote2.wol.name') });
  const mac = h('input', { type: 'text', maxlength: '17', class: 'rd-mono', placeholder: '00:11:22:33:44:55', 'aria-label': tr2('remote2.wol.mac') });
  const paint = async () => {
    let r;
    try { r = await net.command('remote.wol.list'); } catch { return; }
    const self = (r.self || [])[0];
    help.textContent = tr2('remote2.wol.help', { mac: self?.mac || '?' });
    const devices = r.devices || [];
    list.replaceChildren(...(devices.length ? devices.map((d) => h('div', { class: 'row rd-wol-item' },
      h('b', { class: 'grow', text: d.name || d.mac }), h('span', { class: 'small muted rd-mono', text: d.mac }),
      h('button', { type: 'button', class: 'btn btn-xs btn-primary', text: tr2('remote2.wol.wake'), on: { click: () => cmd('remote.wol.wake', { id: d.id }).then(() => notify({ title: tr2('remote2.wol.sent', { name: d.name || d.mac }), tone: 'ok' })).catch(() => {}) } }),
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', text: tr2('remote2.wol.remove'), on: { click: () => cmd('remote.wol.remove', { id: d.id }).then(paint).catch(() => {}) } })))
      : [h('p', { class: 'small muted', text: tr2('remote2.wol.none') })]));
  };
  const add = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: tr2('remote2.wol.add'), on: { click: () => {
    if (!mac.value.trim()) return;
    cmd('remote.wol.save', { device: { name: name.value.trim(), mac: mac.value.trim() } }).then(() => { name.value = ''; mac.value = ''; paint(); }).catch(() => {});
  } } });
  const sec = h('details', { class: 'rd-sec rd-wol' },
    h('summary', { text: tr2('remote2.wol.title') }), help, list, h('div', { class: 'row' }, name, mac, add));
  sec.addEventListener('toggle', () => { if (sec.open) paint(); });
  return sec;
}

/* ---------- live frames ---------- */

let installed = false;
/** Called once by the remote screen install(). */
export function installExtras() {
  if (installed) return;
  installed = true;
  net.on('live', (f) => {
    const d = f?.data || {};
    if (f?.type === 'remote.notice') refresh().then((s) => showNotice((s?.notices || []).find((n) => n.id === d.id)));
    else if (f?.type === 'remote.file' && d.kind === 'received') {
      net.command('remote.received').then((r) => {
        const last = (r?.received || [])[0];
        if (last?.folder === true) notify({ title: tr2('remote2.folder.got', { name: last.name, files: last.files ?? '' }), body: `${last.path || ''} ${last.size ? `(${fmtSize(last.size)})` : ''}`.trim(), tone: 'ok' });
      }).catch(() => {});
    }
  });
  // A notice the engine kept while no window was open.
  const pending = () => { for (const n of store.state?.notices || []) showNotice(n); };
  net.on('connection', (c) => { if (c.state === 'open') refresh().then(pending); });
}
