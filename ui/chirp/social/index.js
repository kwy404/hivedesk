// The social tabs of Chirp in the window: Mensagens (DMs), Grupos, Amor (relationship graph and Adult mode),
// Carreira and Fotos, registered into the Chirp window with globalThis.hivedeskChirp.registerTab(id, render, meta).
// Also turns messages from characters into notifications (a toast, and a system notification on the PC when the
// window is in the background, through ui/js/notify.js), and sends a first-run Adult mode answer that was given
// while the engine was still starting.
import { t } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';
import { cmd, onLive, focus, people, loadPeople } from './common.js';
import { renderDms } from './dms.js';
import { renderGroups } from './groups.js';
import { renderLove } from './love.js';
import { renderCareer } from './career.js';
import { renderPhotos } from './photos.js';
import { flushPending, askAdultOnboarding } from './adult.js';

/** Home tabs of Chirp (next to Feed) and side sections. */
export const TABS = [
  { id: 'carreira', render: renderCareer, icon: 'office', label: 'chirp.social.tab.carreira' },
  { id: 'fotos', render: renderPhotos, icon: 'camera', label: 'chirp.social.tab.fotos' },
];
export const SECTIONS = [
  { id: 'dms', render: renderDms, icon: 'chat', labelKey: 'chirp.social.tab.dms', badge: () => unread.dms },
  { id: 'grupos', render: renderGroups, icon: 'people', labelKey: 'chirp.social.tab.grupos', badge: () => unread.groups },
  { id: 'amor', render: renderLove, icon: 'star', labelKey: 'chirp.social.tab.amor' },
];

/** Unread counts for the side badges, kept fresh from live frames. */
const unread = { dms: 0, groups: 0 };
async function refreshUnread(chirpUi = globalThis.hivedeskChirp) {
  const [d, g] = await Promise.all([cmd('chirp.dm.list', {}).catch(() => null), cmd('chirp.group.list', {}).catch(() => null)]);
  if (d) unread.dms = d.unread || 0;
  if (g) unread.groups = g.unread || 0;
  try { (chirpUi?.refreshNav || chirpUi?.rebuildNav)?.(); } catch { /* the window is closed */ }
}

/** A chat to open when a section is shown (the Chirp window gives sections no arguments). */
const pendingOpen = { dms: null, grupos: null };
/** Opens Chirp on a chat or a group. */
export function openChat(kind, id) {
  const section = kind === 'group' ? 'grupos' : 'dms';
  pendingOpen[section] = id || null;
  globalThis.hivedeskChirp?.open?.(`section:${section}`);
}

let cssDone = false;
function ensureStyles() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./social.css', import.meta.url).href;
  document.head.append(link);
}

/** Wraps a view for the Chirp window: styles, cleanup when the person leaves the view. */
const mount = (render, section) => (host, api) => {
  ensureStyles();
  const box = document.createElement('div');
  box.className = 'cs-mount';
  host.append(box);
  const open = section ? pendingOpen[section] : null;
  if (section) pendingOpen[section] = null;
  const stop = render(box, { open });
  try { api?.onLeave?.(() => { try { stop?.(); } catch { /* fine */ } refreshUnread(); }); } catch { /* older window */ }
  return stop;
};

/** Relationship status, professional headline and quick actions on a profile page. */
async function profileExtra(id) {
  if (!id || id === 'me') return null;
  const [love, career] = await Promise.all([cmd('chirp.love.status', { id }).catch(() => null), cmd('chirp.career.profile', { id }).catch(() => null)]);
  const el = document.createElement('div');
  el.className = 'cs-profx';
  const line = (k, v) => { const p = document.createElement('p'); p.className = 'cs-profx-l'; const b = document.createElement('b'); b.textContent = t(k); p.append(b, document.createTextNode(` ${v}`)); return p; };
  if (love) el.append(line('chirp.social.profile.status', `${t(`chirp.social.state.${love.status}`)}${love.partnerId ? ` (${people.get(love.partnerId)?.name || (love.partnerId === 'me' ? t('chirp.social.you') : love.partnerId)})` : ''}`));
  if (career?.headline) el.append(line('chirp.social.profile.work', career.headline));
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-sm btn-quiet';
  b.textContent = t('chirp.social.profile.message');
  b.addEventListener('click', () => openChat('dm', id));
  el.append(b);
  return el;
}

/** Registers the tabs, sections and profile extra with the Chirp window (or queues them until it installs). */
export function registerTabs(chirpUi = globalThis.hivedeskChirp) {
  if (!chirpUi?.registerTab) {
    const g = (globalThis.hivedeskChirp ||= {});
    g.pendingTabs ||= {};
    g.pendingSections ||= {};
    for (const tab of TABS) g.pendingTabs[tab.id] = mount(tab.render, null);
    for (const s of SECTIONS) g.pendingSections[s.id] = { icon: s.icon, labelKey: s.labelKey, badge: s.badge, render: mount(s.render, s.id) };
    return false;
  }
  for (const tab of TABS) chirpUi.registerTab(tab.id, mount(tab.render, null), { icon: tab.icon, label: tab.label });
  for (const s of SECTIONS) chirpUi.registerSection?.(s.id, { icon: s.icon, labelKey: s.labelKey, badge: s.badge, render: mount(s.render, s.id) });
  if (!chirpUi.__socialExtra) { chirpUi.__socialExtra = true; chirpUi.addProfileExtra?.(profileExtra); }
  return true;
}

const GROUP_KINDS = ['family', 'work', 'friends', 'college', 'condo', 'fans'];
let notifyOff = null;
/** Toasts (and PC notifications in the background) when a character writes to the user. */
export function watchMessages() {
  if (notifyOff) return notifyOff;
  notifyOff = onLive('chirp.notify', (_type, n) => {
    if (!n || (n.kind !== 'dm' && n.kind !== 'group')) return;
    const onScreen = typeof document !== 'undefined' && !document.hidden && ((n.kind === 'dm' && focus.thread === n.threadId) || (n.kind === 'group' && focus.group === n.groupId));
    if (onScreen) return;
    const group = GROUP_KINDS.includes(n.group) ? t(`chirp.social.gkind.${n.group}`) : n.group || '';
    const title = n.kind === 'dm' ? n.name : t('chirp.social.inGroup', { name: n.name, group });
    const body = n.text || t(`chirp.social.kind.${n.media || 'text'}`);
    const open = () => openChat(n.kind, n.kind === 'dm' ? n.threadId : n.groupId);
    refreshUnread();
    notify({ title, body, tone: 'info', key: `chirp-${n.kind}-${n.threadId || n.groupId}`, sound: n.mention || n.kind === 'dm' ? 'tick' : undefined, actions: [{ label: t('chirp.social.open'), primary: true, run: open }] });
  });
  return notifyOff;
}

/** Starts the social side in the window: tabs (now or when Chirp's window module arrives) and notifications. */
let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  ensureStyles();
  refreshUnread().catch(() => {});
  watchMessages();
  loadPeople().catch(() => {});
  try { flushPending(localStorage.getItem('hivedesk.profile') || 'all'); } catch { /* storage off */ }
  if (registerTabs()) return;
  // queued for the Chirp window; registered for real (with the profile extra) once it installs
  let tries = 0;
  const timer = setInterval(() => { if ((globalThis.hivedeskChirp?.registerTab && registerTabs()) || ++tries > 120) clearInterval(timer); }, 1000);
}

globalThis.hivedeskChirpSocial = { install, registerTabs, askAdultOnboarding, openChat, TABS, SECTIONS };
if (typeof window !== 'undefined' && !globalThis.__chirpSocialNoAuto) install();
