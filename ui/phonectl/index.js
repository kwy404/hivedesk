// Phone and computer: the panel where the person decides what each paired phone may do here (mouse and keyboard,
// notifications), sees its notifications and answers them, and drives an Android phone from this computer
// (src/phone/adb.js: the screen in this window, taps, typing, keys, files; scrcpy for a smooth mirror).
// The bar on top of everything ("Pixel is controlling this computer", Disconnect) lives in ./indicator.js.
// Reached from the chat tools, Ctrl K and the Dev desk dock.
import { h, clear, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, has } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { EN } from './strings.js';
import { installIndicator } from './indicator.js';

/** A translated string, falling back to the English of this panel until the language files are merged. */
export const tr = (k, p) => {
  if (has(k)) return t(k, p);
  const s = EN[k] ?? k;
  return p ? s.replace(/\{(\w+)\}/g, (m, x) => (x in p ? String(p[x]) : m)) : s;
};

const listeners = new Set();
let liveOff = null;
function watchLive() {
  if (liveOff) return;
  liveOff = net.on('live', (f) => {
    if (!f || typeof f.type !== 'string' || !(f.type.startsWith('phone.') || f.type === 'phone.changed')) return;
    for (const fn of listeners) { try { fn(f.type, f.data || {}); } catch (err) { console.error(err); } }
  });
}

const failed = (err) => notify({ title: tr('phonectl.error', { message: err?.message || String(err) }), tone: 'bad' });
const cmd = (type, data) => net.command(type, data).catch((err) => { failed(err); throw err; });

/* ---------- tab: the phone as mouse and keyboard ---------- */
async function paintPhones(pane) {
  const [st, inp] = await Promise.all([call('phone.status', {}, { quiet: true }), call('phone.input.status', {}, { quiet: true })]);
  const phones = st?.phones || [];
  const active = new Map((inp?.active || []).map((a) => [a.deviceId, a]));
  clear(pane).append(...[
    h('p', { class: 'wp-muted', text: tr('phonectl.intro') }),
    h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => globalThis.hivedeskPhone?.open?.() } }, icon('qr'), h('span', { text: tr('phonectl.pair') }))),
    phones.length ? null : h('p', { class: 'wp-empty', text: tr('phonectl.none') }),
    ...phones.map((p) => {
      const a = active.get(p.deviceId);
      const toggle = (grant, key) => {
        const input = h('input', { type: 'checkbox', checked: p.grants?.[grant] === true, on: { change: () => cmd('phone.grants', { deviceId: p.deviceId, grants: { [grant]: input.checked } }).then(() => paintPhones(pane)).catch(() => { input.checked = !input.checked; }) } });
        return h('label', { class: 'pc-check' }, input, h('span', { text: tr(key) }));
      };
      return h('div', { class: 'wp-card pc-phone' },
        h('div', { class: 'pc-head' }, icon('phone'), h('b', { class: 'pc-name', text: p.name || 'Phone' }),
          h('span', { class: `pc-dot ${p.online ? 'on' : ''}`, text: tr(p.online ? 'phonectl.online' : 'phonectl.offline') })),
        toggle('phone.input', 'phonectl.allow.input'),
        toggle('phone.alerts', 'phonectl.allow.alerts'),
        ...[
          a ? h('div', { class: `pc-live ${a.paused ? 'paused' : ''}`, role: 'status' },
            h('span', { class: 'grow', text: tr(a.paused ? 'phonectl.paused' : 'phonectl.active', { name: a.name }) }),
            a.paused ? h('button', { type: 'button', class: 'btn btn-xs', text: tr('phonectl.resume'), on: { click: () => cmd('phone.input.resume', { deviceId: p.deviceId }).then(() => paintPhones(pane)) } }) : null,
            h('button', { type: 'button', class: 'btn btn-xs btn-bad', text: tr('phonectl.disconnect'), on: { click: () => cmd('phone.input.stop', { deviceId: p.deviceId }).then(() => paintPhones(pane)) } })) : null,
          p.grants?.['phone.input'] ? h('p', { class: 'small wp-muted', text: tr('phonectl.howto') }) : null
        ].filter(Boolean));
    })
  ].filter(Boolean));
}

/* ---------- tab: the phone's notifications ---------- */
async function paintAlerts(pane) {
  const [r, st] = await Promise.all([call('phone.alerts', {}, { quiet: true }), call('phone.status', {}, { quiet: true })]);
  const list = r?.alerts || [];
  const anyOn = (st?.phones || []).some((p) => p.grants?.['phone.alerts']);
  clear(pane);
  if (!list.length) { pane.append(h('p', { class: 'wp-empty', text: tr(anyOn ? 'phonectl.alerts.none' : 'phonectl.alerts.off') })); return; }
  pane.append(h('div', { class: 'pc-alerts' }, ...list.map((a) => {
    const box = h('input', { type: 'text', class: 'grow', maxlength: '2000', placeholder: tr('phonectl.alerts.reply'), 'aria-label': tr('phonectl.alerts.reply') });
    const send = async () => {
      const text = box.value.trim();
      if (!text) return;
      await cmd('phone.alerts.reply', { deviceId: a.deviceId, key: a.key, text }).then(() => { box.value = ''; notify({ title: tr('phonectl.alerts.sent'), tone: 'ok' }); }).catch(() => {});
    };
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } e.stopPropagation(); });
    return h('div', { class: 'wp-card pc-alert' },
      h('div', { class: 'pc-head' }, icon('bell'), h('b', { class: 'pc-name', text: a.app || a.phone }), h('span', { class: 'small wp-muted', text: new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })),
      a.title ? h('div', { class: 'pc-title', text: a.title }) : null,
      a.text ? h('div', { class: 'pc-text', text: a.text }) : null,
      h('div', { class: 'wp-row pc-actions' }, ...[
        a.canReply ? box : null,
        a.canReply ? h('button', { type: 'button', class: 'btn btn-xs btn-primary', text: tr('phonectl.alerts.send'), on: { click: send } }) : null,
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', text: tr('phonectl.alerts.dismiss'), on: { click: () => cmd('phone.alerts.dismiss', { deviceId: a.deviceId, key: a.key }).then(() => paintAlerts(pane)).catch(() => {}) } })
      ].filter(Boolean)));
  })));
}

/* ---------- tab: control the Android phone from here ---------- */
const PHONE_KEYS = { Enter: 'enter', Backspace: 'backspace', Delete: 'delete', Tab: 'tab', Escape: 'back', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function mirrorView(serial, S) {
  const img = h('img', { class: 'pc-screen', alt: '', draggable: 'false' });
  const typing = h('input', { type: 'text', class: 'pc-type', placeholder: tr('phonectl.adb.typeHere'), 'aria-label': tr('phonectl.adb.typeHere'), autocomplete: 'off' });
  let size = { width: 1080, height: 2400 };
  let busy = false;
  let timer = null;
  let down = null;
  const shot = async () => {
    if (busy || !img.isConnected) return;
    busy = true;
    try {
      const r = await net.command('phone.adb.screen', { serial }, { timeout: 20000 });
      size = { width: r.width, height: r.height };
      img.src = `data:image/png;base64,${r.png}`;
    } catch (err) { S.err = err.message; } finally { busy = false; }
  };
  const loop = () => { clearTimeout(timer); if (!img.isConnected) return; shot().finally(() => { timer = setTimeout(loop, 700); }); };
  const at = (e) => { const b = img.getBoundingClientRect(); return { x: ((e.clientX - b.left) / b.width) * size.width, y: ((e.clientY - b.top) / b.height) * size.height }; };
  img.addEventListener('pointerdown', (e) => { down = { ...at(e), t: Date.now() }; img.setPointerCapture?.(e.pointerId); });
  img.addEventListener('pointerup', (e) => {
    if (!down) return;
    const up = at(e);
    const far = Math.hypot(up.x - down.x, up.y - down.y) > 20;
    (far ? cmd('phone.adb.swipe', { serial, x1: down.x, y1: down.y, x2: up.x, y2: up.y, ms: Math.min(1500, Date.now() - down.t) }) : cmd('phone.adb.tap', { serial, x: up.x, y: up.y })).catch(() => {}).finally(() => setTimeout(shot, 250));
    down = null;
  });
  typing.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (PHONE_KEYS[e.key]) { e.preventDefault(); cmd('phone.adb.key', { serial, key: PHONE_KEYS[e.key] }).catch(() => {}); }
  });
  typing.addEventListener('beforeinput', (e) => {
    if (e.inputType !== 'insertText' || !e.data) return;
    e.preventDefault();
    cmd('phone.adb.text', { serial, text: e.data }).catch(() => {});
  });
  const key = (k, label, glyph) => h('button', { type: 'button', class: 'btn btn-xs btn-quiet', 'aria-label': tr(label), title: tr(label), on: { click: () => cmd('phone.adb.key', { serial, key: k }).then(() => setTimeout(shot, 300)).catch(() => {}) } }, icon(glyph));
  const sendFile = async () => {
    try {
      const r = await fetch(net.withToken('/api/desktop/bridge'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pickFile', data: { title: tr('phonectl.adb.sendFile') } }) });
      const p = (await r.json())?.result?.paths?.[0];
      if (p) { await cmd('phone.adb.push', { serial, path: p }); notify({ title: tr('phonectl.adb.sentFile'), tone: 'ok' }); }
    } catch { /* no native picker in a browser window */ }
  };
  const el = h('div', { class: 'pc-mirror' },
    h('div', { class: 'pc-shot' }, img),
    h('div', { class: 'pc-side' },
      h('div', { class: 'wp-row pc-keys' }, key('back', 'phonectl.adb.back', 'arrow'), key('home', 'phonectl.adb.home', 'hive'), key('app_switch', 'phonectl.adb.apps', 'copy'), key('volume_down', 'phonectl.adb.volDown', 'volume'), key('volume_up', 'phonectl.adb.volUp', 'volume')),
      typing,
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-xs', text: tr('phonectl.adb.refresh'), on: { click: shot } }),
        h('button', { type: 'button', class: 'btn btn-xs', on: { click: sendFile } }, icon('upload'), h('span', { text: tr('phonectl.adb.sendFile') })),
        S.scrcpy ? h('button', { type: 'button', class: 'btn btn-xs', text: tr('phonectl.adb.smooth'), on: { click: () => cmd('phone.adb.mirror', { serial }).catch(() => {}) } }) : null)));
  // starts once the view is on the page (the loop stops by itself when the view is gone)
  timer = setTimeout(loop, 0);
  return el;
}

async function paintAndroid(pane, S) {
  const st = await call('phone.adb.status', {}, { quiet: true });
  S.scrcpy = !!st?.scrcpy;
  clear(pane).append(h('p', { class: 'wp-muted', text: tr('phonectl.adb.intro') }));
  if (!st?.adb) { pane.append(h('p', { class: 'wp-err', text: tr('phonectl.adb.install') })); }
  pane.append(h('ol', { class: 'pc-steps' }, ...(st?.steps || ['phonectl.adb.step.developer', 'phonectl.adb.step.usb', 'phonectl.adb.step.allow', 'phonectl.adb.step.wireless']).map((k) => h('li', { text: tr(k) }))));
  if (!st?.adb) return;
  const addr = h('input', { type: 'text', class: 'grow', placeholder: '192.168.0.20:37099', 'aria-label': tr('phonectl.adb.address') });
  const code = h('input', { type: 'text', inputmode: 'numeric', maxlength: '6', class: 'pc-code', placeholder: '000000', 'aria-label': tr('phonectl.adb.code') });
  pane.append(h('div', { class: 'wp-row pc-wireless' }, addr, code,
    h('button', { type: 'button', class: 'btn btn-xs', text: tr('phonectl.adb.pairBtn'), on: { click: () => cmd('phone.adb.pair', { address: addr.value.trim(), code: code.value.trim() }).then(() => paintAndroid(pane, S)).catch(() => {}) } }),
    h('button', { type: 'button', class: 'btn btn-xs', text: tr('phonectl.adb.connectBtn'), on: { click: () => cmd('phone.adb.connect', { address: addr.value.trim() }).then(() => paintAndroid(pane, S)).catch(() => {}) } })));
  if (!S.scrcpy) pane.append(h('p', { class: 'small wp-muted', text: tr('phonectl.adb.scrcpyHint') }));
  pane.append(h('h4', { class: 'pc-sub', text: tr('phonectl.adb.devices') }));
  if (!st.devices.length) { pane.append(h('p', { class: 'wp-empty', text: tr('phonectl.adb.noDevice') })); return; }
  const mirrorHost = h('div', {});
  pane.append(h('div', { class: 'pc-devices' }, ...st.devices.map((d) => h('div', { class: 'wp-card pc-head' }, icon('phone'),
    h('b', { class: 'pc-name', text: d.model || d.serial }),
    d.state === 'device' ? h('button', { type: 'button', class: 'btn btn-xs btn-primary', text: tr('phonectl.adb.open'), on: { click: () => mirrorHost.replaceChildren(mirrorView(d.serial, S)) } })
      : h('span', { class: 'small wp-muted', text: d.state === 'unauthorized' ? tr('phonectl.adb.unauthorized') : d.state })))), mirrorHost);
}

function build(host, ctx, opts = {}) {
  host.classList.add('wp', 'wp-phonectl');
  watchLive();
  const S = { tab: ['phone', 'alerts', 'android'].includes(opts.tab) ? opts.tab : 'phone', scrcpy: false };
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const pane = h('div', { class: 'pc-pane' });
  host.append(tabs, pane);
  const paint = () => (S.tab === 'alerts' ? paintAlerts(pane) : S.tab === 'android' ? paintAndroid(pane, S) : paintPhones(pane));
  const paintTabs = () => tabs.replaceChildren(...[['phone', 'phonectl.tab.phone'], ['alerts', 'phonectl.tab.alerts'], ['android', 'phonectl.tab.android']].map(([id, k]) =>
    h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.tab === id), on: { click: () => { S.tab = id; paintTabs(); paint(); } } }, h('span', { text: tr(k) }))));
  paintTabs();
  paint();
  let timer = null;
  const onLive = (type) => {
    if (S.tab === 'android') return;
    if ((type === 'phone.alert' && S.tab === 'alerts') || ((type === 'phone.input' || type === 'phone.changed') && S.tab === 'phone')) { clearTimeout(timer); timer = setTimeout(paint, 120); }
  };
  listeners.add(onLive);
  ctx?.onDispose?.(() => { listeners.delete(onLive); clearTimeout(timer); });
}

definePanel({ id: 'phone-control', titleKey: 'phonectl.title', icon: 'phone', size: [600, 680], min: [320, 420], css: '/phonectl/phonectl.css', build });

/** Opens the panel, on a tab: 'phone' | 'alerts' | 'android'. */
export const open = (tab) => openPanel('phone-control', { tab });

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: tr('phonectl.title'), label: tr('phonectl.tab.phone'), icon: 'phone', chat: true, run: () => open('phone') },
    { group: tr('phonectl.title'), label: tr('phonectl.tab.alerts'), icon: 'bell', chat: true, run: () => open('alerts') },
    { group: tr('phonectl.title'), label: tr('phonectl.tab.android'), icon: 'phone', chat: true, run: () => open('android') }
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ phoneControl: () => open('phone') });
  globalThis.hivedeskPhoneControl = { open };
  installIndicator({ tr, open });
}
