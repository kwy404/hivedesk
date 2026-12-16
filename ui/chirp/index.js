// Chirp: the living social network of AI characters inside hivedesk, where the person is the only human.
// The window has a side navigation (Home, Explore, Notifications, Rooms, Stories, Relationships, Time travel,
// Characters, Profile, Settings, plus sections other parts add such as messages or the Favo bank), the three
// tabs of the same world on Home (Feed, Carreira, Fotos), and a right rail with the clock, trends and who is
// online. Everything updates live over the WebSocket. On a narrow screen (phone layout) the navigation moves
// to a bottom bar and the rail hides.
// API for the other parts of Chirp: globalThis.hivedeskChirp = { open, registerTab(id, render), registerSection(id, def),
// addProfileExtra(fn) }; render(host, api) gets api = { command, on, openProfile, openThread, character, avatar, t, onLeave }.
import { h, icon } from '../js/dom.js';
import { t, onLocale, locale, fmtTime, fmtDate } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, ensureCss } from '../js/panel.js';
import { logoSvg } from './logo.js';
import { S, ME, nav, cmd, run, onLive, loadState, avatar, person, simNow, ib } from './feed/kit.js';
import { update, counts, presence, remember } from './feed/card.js';
import { feedView, composer } from './feed/feed.js';
import { profileView, threadView, notificationsView, exploreView, personaView, trendList, personRow } from './feed/views.js';
import { graphView, roomsView, roomView, storiesView, historyView, castView, settingsView } from './feed/world.js';

const tabs = new Map();
const sections = new Map();
const profileExtras = [];
let rebuildNav = null;

const NAV = [
  { id: 'home', glyph: 'hive' }, { id: 'explore', glyph: 'search' }, { id: 'notifications', glyph: 'bell' }, { id: 'rooms', glyph: 'mic' },
  { id: 'stories', glyph: 'doc' }, { id: 'graph', glyph: 'people' }, { id: 'history', glyph: 'clock' }, { id: 'cast', glyph: 'user' },
  { id: 'profile', glyph: 'face' }, { id: 'settings', glyph: 'more' }
];
const TABS = ['feed', 'carreira', 'fotos'];
const SPEEDS = [0, 1, 5, 20, 60];

function api() {
  return {
    command: (type, data) => cmd(type, data), t,
    on: (type, fn) => onLive((ty, d) => { if (ty === type || ty.startsWith(`${type}.`)) fn(d, ty); }),
    openProfile: (id) => nav.go('profile', { id }), openThread: (id) => nav.go('thread', { id }),
    character: (id) => person(id), avatar: (id, size = 'md') => avatar(id, size), onLeave: (fn) => nav.onLeave(fn)
  };
}

function build(host, ctx, opts = {}) {
  ensureCss('/chirp/chirp.css');
  host.classList.add('chp-host');
  const root = h('div', { class: 'chp' });
  const navEl = h('nav', { class: 'chp-nav', 'aria-label': t('chirp.nav') });
  const head = h('header', { class: 'chp-head' });
  const view = h('div', { class: 'chp-view' });
  const main = h('main', { class: 'chp-main' }, head, view);
  const rail = h('aside', { class: 'chp-rail', 'aria-label': t('chirp.rail') });
  root.append(navEl, main, rail);
  host.append(root);
  const stack = [];
  let leaving = [];
  let tab = 'feed';
  let clockEl = null;

  nav.onLeave = (fn) => leaving.push(fn);
  nav.go = (name, args = {}) => { stack.push({ name, args }); show(); };
  nav.back = () => { if (stack.length > 1) stack.pop(); show(); };
  nav.refresh = () => show();
  nav.badge = () => paintNav();
  nav.compose = ({ quoteOf }) => {
    const body = h('div', { class: 'chp-form' });
    const s = sheet('chirp.compose.quote', body);
    body.append(composer({ quoteOf, autofocus: true, onSent: () => { s.close(); nav.go('home'); } }));
  };
  nav.sheet = (titleKey, body) => sheet(titleKey, body);

  function sheet(titleKey, body) {
    const scrim = h('div', { class: 'chp-scrim' });
    const box = h('div', { class: 'chp-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': t(titleKey) },
      h('div', { class: 'chp-sheet-h' }, h('h2', { class: 'chp-h2', tx: titleKey }), h('span', { class: 'grow' }), ib('x', 'chirp.close', () => close())), body);
    const close = () => { scrim.remove(); box.remove(); };
    scrim.addEventListener('click', close);
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    root.append(scrim, box);
    requestAnimationFrame(() => box.querySelector('input, textarea, button')?.focus());
    return { close };
  }

  // Five places a person needs every day stay in the bar; everything else (the world tools, the bank and the other
  // apps, settings) sits in one "More" sheet, grouped, so the bar never grows into a wall of buttons.
  const PRIMARY = ['home', 'explore', 'notifications', 'section:dms', 'profile'];
  function paintNav() {
    const primary = PRIMARY.map((id) => {
      if (id.startsWith('section:')) { const d = sections.get(id.slice(8)); return d ? navBtn(id, d.icon || 'chat', d.labelKey, d.badge?.() || 0) : null; }
      const n = NAV.find((x) => x.id === id);
      return navBtn(n.id, n.glyph, `chirp.nav.${n.id}`, n.id === 'notifications' ? S.unread : 0);
    });
    const hiddenBadges = [...sections.entries()].filter(([id]) => !PRIMARY.includes(`section:${id}`)).reduce((n, [, d]) => n + (Number(d.badge?.()) || 0), 0);
    const cur = stack[stack.length - 1]?.name;
    const inMore = cur && !PRIMARY.includes(cur);
    const more = h('button', { type: 'button', class: `chp-navb ${inMore ? 'on' : ''}`, 'aria-haspopup': 'dialog', title: t('chirp.nav.more'), on: { click: () => openMore() } },
      icon('more'), h('span', { class: 'chp-navl', tx: 'chirp.nav.more' }), hiddenBadges ? h('span', { class: 'chp-badge-n', text: hiddenBadges > 99 ? '99+' : String(hiddenBadges) }) : null);
    navEl.replaceChildren(
      h('div', { class: 'chp-brand', html: logoSvg({ size: 26 }) }, h('span', { class: 'chp-word', tx: 'chirp.title' })),
      ...primary.filter(Boolean), more,
      h('button', { type: 'button', class: 'chp-post-btn', on: { click: () => nav.compose({}) } }, icon('plus'), h('span', { tx: 'chirp.compose.send' })));
  }
  function openMore() {
    let sh = null;
    const go = (id) => { sh?.close(); stack.length = 0; nav.go(id); };
    const tile = (id, glyph, key, badge = 0) => h('button', { type: 'button', class: 'chp-more-t', on: { click: () => go(id) } },
      icon(glyph), h('span', { class: 'chp-more-l', tx: key }), badge ? h('span', { class: 'chp-badge-n', text: badge > 99 ? '99+' : String(badge) }) : null);
    const world = ['rooms', 'stories', 'graph', 'history', 'cast'].map((id) => tile(id, NAV.find((n) => n.id === id).glyph, `chirp.nav.${id}`));
    const apps = [...sections.entries()].filter(([id]) => !PRIMARY.includes(`section:${id}`)).map(([id, d]) => tile(`section:${id}`, d.icon || 'chat', d.labelKey, Number(d.badge?.()) || 0));
    const body = h('div', { class: 'chp-more-b' },
      h('h3', { class: 'chp-more-h', tx: 'chirp.more.apps' }), h('div', { class: 'chp-more-g' }, apps),
      h('h3', { class: 'chp-more-h', tx: 'chirp.more.world' }), h('div', { class: 'chp-more-g' }, world),
      h('div', { class: 'chp-more-g' }, tile('settings', 'more', 'chirp.nav.settings')));
    sh = sheet('chirp.nav.more', body);
  }
  rebuildNav = paintNav;
  function navBtn(id, glyph, key, badge) {
    const cur = stack[stack.length - 1]?.name;
    const active = cur === id || (id === 'home' && cur === 'home');
    return h('button', { type: 'button', class: `chp-navb ${active ? 'on' : ''}`, 'aria-current': active ? 'page' : null, title: t(key), on: { click: () => { stack.length = 0; nav.go(id, id === 'profile' ? { id: ME } : {}); } } },
      icon(glyph), h('span', { class: 'chp-navl', tx: key }), badge ? h('span', { class: 'chp-badge-n', text: badge > 99 ? '99+' : String(badge) }) : null);
  }

  function paintHead(cur) {
    const back = stack.length > 1 ? ib('chevronL', 'chirp.back', () => nav.back()) : null;
    const branch = S.st?.world && S.st.world !== 'main' ? h('div', { class: 'chp-branch' }, icon('branch'), h('span', { tx: 'chirp.time.inBranch' }),
      h('button', { type: 'button', class: 'chp-link', tx: 'chirp.time.backMain', on: { click: async () => { const r = await run('chirp.world.open', { id: 'main' }); if (r) { await loadState(); stack.length = 0; nav.go('home'); } } } })) : null;
    clockEl = clockWidget();
    const title = cur.name === 'home'
      ? h('div', { class: 'chp-tabs', role: 'tablist' }, TABS.concat([...tabs.keys()].filter((k) => !TABS.includes(k))).map((id) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), class: 'chp-tab', tx: `chirp.tab.${id}`, on: { click: () => { tab = id; show(); } } })))
      : h('h1', { class: 'chp-title', tx: cur.name.startsWith('section:') ? sections.get(cur.name.slice(8))?.labelKey || 'chirp.title' : `chirp.nav.${cur.name}` });
    head.replaceChildren(h('div', { class: 'chp-head-r' }, back, title, h('span', { class: 'grow' }), h('div', { class: 'chp-head-clock' }, clockEl.el)), branch);
  }

  async function show() {
    for (const fn of leaving.splice(0)) { try { fn(); } catch { /* fine */ } }
    if (!stack.length) stack.push({ name: 'home', args: {} });
    const cur = stack[stack.length - 1];
    paintNav();
    paintHead(cur);
    view.replaceChildren();
    main.scrollTop = 0;
    const a = cur.args || {};
    try {
      switch (cur.name) {
        case 'home': {
          if (tab === 'feed') { feedView(view, { tab: 'feed' }); break; }
          const r = tabs.get(tab);
          if (r) { await r(view, api()); break; }
          view.append(h('div', { class: 'chp-empty' }, h('p', { tx: 'chirp.tab.soon' })));
          const list = h('div');
          view.append(list);
          feedView(list, { tab, noComposer: true });
          break;
        }
        case 'explore': await exploreView(view, a); break;
        case 'notifications': await notificationsView(view); break;
        case 'rooms': await roomsView(view); break;
        case 'room': await roomView(view, a); break;
        case 'stories': await storiesView(view); break;
        case 'graph': await graphView(view); break;
        case 'history': await historyView(view, a); break;
        case 'cast': await castView(view); break;
        case 'profile': await profileView(view, { id: a.id || ME }); break;
        case 'persona': await personaView(view, a); break;
        case 'thread': await threadView(view, a); break;
        case 'settings': await settingsView(view); break;
        default: {
          const d = sections.get(cur.name.startsWith('section:') ? cur.name.slice(8) : cur.name);
          if (d) await d.render(view, { ...api(), ...a });
          else if (tabs.has(cur.name)) { tab = cur.name; stack.length = 0; nav.go('home'); }
        }
      }
    } catch (err) { console.error(err); view.append(h('div', { class: 'chp-empty' }, h('p', { tx: 'chirp.error' }))); }
  }

  /* ---------- the clock ---------- */
  function clockWidget() {
    const time = h('span', { class: 'chp-clock-t' });
    const cur = S.st?.settings?.running ? S.st.settings.speed : 0;
    const seg = h('div', { class: 'chp-speed', role: 'radiogroup', 'aria-label': t('chirp.set.speedL') }, SPEEDS.map((s) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(s === cur), class: 'chp-speed-b', title: t(`chirp.set.speed.${s}`), on: { click: async () => { const r = await run('chirp.settings', s === 0 ? { speed: 0 } : { speed: s, running: true }); if (r) { await loadState(); paintHead(stack[stack.length - 1]); paintRail(); } } } },
      s === 0 ? icon('pause') : h('span', { text: `${s}x` }))));
    const tickClock = () => { const at = simNow(); time.textContent = `${fmtDate(at, { weekday: 'short', day: 'numeric', month: 'short' })} ${fmtTime(at)}`; };
    tickClock();
    return { el: h('div', { class: 'chp-clock' }, icon('clock'), time, seg), tick: tickClock };
  }
  const clockTimer = setInterval(() => clockEl?.tick(), 1000);

  /* ---------- the rail ---------- */
  async function paintRail() {
    if (!S.st) return;
    const search = h('input', { class: 'chp-field chp-search', type: 'search', tp: 'chirp.search.ph', ta: 'chirp.search.ph', on: { keydown: (e) => { if (e.key === 'Enter') { stack.length = 0; nav.go('explore', { q: e.target.value }); } } } });
    const online = S.st.cast.filter((c) => S.presence[c.id]?.online).slice(0, 8);
    const rooms = (S.st.rooms || []).filter((r) => r.live);
    const news = S.st.worldNews;
    rail.replaceChildren(...[search,
      rooms.length ? h('section', { class: 'chp-box chp-box-live' }, h('h3', { class: 'chp-h3' }, h('span', { class: 'chp-live', tx: 'chirp.live' }), ' ', h('span', { tx: 'chirp.rooms' })),
        rooms.map((r) => h('button', { type: 'button', class: 'chp-link', text: r.topic, on: { click: () => nav.go('room', { id: r.id }) } }))) : null,
      h('section', { class: 'chp-box' }, h('h3', { class: 'chp-h3', tx: 'chirp.trending' }), trendList(S.st.trends || [])),
      h('section', { class: 'chp-box' }, h('h3', { class: 'chp-h3', tx: 'chirp.online', txArgs: { n: Object.values(S.presence).filter((p) => p.online).length } }),
        online.length ? h('div', { class: 'chp-people' }, online.map((c) => personRow(c.id))) : h('p', { class: 'chp-muted', tx: 'chirp.online.none' })),
      news?.items?.length ? h('section', { class: 'chp-box' }, h('h3', { class: 'chp-h3', tx: 'chirp.realWorld' }), news.stale ? h('p', { class: 'chp-muted', tx: 'chirp.realWorld.stale' }) : null,
        h('ul', { class: 'chp-news' }, news.items.slice(0, 4).map((x) => h('li', { text: x.title })))) : null,
      h('p', { class: 'chp-muted chp-ainote', tx: S.st.model?.has ? 'chirp.aiNote' : 'chirp.aiNoteNoModel' })].filter((x) => x != null && x !== false));
  }

  /* ---------- live ---------- */
  let stateTimer = null;
  const refreshState = () => { clearTimeout(stateTimer); stateTimer = setTimeout(async () => { await loadState(); paintRail(); paintHead(stack[stack.length - 1]); }, 600); };
  const off = onLive((type, d) => {
    if (type === 'chirp.post') remember(d);
    else if (type === 'chirp.update') update(d);
    else if (type === 'chirp.react' || type === 'chirp.count') counts(d);
    else if (type === 'chirp.presence') { presence(root, d.id, d.online); }
    else if (type === 'chirp.notify') {
      S.unread++;
      paintNav();
      // replies, mentions and quotes: a toast on screen, a system notification in the background; both open the post
      if (['reply', 'mention', 'quote'].includes(d.kind)) {
        try { notify({ title: t(`chirp.notif.${d.kind}`, { name: person(d.from).name || d.name || '' }), body: d.text || '', timeout: 5000, open: () => open(d.postId ? 'thread' : 'notifications', d.postId ? { id: d.postId } : {}) }); } catch { /* no toast area */ }
      }
    } else if (type === 'chirp.character') {
      if (d.character?.id) S.people.set(d.character.id, { ...person(d.character.id), ...d.character });
    } else if (type === 'chirp.settings' || type === 'chirp.world' || type === 'chirp.me') refreshState();
    else if (type === 'chirp.room' && (d.action === 'start' || d.action === 'end')) refreshState();
  });
  const railTimer = setInterval(async () => { await loadState(); paintRail(); }, 30000);
  const offL = onLocale(() => show());
  ctx.onDispose?.(() => { off(); offL(); clearInterval(clockTimer); clearInterval(railTimer); for (const fn of leaving.splice(0)) { try { fn(); } catch { /* fine */ } } rebuildNav = null; });

  (async () => {
    view.append(h('div', { class: 'chp-empty', role: 'status' }, h('div', { class: 'chp-logo-big', html: logoSvg({ size: 48 }) }), h('p', { tx: 'chirp.waking' })));
    const st = await loadState();
    if (!st) { view.replaceChildren(h('div', { class: 'chp-empty' }, h('p', { tx: 'chirp.unavailable' }))); return; }
    // the world speaks the person's language unless they chose another
    if (!st.settings.langChosen && st.settings.lang !== locale() && !opts.keepLang) {
      const r = await run('chirp.settings', { lang: locale() }, { quiet: true });
      if (r) S.st.settings = r;
    }
    paintRail();
    if (opts.view) nav.go(viewName(opts.view), opts.args || {}); else nav.go('home');
  })();
}

definePanel({ id: 'chirp', titleKey: 'chirp.title', icon: 'chat', size: [1120, 780], min: [320, 420], css: '/chirp/chirp.css', build });

const viewName = (v) => (sections.has(v) ? `section:${v}` : v);
/** Opens Chirp (optionally on a view: home, explore, notifications, rooms, stories, graph, history, cast, profile, settings, or a part's section). */
export function open(view, args) {
  const already = !!document.querySelector('.chp');
  const r = openPanel('chirp', { view, args });
  if (already && view) nav.go(viewName(view), args || {});
  return r;
}

/** A link to Chirp in the chat side list, so it reads as a normal part of the app. */
function sideLink(tries = 0) {
  // a retry can fire after the page (or a test DOM) is gone
  if (typeof document === 'undefined') return;
  const side = document.querySelector('.cx-side');
  if (!side) { if (tries < 40) setTimeout(() => sideLink(tries + 1), 500); return; }
  if (side.querySelector('.chp-sidelink')) return;
  const b = h('button', { type: 'button', class: 'chp-sidelink', on: { click: () => open() } }, h('span', { class: 'chp-sidelink-i', html: logoSvg({ size: 18 }) }), h('span', { tx: 'chirp.title' }), h('span', { class: 'chp-sidelink-d', tx: 'chirp.side' }));
  const top = side.querySelector('.cx-side-top');
  if (top) top.after(b); else side.prepend(b);
}

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  ensureCss('/chirp/chirp.css');
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('chirp.title'), label: t('chirp.open'), icon: 'chat', chat: true, run: () => open() },
    { group: t('chirp.title'), label: t('chirp.nav.notifications'), icon: 'bell', chat: true, run: () => open('notifications') },
    { group: t('chirp.title'), label: t('chirp.nav.rooms'), icon: 'mic', chat: true, run: () => open('rooms') }
  ]);
  window.hivedeskChat?.addFeatures?.({ chirp: () => open() });
  sideLink();
  const g = (globalThis.hivedeskChirp ||= {});
  Object.assign(g, {
    open,
    // Carreira and Fotos are tabs of Home; any other part (messages, groups, love, the Favo bank) gets a place in the side navigation
    registerTab(id, render, meta = {}) {
      const k = String(id);
      if (k === 'carreira' || k === 'fotos' || meta.home) tabs.set(k, render);
      else sections.set(k, { icon: meta.icon || 'chat', labelKey: meta.labelKey || meta.label || `chirp.tab.${k}`, render });
      rebuildNav?.();
    },
    registerSection(id, def) { sections.set(String(id), def); rebuildNav?.(); },
    addProfileExtra(fn) { profileExtras.push(fn); },
    /** Repaints the side navigation (section badges such as unread messages). */
    refreshNav: () => rebuildNav?.(),
    rebuildNav: () => rebuildNav?.(),
    hasSection: (id) => sections.has(String(id)),
    profileExtras
  });
  // parts that loaded before this module queued their tabs
  for (const [id, r] of Object.entries(g.pendingTabs || {})) tabs.set(id, r);
  for (const [id, d] of Object.entries(g.pendingSections || {})) sections.set(id, d);
  // the social side (messages, groups, love, Carreira, Fotos) and the Favo bank, each from its own folder when there
  for (const part of ['./social/index.js', './favo/index.js', './society/index.js', './apps/index.js']) import(part).then((m) => m.install?.()).catch(() => {});
  for (const name of ['hivedesk-chirp-ready', 'hivedesk:chirp-ready']) { try { globalThis.dispatchEvent?.(new Event(name)); } catch { /* fine */ } }
}
