// The social tabs of Chirp in the window: Mensagens (DMs), Grupos, Amor (relationship graph and Adult mode),
// Carreira and Fotos, registered into the Chirp window with globalThis.hivedeskChirp.registerTab(id, render, meta).
// Also turns messages from characters into notifications (a toast, and a system notification on the PC when the
// window is in the background, through ui/js/notify.js), and sends a first-run Adult mode answer that was given
// while the engine was still starting.
import { t } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';
import { onLive, focus, loadPeople } from './common.js';
import { renderDms } from './dms.js';
import { renderGroups } from './groups.js';
import { renderLove } from './love.js';
import { renderCareer } from './career.js';
import { renderPhotos } from './photos.js';
import { flushPending, askAdultOnboarding } from './adult.js';

export const TABS = [
  { id: 'carreira', render: renderCareer, icon: 'office', label: 'chirp.social.tab.carreira' },
  { id: 'fotos', render: renderPhotos, icon: 'camera', label: 'chirp.social.tab.fotos' },
  { id: 'dms', render: renderDms, icon: 'chat', label: 'chirp.social.tab.dms' },
  { id: 'grupos', render: renderGroups, icon: 'people', label: 'chirp.social.tab.grupos' },
  { id: 'amor', render: renderLove, icon: 'star', label: 'chirp.social.tab.amor' },
];

let cssDone = false;
function ensureStyles() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./social.css', import.meta.url).href;
  document.head.append(link);
}

/** Registers the tabs once the Chirp window module is there. Returns true when done. */
export function registerTabs(chirpUi = globalThis.hivedeskChirp) {
  if (!chirpUi?.registerTab) return false;
  for (const tab of TABS) {
    chirpUi.registerTab(tab.id, (host, opts = {}) => { ensureStyles(); return tab.render(host, opts || {}); }, { icon: tab.icon, label: tab.label, labelText: t(tab.label) });
  }
  return true;
}

let notifyOff = null;
/** Toasts (and PC notifications in the background) when a character writes to the user. */
export function watchMessages() {
  if (notifyOff) return notifyOff;
  notifyOff = onLive('chirp.notify', (_type, n) => {
    if (!n || (n.kind !== 'dm' && n.kind !== 'group')) return;
    const onScreen = typeof document !== 'undefined' && !document.hidden && ((n.kind === 'dm' && focus.thread === n.threadId) || (n.kind === 'group' && focus.group === n.groupId));
    if (onScreen) return;
    const title = n.kind === 'dm' ? n.name : t('chirp.social.inGroup', { name: n.name, group: n.group || '' });
    const body = n.text || t(`chirp.social.kind.${n.media || 'text'}`);
    const open = () => globalThis.hivedeskChirp?.open?.(n.kind === 'dm' ? 'dms' : 'grupos', n.kind === 'dm' ? { open: n.threadId } : { open: n.groupId });
    notify({ title, body, tone: 'info', key: `chirp-${n.kind}-${n.threadId || n.groupId}`, sound: n.mention || n.kind === 'dm' ? 'tick' : undefined, actions: [{ label: t('chirp.social.open'), primary: true, run: open }] });
  });
  return notifyOff;
}

/** Starts the social side in the window: tabs (now or when Chirp's window module arrives) and notifications. */
export function install() {
  ensureStyles();
  watchMessages();
  loadPeople().catch(() => {});
  try { flushPending(localStorage.getItem('hivedesk.profile') || 'all'); } catch { /* storage off */ }
  if (registerTabs()) return;
  let tries = 0;
  const timer = setInterval(() => { if (registerTabs() || ++tries > 120) clearInterval(timer); }, 1000);
  globalThis.addEventListener?.('hivedesk-chirp-ready', () => { if (registerTabs()) clearInterval(timer); }, { once: true });
}

globalThis.hivedeskChirpSocial = { install, registerTabs, askAdultOnboarding, TABS };
if (typeof window !== 'undefined' && !globalThis.__chirpSocialNoAuto) install();
