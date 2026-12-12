// Chirp, routines and markets for the Android app over the phone session. The hub (src/phone/hub.js) has
// already checked the op against the phone's grants and its rate limit (ui/phone/core/grants.js EVERYDAY_OPS);
// here each op runs as the engine command of the same name, for the person who paired the phone, with two
// narrowings: routines.event only takes phone.* event names (charging, Wi-Fi, a notification, a place) and
// routines.settings from the phone may only pause or resume all routines.
//
// Live frames: once the app sends live.on, the chirp.*, routines.* and markets.* live frames of the engine
// are forwarded to that session as 'live' { type, data }, each only while its grant is on, small frames only,
// at most LIVE_PER_SECOND a second (typing and presence first to go).

import { EVERYDAY_OPS } from '../../ui/phone/core/grants.js';

export const LIVE_PER_SECOND = 25;
export const LIVE_MAX_CHARS = 60_000;
export const RESULT_MAX_CHARS = 900_000;
/** The phone events a routine may listen to (src/routines/engine.js trigger { type: 'phone', event }). */
export const PHONE_EVENTS = Object.freeze(['charging', 'unplugged', 'wifi', 'wifi_off', 'notification', 'battery_low']);

const fail = (code, message) => Object.assign(new Error(message), { code });

/** The grant a live frame needs, or null when phones never get it. */
export function liveGrant(type) {
  const t = String(type || '');
  if (t.startsWith('chirp.') || t.startsWith('favo.') || t.startsWith('broker.')) return 'chirp.read';
  if (t.startsWith('routines.')) return 'phone.routines';
  if (t.startsWith('markets.')) return 'phone.markets';
  return null;
}

/** Frames dropped first when a session is over its live budget. */
const CHATTY = new Set(['chirp.typing', 'chirp.presence', 'chirp.count']);

/**
 * A phone event for routines: a known name, small plain data. 'location' is the phone arriving at or leaving
 * the place of one routine (trigger { type: 'location', place, on }), checked on the phone against its place.
 */
export function cleanPhoneEvent(a = {}) {
  const raw = String(a.name || '').replace(/^phone\./, '');
  if (raw === 'location') {
    const d = a.data && typeof a.data === 'object' ? a.data : {};
    const routineId = typeof d.routineId === 'string' ? d.routineId.slice(0, 80) : '';
    if (!routineId) throw fail('bad_request', 'a location event names its routine');
    return { name: 'location', data: { routineId, on: d.on === 'leave' ? 'leave' : 'enter', via: 'phone' } };
  }
  if (!PHONE_EVENTS.includes(raw)) throw fail('bad_request', 'that phone event is not known');
  const d = a.data && typeof a.data === 'object' && !Array.isArray(a.data) ? a.data : {};
  const data = {};
  for (const [k, v] of Object.entries(d).slice(0, 12)) {
    if (!/^[a-zA-Z][\w]{0,30}$/.test(k)) continue;
    if (typeof v === 'string') data[k] = v.slice(0, 300);
    else if (typeof v === 'number' && Number.isFinite(v)) data[k] = v;
    else if (typeof v === 'boolean') data[k] = v;
  }
  return { name: `phone.${raw}`, data };
}

/**
 * @param {{ hub: any, run: (type: string, data: object) => Promise<any>, onLive?: (fn: (type: string, data: any) => void) => (() => void), now?: () => number }} o
 */
export function createEveryday(o) {
  const now = o.now || (() => Date.now());
  const subs = new Map(); // sessionId -> { rec, deviceId, sent: [times] }

  async function run(op, a = {}, who = {}) {
    const spec = EVERYDAY_OPS[op];
    if (!spec) throw fail('bad_request', 'unknown command');
    if (op === 'live.on') {
      if (who.rec) subs.set(who.rec.id, { rec: who.rec, deviceId: who.deviceId, sent: [] });
      return { on: true, topics: ['chirp.read', 'phone.routines', 'phone.markets'].filter((g) => who.grants?.[g] === true) };
    }
    let data = a && typeof a === 'object' ? a : {};
    if (op === 'routines.event') data = cleanPhoneEvent(data);
    if (op === 'routines.settings') {
      if (typeof data.paused !== 'boolean') throw fail('bad_request', 'from the phone, routines can only be paused or resumed');
      data = { paused: data.paused };
    }
    let result;
    try {
      result = await o.run(op, data);
    } catch (err) {
      // a part that is not loaded on this computer (Chirp, routines or markets)
      if (/unknown command|not found: command|no such command/i.test(String(err?.message || ''))) throw fail('unavailable', 'that part is not on this computer');
      throw err;
    }
    const size = JSON.stringify(result ?? {}).length;
    if (size > RESULT_MAX_CHARS) throw fail('too_large', 'that answer is too large for the phone');
    return result ?? {};
  }

  function forward(type, data) {
    const grant = liveGrant(type);
    if (!grant || !subs.size) return;
    let body = null;
    for (const [id, s] of subs) {
      const rec = s.rec;
      if (!rec || rec.session?.state !== 'open') { subs.delete(id); continue; }
      const phone = o.hub.store?.get?.(s.deviceId);
      if (!phone || phone.grants?.[grant] !== true) continue;
      const t = now();
      s.sent = s.sent.filter((x) => x > t - 1000);
      const budget = CHATTY.has(type) ? Math.floor(LIVE_PER_SECOND / 2) : LIVE_PER_SECOND;
      if (s.sent.length >= budget) continue;
      if (body === null) {
        const text = JSON.stringify(data ?? {});
        body = text.length > LIVE_MAX_CHARS ? { type, data: { big: true } } : { type, data: data ?? {} };
      }
      try { rec.session.send('live', body); s.sent.push(t); } catch { subs.delete(id); }
    }
  }

  const off = o.onLive ? o.onLive(forward) : null;
  return {
    run,
    forward,
    subscribers: () => subs.size,
    close() { off?.(); subs.clear(); }
  };
}
