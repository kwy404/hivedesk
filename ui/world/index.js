// Live info and location in the app: the settings section (live lookups on or off, where the person is: off,
// a typed city, or automatic with this device's position after a one-time permission and an approximate
// city from the internet address as the fallback), a clear indicator of what is in use, the chat feature
// behind "Set my city" under a weather card, and Ctrl K entries. The exact position is sent to the engine on
// this computer only (world.location.set); lookups use the city or coordinates rounded to about 1 km.
import { h, clear } from '../js/dom.js';
import { t, onLocale } from '../js/i18n.js';
import * as net from '../js/net.js';

const REFRESH_MS = 30 * 60 * 1000;
let lastState = null;
let watchTimer = 0;

const cmd = (type, data) => net.command(type, data, { timeout: 15000 });

/** Reads this device's position once (asks the person the first time; the browser keeps the answer). */
export function readPosition({ timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const g = globalThis.navigator?.geolocation;
    if (!g) { reject(Object.assign(new Error('no location on this device'), { code: 'unsupported' })); return; }
    g.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) => reject(Object.assign(new Error(err?.message || 'denied'), { code: err?.code === 1 ? 'denied' : 'unavailable' })),
      { enableHighAccuracy: false, timeout, maximumAge: 10 * 60 * 1000 });
  });
}

/** Sends the device position to the engine; tz is this device's zone. */
async function shareDevice() {
  const pos = await readPosition();
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* none */ }
  return cmd('world.location.set', { ...pos, tz });
}

/** Keeps the position fresh while location is automatic and the person already allowed it (no new prompt). */
async function keepFresh() {
  clearInterval(watchTimer);
  if (lastState?.settings?.location !== 'auto') return;
  let granted = false;
  try { granted = (await navigator.permissions?.query({ name: 'geolocation' }))?.state === 'granted'; } catch { granted = false; }
  if (!granted) return;
  const tick = () => shareDevice().catch(() => {});
  tick();
  watchTimer = setInterval(tick, REFRESH_MS);
}

/** "Location: automatic, from this device" for the indicator. */
export function locationLine(s) {
  const st = s?.settings || {};
  if (st.live === false) return t('world.ind.off');
  if (st.location === 'city' && st.city) return t('world.ind.city', { city: st.city });
  if (st.location === 'auto') return s?.device?.fresh ? t('world.ind.device') : t('world.ind.ip');
  return t('world.ind.none');
}

function section(ctx) {
  const sec = h('section', { class: 'set-sec set-world', 'aria-labelledby': 'set-world-h' });
  const note = h('p', { class: 'small muted', role: 'status' });
  const render = (s) => {
    lastState = s || lastState;
    const st = lastState?.settings || { live: true, location: 'off', city: '' };
    const city = h('input', { class: 'input', id: 'set-world-city', value: st.city || '', tp: 'world.set.cityPh', 'aria-label': t('world.set.city') });
    const saveCity = async () => { render(await cmd('world.settings', { location: 'city', city: city.value.trim() }).then(() => cmd('world.state', {}))); };
    clear(sec).append(...[
      h('h3', { id: 'set-world-h', tx: 'world.set.title' }),
      h('div', { class: 'set-row' },
        h('label', { class: 'grow', for: 'set-world-live' }, h('b', { tx: 'world.set.live' }), h('span', { tx: 'world.set.liveDesc' })),
        h('input', { type: 'checkbox', id: 'set-world-live', checked: st.live !== false, on: { change: async (e) => { await cmd('world.settings', { live: e.target.checked }); render(await cmd('world.state', {})); } } })),
      h('div', { class: 'set-row' },
        h('label', { class: 'grow', for: 'set-world-loc' }, h('b', { tx: 'world.set.location' }), h('span', { tx: 'world.set.locationDesc' }), h('span', { class: 'set-world-ind', text: locationLine(lastState) })),
        h('select', { class: 'input', id: 'set-world-loc', on: { change: async (e) => {
          const v = e.target.value;
          note.textContent = '';
          await cmd('world.settings', { location: v });
          if (v === 'auto') { try { await shareDevice(); } catch (err) { note.textContent = t(err.code === 'denied' ? 'world.set.denied' : 'world.set.noDevice'); } }
          render(await cmd('world.state', {}));
          keepFresh();
        } } }, ['off', 'auto', 'city'].map((v) => h('option', { value: v, selected: st.location === v, tx: `world.loc.${v}` })))),
      st.location === 'city' ? h('div', { class: 'set-row' }, city, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'world.set.save', on: { click: saveCity } })) : null,
      st.location === 'auto' && lastState?.device ? h('div', { class: 'set-row' }, h('span', { class: 'grow small muted', tx: 'world.set.deviceKept' }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'world.set.forget', on: { click: async () => { await cmd('world.location.forget', {}); render(await cmd('world.state', {})); } } })) : null,
      note].filter(Boolean));
  };
  render(null);
  cmd('world.state', {}).then(render).catch(() => { note.textContent = t('world.set.noEngine'); });
  const off = onLocale(() => render(null));
  ctx?.onDispose?.(off);
  return sec;
}

/** The same section as a small dialog (Chat mode, "Set my city" under a weather card). */
export async function openWorldSettings() {
  const { openDialog } = await import('../js/dialog.js');
  return openDialog({ titleKey: 'world.set.title', body: section(), cls: 'world-dlg' });
}

export function install() {
  (globalThis.hivedeskSettingsSections ||= []).push(section);
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const all = [{ group: t('world.set.title'), label: t('world.set.title'), icon: 'globe', chat: true, run: () => openWorldSettings() }];
    const s = String(q).toLowerCase();
    return s ? all.filter((c) => c.label.toLowerCase().includes(s)) : all;
  });
  globalThis.hivedeskChat?.addFeatures?.({ worldSettings: openWorldSettings });
  globalThis.hivedeskWorld = { open: openWorldSettings, readPosition };
  cmd('world.state', {}).then((s) => { lastState = s; keepFresh(); }).catch(() => {});
}
