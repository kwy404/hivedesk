// The phone's notifications on the computer (owner goal "read and answer phone notifications on the PC").
// The Android app reads its notifications only after the person turned on notification access for HiveDesk
// in Android's settings, and sends them only while the computer granted phone.alerts (src/phone/hub.js).
// They stay in memory here (never written to disk) and go away when the phone removes them, the person
// dismisses them, the grant is turned off or the phone is revoked. An answer typed on the computer goes back
// to the phone ('alert.reply'), which answers through the notification's own reply action.

import { EventEmitter } from 'node:events';

export const MAX_PER_PHONE = 50;
const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim().slice(0, max) : '');

/** One notification from the phone, cleaned: { key, app, title, text, at, canReply }. Null without a key. */
export function cleanAlert(a) {
  if (!a || typeof a !== 'object') return null;
  const key = clean(a.key, 200);
  if (!key) return null;
  const at = Number.isFinite(a.at) ? a.at : Date.now();
  return { key, app: clean(a.app, 60), pkg: clean(a.pkg, 120), title: clean(a.title, 160), text: clean(a.text, 2000), at, canReply: a.canReply === true };
}

export class PhoneAlerts extends EventEmitter {
  /** @param {{ send?: (deviceId: string, type: string, body: object) => number, now?: () => number }} o */
  constructor(o = {}) {
    super();
    this.send = o.send || (() => 0);
    this.now = o.now || (() => Date.now());
    this.byPhone = new Map(); // deviceId -> { name, items: Map(key -> alert) }
  }

  post(deviceId, name, a) {
    const al = cleanAlert(a);
    if (!al) throw Object.assign(new Error('a notification needs a key'), { code: 'bad_request' });
    let p = this.byPhone.get(deviceId);
    if (!p) { p = { name, items: new Map() }; this.byPhone.set(deviceId, p); }
    p.name = name || p.name;
    p.items.delete(al.key);
    p.items.set(al.key, { ...al, deviceId, phone: p.name, got: this.now() });
    while (p.items.size > MAX_PER_PHONE) p.items.delete(p.items.keys().next().value);
    this.emit('changed', { deviceId, key: al.key, kind: 'post' });
    return { key: al.key, count: p.items.size };
  }

  remove(deviceId, key) {
    const p = this.byPhone.get(deviceId);
    const had = !!p?.items.delete(String(key || ''));
    if (had) this.emit('changed', { deviceId, key, kind: 'remove' });
    return { removed: had };
  }

  /** Every notification, newest first. */
  list(deviceId = null) {
    const out = [];
    for (const [id, p] of this.byPhone) if (!deviceId || id === deviceId) out.push(...p.items.values());
    return out.sort((a, b) => b.at - a.at || b.got - a.got).map((x) => ({ ...x }));
  }

  /** The person at the computer answers one; the phone gets the text and replies through the notification. */
  reply(deviceId, key, text) {
    const it = this.byPhone.get(deviceId)?.items.get(String(key || ''));
    if (!it) throw Object.assign(new Error('that notification is gone'), { code: 'not_found' });
    if (!it.canReply) throw Object.assign(new Error('that notification cannot be answered'), { code: 'bad_request' });
    const t = clean(text, 2000);
    if (!t) throw Object.assign(new Error('type an answer first'), { code: 'bad_request' });
    const n = this.send(deviceId, 'alert.reply', { key: it.key, text: t });
    if (!n) throw Object.assign(new Error('the phone is not connected'), { code: 'offline' });
    return { sent: true };
  }

  /** Dismisses one on the computer and asks the phone to clear it too. */
  dismiss(deviceId, key) {
    const r = this.remove(deviceId, key);
    this.send(deviceId, 'alert.dismiss', { key: String(key || '').slice(0, 200) });
    return r;
  }

  /** The phone lost the grant or was revoked: all of its notifications go. */
  forget(deviceId) {
    if (this.byPhone.delete(deviceId)) this.emit('changed', { deviceId, kind: 'forget' });
  }
}
