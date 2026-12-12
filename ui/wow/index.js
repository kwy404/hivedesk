// The wow features in the app: each panel opens from the chat tools, Ctrl K (Chat mode too) and the dock.
// install() also shows the time machine's recording pill whenever it is on (a red dot while it records, amber when
// paused, with Pause and Open), puts the talking face and airplane mode in Settings, and shows the face if it was on.
import { h, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { ensureCss, definePanel, openPanel } from '../js/panel.js';

const load = {
  podcast: () => import('./podcast.js'),
  sketch: () => import('./sketch.js'),
  tm: () => import('./timemachine.js'),
  voice: () => import('./myvoice.js'),
  camera: () => import('./camera.js'),
  avatar: () => import('./avatar.js'),
  course: () => import('./course.js'),
  airplane: () => import('./airplane.js')
};
const ICONS = { podcast: 'podcast', sketch: 'design', tm: 'clock', voice: 'mic', camera: 'camera', avatar: 'face', course: 'film', airplane: 'plane' };
const TITLES = { podcast: 'wow.podcast.title', sketch: 'wow.sketch.title', tm: 'wow.tm.title', voice: 'wow.voice.title', camera: 'wow.camera.title', avatar: 'wow.avatar.title', course: 'wow.course.title', airplane: 'wow.air.title' };
export const FEATURES = Object.keys(load);

/** Opens one wow panel: 'podcast', 'sketch', 'tm', 'voice', 'camera', 'avatar', 'course' or 'airplane'. */
export async function openWow(id, opts = {}) {
  const m = await (load[id] || load.podcast)();
  return m.open(opts);
}
export const open = (id = 'podcast', opts) => openWow(id, opts);

/* ---------- the time machine pill ---------- */
let pill = null;
function showPill(st) {
  if (!st?.enabled) { pill?.remove(); pill = null; return; }
  if (!pill) {
    pill = h('div', { class: 'wow-rec', role: 'status' });
    document.body.append(pill);
  }
  const paused = !st.recording;
  pill.classList.toggle('paused', paused);
  pill.replaceChildren(h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', { tx: paused ? 'wow.tm.pillPaused' : 'wow.tm.pillOn' }),
    h('button', { type: 'button', tx: paused ? 'wow.tm.resume' : 'wow.tm.pause', on: { click: async () => showPill(await net.command(paused ? 'wow.tm.resume' : 'wow.tm.pause', paused ? {} : { minutes: 60 }).catch(() => st)) } }),
    h('button', { type: 'button', tx: 'wow.open', on: { click: () => openWow('tm') } }));
}

export function install() {
  ensureCss('/wow/wow.css');
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const s = String(q).toLowerCase();
    const all = FEATURES.map((id) => ({ group: t('wow.group'), label: t(TITLES[id]), icon: ICONS[id], chat: true, run: () => openWow(id) }));
    return s ? all.filter((c) => c.label.toLowerCase().includes(s) || t('wow.group').toLowerCase().includes(s)) : all;
  });
  globalThis.hivedeskChat?.addFeatures?.({
    wowPodcast: () => openWow('podcast'), wowSketch: () => openWow('sketch'), wowTimeMachine: () => openWow('tm'), wowVoice: () => openWow('voice'),
    wowCamera: () => openWow('camera'), wowAvatar: () => openWow('avatar'), wowCourse: () => openWow('course'), wowAirplane: () => openWow('airplane')
  });
  (globalThis.hivedeskSettingsSections ||= []).push(() => {
    const box = h('div');
    load.avatar().then((m) => box.append(m.settingsSection())).catch(() => {});
    load.airplane().then((m) => box.append(m.settingsSection())).catch(() => {});
    return box;
  });
  globalThis.hivedeskWow = { open: openWow, features: FEATURES };
  net.on('live', (f) => { if (f.type === 'wow.tm.state') showPill(f.data); });
  net.command('wow.tm.status', {}).then(showPill).catch(() => {});
  try { if (localStorage.getItem('hivedesk.wow.avatar') === '1') load.avatar().then((m) => m.setEnabled(true)).catch(() => {}); } catch { /* private mode */ }
}

/* ---------- the hub: the eight in one window (the dock button) ---------- */
definePanel({
  id: 'wow-hub', titleKey: 'wow.group', icon: 'sparkle', size: [560, 600], css: '/wow/wow.css',
  build(host) {
    host.append(h('div', { class: 'wp wow' }, h('p', { class: 'wow-lead', tx: 'wow.hub.intro' }),
      h('div', { class: 'wp-list' }, FEATURES.map((id) => h('button', { type: 'button', class: 'wp-item wow-hub-item', on: { click: () => openWow(id) } },
        icon(ICONS[id]), h('div', { class: 'wp-grow' }, h('b', { tx: TITLES[id] }), h('span', { class: 'wp-muted', tx: `wow.hub.${id}` })))))));
  }
});
export const openHub = () => openPanel('wow-hub');
