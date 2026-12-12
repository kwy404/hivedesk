// Continuity on the computer's window: once a phone is paired, the chats of Chat mode, the language and the
// default thinking effort follow the person to the phone and back (ui/chat/continuity.js, through this
// computer's engine, src/sync/index.js), files and pictures get "Send to the phone", and a file the phone
// sends shows up here with a Save button. Installed by ui/chat/shell.js.
import * as net from '../js/net.js';
import { t, locale, setLocale } from '../js/i18n.js';
import { h } from '../js/dom.js';
import * as store from './store.js';
import { createContinuity, sendFile } from './continuity.js';
import { defaultEffort, rememberEffort } from './effort-picker.js';

const KEY = 'hivedesk.sync.chats';
const SKEY = 'hivedesk.sync.settings';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

const OPS = { push: 'sync.chats.push', pull: 'sync.chats.pull' };

/** Bytes of a chat file or picture: its blob, a data URL or a same-origin link. */
export async function bytesOf(item) {
  if (item.blob) return new Uint8Array(await item.blob.arrayBuffer());
  const src = item.dataUrl || item.url;
  if (!src) throw Object.assign(new Error('nothing to send'), { code: 'bad_request' });
  const r = await fetch(src.startsWith('data:') ? src : net.withToken(src));
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { code: 'not_found' });
  return new Uint8Array(await r.arrayBuffer());
}

/**
 * @param {{ chat: any, addFeatures: (m: object) => void }} o
 */
export function installContinuity(o) {
  const c = createContinuity({
    store,
    call: (op, a) => net.command(OPS[op], a),
    state: { get: async () => read(KEY) || {}, set: async (s) => write(KEY, s) },
    settings: {
      read: () => ({ locale: locale(), effort: defaultEffort() }),
      apply: (k, v) => { if (k === 'locale') setLocale(v); else if (k === 'effort') rememberEffort(v); },
      load: async () => read(SKEY) || {},
      save: async (m) => write(SKEY, m),
      get: () => net.command('sync.settings.get'),
      put: (settings) => net.command('sync.settings.put', { settings })
    }
  });

  const features = {
    sendLabel: () => t('sync.send.phone'),
    async sendTo(item) {
      try {
        const bytes = await bytesOf(item);
        await sendFile({ call: (op, a) => net.command(`sync.file.${op}`, a), bytes, name: item.name || 'file', mime: item.mime });
        o.chat.toast?.(t('sync.sent.phone', { name: item.name || '' }));
      } catch {
        o.chat.toast?.(t('sync.err.send'));
      }
    }
  };

  /** A file from the phone: a notice with Save (a download of /api/sync/file). */
  function arrived(file) {
    const box = document.querySelector('.chat-layer') || document.body;
    const n = h('div', { class: 'cx-toast cx-arrived', role: 'status' },
      h('span', { text: t('sync.got.file', { name: file.name }) }), ' ',
      h('a', { class: 'cx-btn cx-btn-s', href: net.withToken(`/api/sync/file?id=${encodeURIComponent(file.fileId)}`), download: file.name,
        on: { click: () => { net.command('sync.file.done', { fileId: file.fileId }).catch(() => {}); setTimeout(() => n.remove(), 300); } } }, h('span', { text: t('sync.save') })));
    box.append(n);
    setTimeout(() => n.remove(), 30_000);
  }

  let paired = false;
  async function check() {
    const s = await net.command('phone.status').catch(() => null);
    const now = !!s?.phones?.length;
    if (now === paired) return;
    paired = now;
    if (paired) { o.addFeatures(features); c.start(); } else { o.addFeatures({ sendTo: null, sendLabel: null }); c.stop(); }
  }

  net.on('live', (f) => {
    if (f?.type === 'phone.changed') check();
    if (f?.type !== 'sync.changed' || !paired) return;
    const d = f.data || {};
    if (d.what === 'chats' || d.what === 'settings') c.syncNow();
    else if (d.what === 'file' && d.file?.to === 'pc' && d.file.from === 'phone') arrived(d.file);
  });
  net.on('hello', () => check());
  check();
  return c;
}
