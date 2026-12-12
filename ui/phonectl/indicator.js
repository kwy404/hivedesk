// The bar on top of the app while a phone moves this computer's mouse or types here: who it is, and the one tap
// Disconnect (the phone loses "mouse and keyboard" until the person turns it on again). When the person pressed
// Esc or moved the mouse hard, the phone is paused and the bar offers to let it continue. New notifications from
// the phone show as a short notice with "Answer". On Windows the input helper also shows its own always on top bar
// with Stop (src/control/input.js), so the indicator is visible outside the app too.
import { h, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { notify } from '../js/notify.js';

let bar = null;
let seen = new Set();
let alertsTimer = null;

function paint(active, { tr }) {
  if (!active.length) { bar?.remove(); bar = null; return; }
  if (!bar) {
    bar = h('div', { class: 'pc-bar', role: 'status', 'aria-live': 'polite' });
    document.body.append(bar);
  }
  bar.replaceChildren(...active.map((a) => h('div', { class: `pc-bar-row ${a.paused ? 'paused' : ''}` },
    icon('phone'),
    h('span', { class: 'pc-bar-t', text: tr(a.paused ? 'phonectl.paused' : 'phonectl.active', { name: a.name }) }),
    ...[
      a.paused ? h('button', { type: 'button', class: 'btn btn-xs', text: tr('phonectl.resume'), on: { click: () => net.command('phone.input.resume', { deviceId: a.deviceId }).catch(() => {}) } }) : null,
      h('button', { type: 'button', class: 'btn btn-xs btn-bad', text: tr('phonectl.disconnect'), on: { click: () => net.command('phone.input.stop', { deviceId: a.deviceId }).then(() => notify({ title: tr('phonectl.stopped'), tone: 'info' })).catch(() => {}) } })
    ].filter(Boolean))));
}

async function newAlerts({ tr, open }) {
  let r;
  try { r = await net.command('phone.alerts'); } catch { return; }
  const list = r?.alerts || [];
  const fresh = list.filter((a) => !seen.has(`${a.deviceId}|${a.key}|${a.at}`));
  seen = new Set(list.map((a) => `${a.deviceId}|${a.key}|${a.at}`));
  for (const a of fresh.slice(0, 3)) {
    notify({
      title: a.title || tr('phonectl.alerts.new', { name: a.phone }), body: [a.app, a.text].filter(Boolean).join(': '), tone: 'info', icon: 'bell', key: `phone-alert-${a.key}`,
      actions: [{ label: tr(a.canReply ? 'phonectl.alerts.reply' : 'phonectl.tab.alerts'), primary: true, run: () => open('alerts') }]
    });
  }
}

/** Starts watching (called once by the panel's install()). */
export function installIndicator(o) {
  net.on('live', (f) => {
    if (f?.type === 'phone.input') paint(Array.isArray(f.data?.active) ? f.data.active : [], o);
    else if (f?.type === 'phone.alert' && f.data?.kind === 'post') { clearTimeout(alertsTimer); alertsTimer = setTimeout(() => newAlerts(o), 150); }
  });
  // A window opened while a phone is already controlling shows the bar at once.
  net.on('hello', () => {
    net.command('phone.input.status').then((s) => paint(s?.active || [], o)).catch(() => {});
    net.command('phone.alerts').then((r) => { seen = new Set((r?.alerts || []).map((a) => `${a.deviceId}|${a.key}|${a.at}`)); }).catch(() => {});
  });
}
