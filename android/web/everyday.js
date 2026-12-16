// Chirp, routines, markets and "look at this screen" in the Android app. The phone stays a chat app: these
// open from one button in the chat header, as full panels over the chat.
//   Connected (the computer allows chirp.read / chirp.write / phone.routines / phone.markets for this phone):
//   the very modules of the desktop (ui/chirp with its social and Favo parts, ui/routines, ui/markets) run
//   here, their engine commands going to the computer through phone-net.js, live updates coming back.
//   Not connected: the last values the phone kept (marked with their time), a light Chirp on the phone alone
//   (chirp-local.js), or a plain "connect to the computer" page.
// Also here: a character's message and a routine notice or price alert become an Android notification, and
// the phone events (charging, Wi-Fi, notifications, places) start routines (phone-events.js).

import { h } from '../js/dom.js';
import { t, fmtAgo, onLocale } from '../js/i18n.js';
import * as net from '../js/net.js';
import { createPhoneNet } from './phone-net.js';
import { createLocalChirp } from './chirp-local.js';
import { createPhoneEvents } from './phone-events.js';

// likes arrive as a number from the phone's own Chirp and as a list of ids from the paired computer
const likeCount = (p) => { const n = Array.isArray(p.likes) ? p.likes.length : Number(p.likes); return Number.isFinite(n) && n > 0 ? String(n) : ''; };


export const AREAS = Object.freeze([
  { id: 'chirp', icon: 'chat', grant: 'chirp.read', probe: 'chirp.state' },
  { id: 'routines', icon: 'clock', grant: 'phone.routines', probe: 'routines.list' },
  { id: 'markets', icon: 'chart', grant: 'phone.markets', probe: 'markets.watch.list' },
  { id: 'look', icon: 'eye', grant: null, probe: null }
]);
const CSS = '/android/everyday.css';
const ROUTINES_EVERY = 15 * 60_000;

/** What an area can do now: 'on' (connected and allowed), 'allow' (connected, not allowed), 'cached', 'off'. */
export function areaState(link, area, cache) {
  if (!area.grant) return 'on';
  if (link.paired && link.state === 'on') return link.allowsOp(area.probe) ? 'on' : 'allow';
  if (cache?.get?.(`${area.probe}|{}`)) return 'cached';
  return 'off';
}

/** A notification line for a live frame of the computer, or null (DMs, group mentions, routine notices). */
export function noticeFor(type, d = {}) {
  if (type === 'chirp.notify' && d.kind === 'dm') return { title: t('android.ev.notif.dm', { name: d.name || '' }), text: d.text || t('android.ev.notif.media'), tag: `dm:${d.threadId || d.from || ''}` };
  if (type === 'chirp.notify' && d.kind === 'group' && d.mention) return { title: t('android.ev.notif.group', { name: d.name || '', group: d.group || '' }), text: d.text || t('android.ev.notif.media'), tag: `group:${d.groupId || ''}` };
  if (type === 'routines.notify') return { title: String(d.title || t('android.ev.routines')), text: String(d.text || ''), tag: `routine:${d.routineId || ''}` };
  return null;
}

/** A small stable number for a notification id (one per conversation, so a newer message replaces the older one). */
export const notifId = (tag) => { let x = 7; for (const ch of String(tag)) x = (x * 31 + ch.codePointAt(0)) | 0; return Math.abs(x) % 100000 + 10; };

/**
 * @param {{ link: any, N: any, sheet: Function, toast: Function, ic: Function, attach: Function, chatEl: () => HTMLElement, pairSheet: Function }} ctx
 */
export function installEveryday(ctx) {
  const { link, N, ic } = ctx;
  document.documentElement.dataset.appMode ||= 'chat'; // desktop panels open as panels over the chat (ui/js/panel.js)
  ensureReactive();
  if (!document.querySelector(`link[href="${CSS}"]`)) document.head.append(h('link', { rel: 'stylesheet', href: CSS }));
  const message = (code) => { const k = `android.ev.err.${code}`; const s = t(k); return s === k ? t('android.ev.err.failed') : s; };
  const pn = createPhoneNet({ link, message, onLive });
  net.useRemote(pn.transport);
  const light = createLocalChirp({ storage: safeStorage() });
  let routinesList = (pn.cache.get('routines.list|{}')?.result?.routines) || [];
  const events = createPhoneEvents({
    N, store: safeStorage(),
    routines: () => routinesList,
    online: () => link.state === 'on' && link.allowsOp('routines.event'),
    send: (name, data) => link.everyday('routines.event', { name, data }),
    notifyLocal: (n) => notifyPhone({ title: n.title, text: n.text, tag: `routine:${n.routineId}` }, true)
  });

  /* ---------- notifications ---------- */
  let chirpOpen = false;
  function notifyPhone(n, always = false) {
    if (!n) return;
    const visible = document.visibilityState === 'visible';
    // in front and looking at Chirp: the open view shows it already
    if (!always && visible && chirpOpen && !n.tag.startsWith('routine:')) return;
    N.postNotification({ title: n.title, text: n.text, id: notifId(n.tag), channel: 'everyday', channelName: t('android.ev.notif.channel') }).then((r) => {
      if (!r?.posted && visible) ctx.toast(`${n.title}: ${n.text}`);
    }).catch(() => {});
  }
  function onLive(type, d) {
    if (type === 'routines.notify') return; // the computer also sends it as a notice (below): one notification only
    notifyPhone(noticeFor(type, d));
  }
  link.on('notice', (n) => { if (n?.kind === 'routine') notifyPhone({ title: String(n.title || t('android.ev.routines')), text: String(n.text || ''), tag: `routine:${n.title || ''}` }, true); });

  /* ---------- the link ---------- */
  async function whenOn() {
    if (link.state !== 'on') return;
    if (AREAS.some((a) => a.grant && link.allowsOp(a.probe))) link.everyday('live.on', {}).catch(() => {});
    await refreshRoutines();
  }
  async function refreshRoutines() {
    if (link.state !== 'on' || !link.allowsOp('routines.list')) return;
    const r = await pn.call('routines.list', {}).catch(() => null);
    if (Array.isArray(r?.routines)) routinesList = r.routines;
    events.sync().catch(() => {});
  }
  link.on('state', ({ state }) => { if (state === 'on') whenOn().catch(() => {}); });
  link.on('grants', () => { whenOn().catch(() => {}); });
  setInterval(() => { refreshRoutines().catch(() => {}); }, ROUTINES_EVERY);
  events.start();
  whenOn().catch(() => {});

  /* ---------- the hub sheet ---------- */
  function openHub() {
    const rows = AREAS.map((a) => {
      const st = areaState(link, a, pn.cache);
      const sub = a.id === 'look' ? t('android.ev.look.d') : `${t(`android.ev.${a.id}.d`)} ${t(`android.ev.state.${st}`, { host: link.hostName })}`;
      return h('button', { type: 'button', class: `ad-choice ev-area ev-${st}`, 'data-area': a.id, on: { click: () => { s.close(); open(a.id); } } },
        ic(a.icon), h('span', { class: 'ad-choice-t' }, h('b', { tx: `android.ev.${a.id}` }), h('small', { text: sub })));
    });
    const s = ctx.sheet('android.ev.title', [h('div', { class: 'ad-choices ev-hub' }, ...rows), eventsNote()]);
    return s;
  }

  function eventsNote() {
    const log = events.log.slice(0, 3);
    return h('section', { class: 'ad-sec ev-events' }, h('h3', { tx: 'android.ev.events.title' }), h('p', { class: 'ad-note', tx: 'android.ev.events.d' }),
      log.length ? h('ul', { class: 'ev-log' }, ...log.map((e) => h('li', { text: `${t(`android.ev.event.${e.name.replace(/^phone\./, '')}`)} · ${fmtAgo(Date.now() - e.at)}` }))) : h('p', { class: 'ad-note', tx: 'android.ev.events.none' }));
  }

  /** Opens one area where the phone can: the desktop module, the kept values, light Chirp, or a plain page. */
  async function open(id) {
    const a = AREAS.find((x) => x.id === id);
    if (!a) return null;
    if (id === 'look') return lookSheet();
    const st = areaState(link, a, pn.cache);
    if (st === 'allow') return allowSheet(a);
    if (id === 'chirp') return st === 'on' || st === 'cached' ? openModule('chirp') : lightChirp();
    if (st === 'off') return connectSheet(a);
    return openModule(id);
  }

  async function openModule(id) {
    try {
      const m = await import(id === 'chirp' ? '../chirp/index.js' : id === 'routines' ? '../routines/index.js' : '../markets/index.js');
      m.install?.();
      const r = m.open?.();
      if (id === 'chirp') {
        chirpOpen = true;
        const el = r?.el || document.querySelector('.mxs:last-of-type');
        el?.classList.add('ev-chirp');
        const stop = new MutationObserver(() => { if (!el?.isConnected) { chirpOpen = false; stop.disconnect(); } });
        stop.observe(document.body, { childList: true });
      }
      const el = r?.el || document.querySelector('.mxs:last-of-type');
      if (el && link.state !== 'on') el.querySelector('.mxs-h')?.after(h('div', { class: 'ev-stale', role: 'status' }, ic('computer'), h('span', { tx: 'android.ev.state.cached', txArgs: { host: link.hostName } })));
      return r;
    } catch (err) {
      console.error(err);
      ctx.toast(t('android.ev.err.failed'));
      return null;
    }
  }

  /* ---------- plain pages ---------- */
  function allowSheet(a) {
    const s = ctx.sheet('android.ev.allow.title', [
      h('p', { tx: 'android.ev.allow.body', txArgs: { what: t(`android.ev.grant.${a.id}`), host: link.hostName } }),
      a.id === 'chirp' ? h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', on: { click: () => { s.close(); lightChirp(); } } }, ic('chat'), h('span', { tx: 'android.ev.light.use' })) : null
    ].filter(Boolean));
    return s;
  }

  function connectSheet() {
    const s = ctx.sheet('android.ev.connect.title', [
      h('p', { tx: 'android.ev.connect.body' }),
      link.paired
        ? h('button', { type: 'button', class: 'cx-btn ad-wide', on: { click: () => { s.close(); link.connect().then(() => ctx.toast(t('android.ev.state.on', { host: link.hostName }))).catch(() => ctx.toast(t('android.ev.err.offline'))); } } }, ic('refresh'), h('span', { tx: 'android.ev.connect.retry' }))
        : h('button', { type: 'button', class: 'cx-btn ad-wide', on: { click: () => { s.close(); ctx.pairSheet(); } } }, ic('link'), h('span', { tx: 'android.ev.connect.pair' }))
    ]);
    return s;
  }

  /* ---------- look at this screen ---------- */
  function lookSheet() {
    const s = ctx.sheet('android.ev.look', [
      h('p', { tx: 'android.ev.look.body' }),
      h('button', { type: 'button', class: 'cx-btn ad-wide', on: { click: async () => {
        const url = await N.takePhoto('photos');
        if (!url) return;
        s.close();
        ctx.attach(url, `screen-${Date.now()}.jpg`);
        const input = ctx.chatEl()?.querySelector('.cx-input');
        if (input) { input.value = t('android.ev.look.ask'); input.dispatchEvent(new Event('input', { bubbles: true })); }
      } } }, ic('image'), h('span', { tx: 'android.ev.look.pick' }))
    ]);
    return s;
  }

  /* ---------- light Chirp on the phone alone ---------- */
  function lightChirp() {
    light.catchUp();
    const list = h('div', { class: 'ev-feed', role: 'feed' });
    const area = h('textarea', { class: 'ad-input ev-area-in', rows: 2, maxLength: 500, tp: 'android.ev.light.compose', ta: 'android.ev.light.compose' });
    const postBtn = h('button', { type: 'button', class: 'cx-btn', tx: 'android.ev.light.post', on: { click: () => { if (light.post(area.value)) { area.value = ''; paint(); } } } });
    const people = h('div', { class: 'ev-people' }, ...light.cast().map((c) => h('button', { type: 'button', class: 'ev-person', on: { click: () => dmSheet(c) } }, avatar(c), h('span', { class: 'ev-pname', text: c.name.split(' ')[0] }))));
    const name = (id) => (id === 'me' ? t('android.ev.light.me') : light.person(id)?.name || id);
    const line = (x) => (x.text !== undefined ? x.text : t(x.line));
    function paint() {
      const posts = light.feed();
      list.replaceChildren(...(posts.length ? posts.map((p) => h('article', { class: 'ev-post' },
        h('div', { class: 'ev-post-h' }, p.authorId === 'me' ? avatar({ name: name('me'), id: 'me' }) : avatar(light.person(p.authorId)), h('b', { text: name(p.authorId) }), h('span', { class: 'ev-muted', text: fmtAgo(Date.now() - p.at) })),
        h('p', { class: 'ev-text', text: line(p) }),
        ...p.replies.map((r) => h('p', { class: 'ev-reply' }, h('b', { text: `${name(r.authorId)} ` }), h('span', { text: t(r.line) }))),
        h('div', { class: 'ev-acts' }, h('button', { type: 'button', class: `cx-btn cx-btn-q cx-btn-s ev-like ${p.liked ? 'on' : ''}`, 'aria-pressed': String(p.liked), on: { click: () => { light.like(p.id); paint(); } } }, ic('check'), h('span', { text: likeCount(p) })))))
        : [h('p', { class: 'ad-note', tx: 'android.ev.light.empty' })]));
    }
    paint();
    const timer = setInterval(paint, 30_000);
    const offL = onLocale(paint);
    const s = ctx.sheet('android.ev.chirp', [
      h('div', { class: 'ev-banner', role: 'note' }, ic('phone'), h('span', { tx: 'android.ev.light.banner' })),
      h('div', { class: 'ev-compose' }, area, h('div', { class: 'ad-row' }, h('span', { class: 'ad-grow' }), postBtn)),
      h('h3', { class: 'ev-h3', tx: 'android.ev.light.people' }), people, list,
      h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', on: { click: () => { s.close(); connectSheet(); } } }, ic('computer'), h('span', { tx: 'android.ev.light.full' }))
    ], { full: true });
    const close = s.close;
    s.close = () => { clearInterval(timer); offL(); close(); };
    s.panel.classList.add('ev-light');
    return s;
  }

  function dmSheet(c) {
    const box = h('div', { class: 'ev-dm', role: 'log' });
    const input = h('input', { class: 'ad-input', maxLength: 500, tp: 'android.ev.light.dm.ph', txArgs: { name: c.name.split(' ')[0] }, ta: 'android.ev.light.dm.ph' });
    const paint = () => box.replaceChildren(...light.thread(c.id).map((m) => h('p', { class: `ev-msg ${m.from === 'me' ? 'me' : ''}`, text: m.text !== undefined ? m.text : t(m.line) })));
    const send = () => { if (light.dm(c.id, input.value)) { input.value = ''; paint(); setTimeout(paint, 61_000); } };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    paint();
    return ctx.sheet('android.ev.light.people', [h('div', { class: 'ev-dm-h' }, avatar(c), h('b', { text: c.name }), h('span', { class: 'ev-muted', tx: `android.ev.light.role.${c.role}` })), box,
      h('div', { class: 'ad-row' }, input, h('button', { type: 'button', class: 'cx-btn', tx: 'android.ev.light.send', on: { click: send } }))]);
  }

  function avatar(c) {
    const initials = String(c?.name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    return h('span', { class: 'ev-av', 'aria-hidden': 'true', text: initials });
  }

  /** The chat header button that opens all of this. */
  const button = () => h('button', { type: 'button', class: 'ad-x cx-ib ev-btn', ta: 'android.ev.open', on: { click: () => openHub() } }, ic('menu'));

  return { open, openHub, button, net: pn, events, light, refreshRoutines };
}

/**
 * The desktop modules import ui/js/store.js, which builds its state with the desktop's reactive library
 * (window.V, loaded by the desktop page). The phone has no desk to re-render: plain objects are enough.
 */
export function ensureReactive(g = globalThis) {
  if (g.V?.reactive) return g.V;
  g.V = { reactive: (o) => o, effect: (fn) => { try { fn(); } catch { /* fine */ } return () => {}; }, effectScope: () => ({ run: (fn) => fn(), stop: () => {} }), computed: (fn) => ({ get value() { return fn(); } }) };
  return g.V;
}

function safeStorage() {
  try { return globalThis.localStorage || undefined; } catch { return undefined; }
}
