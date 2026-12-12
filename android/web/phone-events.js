// Phone events as routine triggers: the charger plugged in or out, the battery getting low, Wi-Fi joined or
// left, a notification arriving (only with notification access, which the person turns on), and arriving at
// or leaving the place of a routine (only with the location permission, asked when such a routine exists).
// With the computer on, each event goes to it (routines.event, src/phone/everyday.js) and the computer runs
// the routine. With the computer off, routines whose actions are only notices run here: the phone shows the
// notice itself. This runs while the app is open or in memory: Android stops it when the app is closed
// (there is no background worker in this build).
// Pure: N (native.js), the routines list and send are injected (test/android/everyday.test.js).

export const POLL_MS = 60_000;
export const LOW_BATTERY = 0.15;
const R = 6371000;

/** Distance in meters between two points (haversine). */
export function meters(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The routines this phone can start: phone triggers and places with coordinates, enabled ones only. */
export function phoneRoutines(list = []) {
  const out = { phone: [], places: [] };
  for (const r of list || []) {
    if (!r || r.enabled === false || !r.trigger) continue;
    if (r.trigger.type === 'phone') out.phone.push(r);
    else if (r.trigger.type === 'location' && Number.isFinite(r.trigger.place?.lat) && Number.isFinite(r.trigger.place?.lon)) out.places.push(r);
  }
  return out;
}

/** Whether a routine can run on the phone alone: every action is a notice. */
export const runsHere = (r) => Array.isArray(r?.actions) && r.actions.length > 0 && r.actions.every((a) => a?.type === 'notify');

/** The text of a notice action with its {{placeholders}} filled from the event (unknown ones dropped). */
export function fillNotice(text, data = {}) {
  return String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (data[k] !== undefined && data[k] !== null ? String(data[k]) : '')).replace(/\s+/g, ' ').trim();
}

/**
 * @param {{ N: object, routines: () => any[], send: (name: string, data: object) => Promise<any>, online: () => boolean,
 *   notifyLocal: (n: { title: string, text: string, routineId: string }) => void, store?: Storage, now?: () => number }} o
 */
export function createPhoneEvents(o) {
  const now = o.now || (() => Date.now());
  const st = { charging: null, low: null, wifi: null, inside: {}, timer: null, offNet: null, alerts: false, geo: false, log: [] };
  try { st.inside = JSON.parse(o.store?.getItem('hd.ev.inside') || '{}') || {}; } catch { st.inside = {}; }

  /** One event: to the computer when it is there, else the notice-only routines run here. */
  async function fire(name, data = {}) {
    const ev = { name, data, at: now() };
    st.log = [ev, ...st.log].slice(0, 30);
    if (o.online()) {
      try { await o.send(name, data); return { via: 'computer' }; } catch { /* the computer went away: run here */ }
    }
    let ran = 0;
    const { phone, places } = phoneRoutines(o.routines());
    const hits = name === 'location'
      ? places.filter((r) => r.id === data.routineId && (r.trigger.on || 'enter') === data.on)
      : phone.filter((r) => `phone.${r.trigger.event}` === name && (!r.trigger.match || JSON.stringify(data).toLowerCase().includes(String(r.trigger.match).toLowerCase())));
    for (const r of hits) {
      if (!runsHere(r)) continue;
      for (const a of r.actions) o.notifyLocal({ title: fillNotice(a.title || r.name, data) || r.name, text: fillNotice(a.text, data), routineId: r.id });
      ran += 1;
    }
    return { via: 'phone', ran };
  }

  async function checkPower() {
    const p = await o.N.power().catch(() => ({}));
    if (typeof p?.charging === 'boolean') {
      if (st.charging !== null && p.charging !== st.charging) await fire(p.charging ? 'phone.charging' : 'phone.unplugged', { level: Math.round((p.level ?? 0) * 100) });
      st.charging = p.charging;
    }
    if (typeof p?.level === 'number') {
      const low = p.level <= LOW_BATTERY && !p.charging;
      if (st.low === false && low) await fire('phone.battery_low', { pct: Math.round(p.level * 100) });
      st.low = low;
    }
  }

  async function onNet(n) {
    if (n?.wifi === null || n?.wifi === undefined) return;
    if (st.wifi !== null && n.wifi !== st.wifi) await fire(n.wifi ? 'phone.wifi' : 'phone.wifi_off', {});
    st.wifi = n.wifi;
  }

  async function onPosition(p) {
    const { places } = phoneRoutines(o.routines());
    for (const r of places) {
      const pl = r.trigger.place;
      const inside = meters(p, pl) <= Math.max(100, Number(pl.radiusM) || 300) + Math.min(500, Number(p.acc) || 0) / 2;
      const was = st.inside[r.id];
      st.inside[r.id] = inside;
      if (was === undefined || was === inside) continue;
      await fire('location', { routineId: r.id, on: inside ? 'enter' : 'leave', place: pl.name || '' });
    }
    try { o.store?.setItem('hd.ev.inside', JSON.stringify(st.inside)); } catch { /* fine */ }
  }

  /** Starts or stops the watchers to match the routines there are (notifications and places only when needed). */
  async function sync() {
    const { phone, places } = phoneRoutines(o.routines());
    const wantAlerts = phone.some((r) => r.trigger.event === 'notification');
    if (wantAlerts !== st.alerts) {
      const access = wantAlerts ? await o.N.alertsAccess().catch(() => ({ granted: false })) : { granted: false };
      st.alerts = wantAlerts && access.granted === true;
      await o.N.watchAlerts(st.alerts ? (n) => { if (n?.kind !== 'remove') fire('phone.notification', { app: String(n.app || '').slice(0, 60), title: String(n.title || '').slice(0, 120), text: String(n.text || '').slice(0, 300) }); } : null);
    }
    const wantGeo = places.length > 0;
    if (wantGeo !== st.geo) {
      st.geo = wantGeo;
      o.N.watchPosition(wantGeo ? (p) => { onPosition(p).catch(() => {}); } : null);
    }
    return { alerts: st.alerts, geo: st.geo };
  }

  function start() {
    if (st.timer) return;
    checkPower().catch(() => {});
    st.timer = setInterval(() => { checkPower().catch(() => {}); }, POLL_MS);
    st.timer.unref?.();
    const n = o.N.network?.();
    if (n) st.wifi = n.wifi;
    st.offNet = o.N.onNetwork?.((x) => { onNet(x).catch(() => {}); }) || null;
    sync().catch(() => {});
  }

  function stop() {
    clearInterval(st.timer);
    st.timer = null;
    st.offNet?.();
    st.offNet = null;
    if (st.alerts) o.N.watchAlerts(null);
    if (st.geo) o.N.watchPosition(null);
    st.alerts = false;
    st.geo = false;
  }

  return { start, stop, sync, fire, checkPower, onNet, onPosition, get log() { return st.log; }, get state() { return st; } };
}
