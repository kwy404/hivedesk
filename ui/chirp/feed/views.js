// Views of the Chirp window that read the feed: a profile (affection hearts and bars toward the user, mood,
// relationships, edit personality), a thread (with typing and the reply being written live, export as a
// vertical video), notifications, and explore (search, trending, communities).
import { h, icon } from '../../js/dom.js';
import { t, has, fmtNumber } from '../../js/i18n.js';
import { ask, saveText } from '../../js/panel.js';
import { notify } from '../../js/notify.js';
import { S, ME, nav, run, avatar, nameRow, person, ago, onLive, speak, num, loadState } from './kit.js';
import { card, remember } from './card.js';
import { composer, feedView } from './feed.js';
import { withSkeleton } from '../skeleton.js';

const METERS = ['affection', 'trust', 'attraction', 'respect', 'irritation'];

/** Five hearts for affection and a bar per meter. */
export function meters(m, { labelKey = 'chirp.meters.toYou' } = {}) {
  if (!m) return null;
  const full = Math.round(m.affection / 20);
  const hearts = h('div', { class: 'chp-hearts', role: 'img', 'aria-label': t('chirp.meters.hearts', { n: full }) },
    Array.from({ length: 5 }, (_, i) => { const s = h('span', { class: `chp-heart ${i < full ? 'on' : ''}` }); s.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>'; return s; }));
  return h('div', { class: 'chp-meters' }, h('div', { class: 'chp-meters-h' }, h('span', { tx: labelKey }), hearts),
    METERS.map((k) => h('div', { class: `chp-meter chp-meter-${k}` }, h('span', { class: 'chp-meter-l', tx: `chirp.meter.${k}` }),
      h('span', { class: 'chp-bar' }, h('span', { style: { width: `${Math.round(m[k])}%` } })), h('span', { class: 'chp-meter-n', text: String(Math.round(m[k])) }))));
}

/* ---------- profile ---------- */
export async function profileView(host, { id = ME } = {}) {
  const r = await withSkeleton(host, 'profile', run('chirp.profile', { id }));
  if (!r) return;
  const p = r.profile;
  S.people.set(id, { ...person(id), ...p });
  const isMe = id === ME;
  const follow = isMe ? null : h('button', { type: 'button', class: `chp-btn ${r.iFollow ? 'chp-btn-q' : 'chp-btn-p'}`, tx: r.iFollow ? 'chirp.unfollow' : 'chirp.follow', on: { click: async () => { const x = await run('chirp.follow', { id, on: !r.iFollow }); if (x) { S.following = r.iFollow ? (S.following || []).filter((f) => f !== id) : [...(S.following || []), id]; nav.refresh(); } } } });
  const listen = isMe ? null : h('button', { type: 'button', class: 'chp-btn chp-btn-q', on: { click: async () => { try { await speak(p.bio || p.name, r.voice || {}); } catch { /* notice shown */ } } } }, icon('volume'), h('span', { tx: 'chirp.listen' }));
  const mood = r.mood > 0.3 ? 'good' : r.mood < -0.3 ? 'bad' : 'ok';
  const facts = isMe ? [] : [p.job, p.age ? t('chirp.age', { n: p.age }) : '', p.origin].filter(Boolean);
  const head = h('section', { class: 'chp-prof' },
    h('div', { class: 'chp-prof-top' }, avatar(id, 'xl', { click: false }),
      h('div', { class: 'chp-prof-id' }, nameRow(id), p.presence ? h('span', { class: 'chp-muted', tx: `chirp.activity.${p.presence.activity}` }) : null),
      h('span', { class: 'grow' }), listen,
      !isMe && globalThis.hivedeskChirp?.hasSection?.('dms') ? h('button', { type: 'button', class: 'chp-btn chp-btn-q', on: { click: () => nav.go('section:dms', { open: id }) } }, icon('chat'), h('span', { tx: 'chirp.message' })) : null,
      follow,
      isMe ? h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.me.edit', on: { click: () => editMe(p) } }) : h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.persona.edit', on: { click: () => nav.go('persona', { id }) } })),
    p.bio ? h('p', { class: 'chp-bio', text: p.bio }) : null,
    facts.length ? h('p', { class: 'chp-muted', text: facts.join(' · ') }) : null,
    h('div', { class: 'chp-stats' },
      h('span', {}, h('b', { text: num(p.posts) }), ' ', h('span', { tx: 'chirp.stat.posts' })),
      h('span', {}, h('b', { text: num(p.followers) }), ' ', h('span', { tx: 'chirp.stat.followers' })),
      h('span', {}, h('b', { text: num(p.following) }), ' ', h('span', { tx: 'chirp.stat.following' })),
      h('span', {}, h('b', { text: String(p.reputation) }), ' ', h('span', { tx: 'chirp.stat.reputation' })),
      isMe ? null : h('span', { class: `chp-mood chp-mood-${mood}`, tx: `chirp.mood.${mood}` }),
      r.followsMe ? h('span', { class: 'chp-chip', tx: 'chirp.followsYou' }) : null),
    isMe ? null : h('div', { class: 'chp-prof-grid' }, meters(r.toMe), meters(r.fromMe, { labelKey: 'chirp.meters.fromYou' })),
    r.ties?.length ? h('div', { class: 'chp-ties' }, h('h3', { class: 'chp-h3', tx: isMe ? 'chirp.ties.mine' : 'chirp.ties' }),
      h('div', { class: 'chp-ties-l' }, r.ties.map((x) => h('button', { type: 'button', class: `chp-tie chp-f-${x.feeling}`, on: { click: () => nav.go('profile', { id: x.id }) } }, avatar(x.id, 'xs', { click: false }), h('span', { text: person(x.id).name }), h('span', { class: 'chp-muted', tx: `chirp.feeling.${x.feeling}` }))))) : null);
  host.append(head);
  const ext = globalThis.hivedeskChirp?.profileExtras || [];
  for (const fn of ext) { try { const el = await fn(id, p); if (el) host.append(el); } catch (err) { console.error(err); } }
  const tabs = h('div', { class: 'chp-modes', role: 'tablist' });
  const list = h('div');
  const show = (replies) => {
    for (const b of tabs.children) b.setAttribute('aria-selected', String((b.dataset.r === '1') === replies));
    list.replaceChildren();
    if (replies) run('chirp.profile', { id, replies: true }).then((x) => { for (const q of x?.posts.refs || []) remember(q); for (const q of x?.posts.items || []) list.append(card(q)); });
    else feedView(list, { authorId: id, noComposer: true });
  };
  for (const [r2, key] of [['0', 'chirp.prof.posts'], ['1', 'chirp.prof.replies']]) { const b = h('button', { type: 'button', role: 'tab', class: 'chp-mode', tx: key, on: { click: () => show(r2 === '1') } }); b.dataset.r = r2; tabs.append(b); }
  host.append(tabs, list);
  show(false);
}

function editMe(p) {
  const name = h('input', { class: 'chp-field', value: p.name, maxLength: 60, ta: 'chirp.me.name' });
  const handle = h('input', { class: 'chp-field', value: p.handle, maxLength: 20, ta: 'chirp.me.handle' });
  const bio = h('textarea', { class: 'chp-field', rows: 3, maxLength: 240, value: p.bio || '', ta: 'chirp.me.bio' });
  const form = h('div', { class: 'chp-form' },
    h('label', {}, h('span', { tx: 'chirp.me.name' }), name), h('label', {}, h('span', { tx: 'chirp.me.handle' }), handle), h('label', {}, h('span', { tx: 'chirp.me.bio' }), bio),
    h('div', { class: 'chp-row' }, h('span', { class: 'grow' }), h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: 'chirp.save', on: { click: async () => { const r = await run('chirp.me.update', { name: name.value, handle: handle.value, bio: bio.value }); if (r) { await loadState(); nav.refresh(); } } } })));
  nav.sheet?.('chirp.me.edit', form);
}

/* ---------- persona editor (edit personality) ---------- */
export async function personaView(host, { id }) {
  const c = await run('chirp.character.get', { id });
  if (!c) return;
  const slider = (k) => { const i = h('input', { type: 'range', min: 0, max: 100, value: Math.round(c.traits[k] * 100), class: 'chp-range', ta: `chirp.trait.${k}` }); i.dataset.k = k; return h('label', { class: 'chp-slider' }, h('span', { tx: `chirp.trait.${k}` }), i); };
  const field = (k, rows = 1) => { const el = rows > 1 ? h('textarea', { class: 'chp-field', rows, value: Array.isArray(c[k]) ? c[k].join(', ') : c[k] || '' }) : h('input', { class: 'chp-field', value: Array.isArray(c[k]) ? c[k].join(', ') : c[k] || '' }); el.dataset.k = k; return h('label', {}, h('span', { tx: `chirp.field.${k}` }), el); };
  const form = h('div', { class: 'chp-form' },
    h('div', { class: 'chp-row' }, avatar(id, 'lg', { click: false }), nameRow(id)),
    field('bio', 3), field('job'), field('style', 2), field('likes'), field('dislikes'), field('quirks'), field('values'), field('topics'),
    h('div', { class: 'chp-sliders' }, ['o', 'c', 'e', 'a', 'n'].map(slider)),
    h('p', { class: 'chp-muted', tx: 'chirp.persona.adult', txArgs: { n: c.age } }),
    h('div', { class: 'chp-row' },
      h('button', { type: 'button', class: 'chp-btn chp-btn-q chp-danger', tx: 'chirp.persona.remove', on: { click: async () => { if (await ask({ title: t('chirp.persona.remove'), text: t('chirp.persona.removeQ', { name: c.name }), yes: t('chirp.persona.remove') })) { await run('chirp.character.remove', { id }); await loadState(); nav.go('home'); } } } }),
      h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: 'chirp.save', on: { click: async () => {
        const patch = { traits: {} };
        for (const el of form.querySelectorAll('[data-k]')) {
          const k = el.dataset.k;
          if (el.type === 'range') patch.traits[k] = Number(el.value) / 100;
          else patch[k] = ['likes', 'dislikes', 'quirks', 'values', 'topics'].includes(k) ? el.value.split(',').map((x) => x.trim()).filter(Boolean) : el.value;
        }
        const r = await run('chirp.character.update', { id, patch });
        if (r) { notify({ title: t('chirp.saved'), tone: 'good', timeout: 2500 }); await loadState(); nav.go('profile', { id }); }
      } } })));
  host.append(h('h2', { class: 'chp-h2', tx: 'chirp.persona.title', txArgs: { name: c.name } }), form);
}

/* ---------- thread ---------- */
export async function threadView(host, { id, reply = false } = {}) {
  const th = await run('chirp.thread', { id });
  if (!th) return;
  for (const p of [...th.ancestors, th.post, ...th.replies, ...th.deeper, th.quote].filter(Boolean)) remember(p);
  const wrap = h('div', { class: 'chp-thread' });
  for (const a of th.ancestors) wrap.append(card(a, { compact: true }));
  wrap.append(card(th.post, { focus: true, compact: true }));
  const exportBtn = h('button', { type: 'button', class: 'chp-btn chp-btn-q' }, icon('film'), h('span', { tx: 'chirp.export.btn' }));
  exportBtn.addEventListener('click', () => exportThread(id));
  wrap.append(h('div', { class: 'chp-row chp-thread-tools' }, h('span', { class: 'grow' }), exportBtn));
  wrap.append(composer({ replyTo: id, autofocus: reply, compact: true, onSent: (p) => { add(p); } }));
  const live = h('div', { class: 'chp-live-replies' });
  const replies = h('div', { class: 'chp-replies' });
  const shown = new Set();
  const add = (p) => { if (shown.has(p.id)) return; shown.add(p.id); replies.append(card(p, { compact: p.replyTo === id })); };
  for (const r of th.replies) add(r);
  for (const r of th.deeper) add(r);
  wrap.append(live, replies);
  host.append(wrap);
  // replies being written now: a typing line and the words as they stream in
  const writing = new Map();
  const off = onLive((type, d) => {
    if (type === 'chirp.post' && (d.rootId === (th.post.rootId || th.post.id) || d.replyTo === id)) { remember(d); writing.get(d.authorId)?.remove(); writing.delete(d.authorId); add(d); }
    else if (type === 'chirp.typing' && d.replyTo && (d.replyTo === id || shown.has(d.replyTo))) {
      if (d.on && !writing.has(d.characterId)) {
        const row = h('div', { class: 'chp-writing' }, avatar(d.characterId, 'sm', { click: false }), h('div', {}, h('span', { class: 'chp-typing-n', text: t('chirp.typing', { name: person(d.characterId).name }) }), h('p', { class: 'chp-stream' })));
        row.dataset.key = d.key;
        writing.set(d.characterId, row);
        live.append(row);
      } else if (!d.on) { writing.get(d.characterId)?.remove(); writing.delete(d.characterId); }
    } else if (type === 'chirp.stream') {
      const row = writing.get(d.characterId);
      if (row) row.querySelector('.chp-stream').textContent += d.token;
    }
  });
  nav.onLeave(off);
}

async function exportThread(id) {
  const body = h('div', { class: 'chp-form' }, h('p', { tx: 'chirp.export.intro' }));
  const script = h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.export.script' });
  const video = h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: 'chirp.export.video' });
  const status = h('p', { class: 'chp-muted', role: 'status' });
  body.append(h('div', { class: 'chp-row' }, script, video), status);
  script.addEventListener('click', async () => {
    const r = await run('chirp.export.thread', { id });
    if (!r) return;
    saveText('chirp-thread.txt', r.script.text, 'text/plain');
    saveText('chirp-thread.srt', r.script.srt, 'text/plain');
  });
  video.addEventListener('click', async () => {
    status.textContent = t('chirp.export.working');
    const r = await run('chirp.export.thread', { id, video: true });
    if (!r) { status.textContent = ''; return; }
    if (r.video?.needsInstall) status.textContent = t('chirp.export.needs');
    else if (r.video?.videoId) status.textContent = t('chirp.export.started');
    else { status.textContent = t('chirp.export.scriptOnly'); saveText('chirp-thread.txt', r.script.text, 'text/plain'); }
  });
  nav.sheet?.('chirp.export.title', body);
}

/* ---------- notifications ---------- */
export async function notificationsView(host) {
  const r = await run('chirp.notifications');
  if (!r) return;
  await run('chirp.notifications.read', {}, { quiet: true });
  S.unread = 0;
  nav.badge?.();
  const ICON = { reply: 'chat', mention: 'user', quote: 'words', like: 'star', repost: 'loop', follow: 'people', unfollow: 'people', dm: 'chat', money: 'chart', event: 'bell' };
  if (!r.list.length) { host.append(h('div', { class: 'chp-empty' }, h('p', { tx: 'chirp.notif.empty' }))); return; }
  // a message opens its conversation, a Favo notice the bank (with its own words), a post its thread
  const social = () => globalThis.hivedeskChirpSocial;
  const favo = () => globalThis.hivedeskFavo;
  const openOf = (n) => {
    if ((n.kind === 'dm' || n.kind === 'group') && social()?.openChat && (n.threadId || n.groupId)) return () => social().openChat(n.kind, n.kind === 'dm' ? n.threadId : n.groupId);
    if (n.kind === 'favo' && favo()?.open) return () => favo().open('home');
    if (n.postId) return () => nav.go('thread', { id: n.postId });
    if (n.from) return () => nav.go('profile', { id: n.from });
    return null;
  };
  const textOf = (n) => { if (n.kind === 'favo' && favo()?.noteText) { try { return favo().noteText(n); } catch { return n.text; } } return n.text; };
  host.append(h('div', { class: 'chp-notifs' }, r.list.map((n) => h('button', { type: 'button', class: `chp-notif ${n.read ? '' : 'new'}`, on: { click: () => openOf(n)?.() } },
    h('span', { class: 'chp-notif-i' }, icon(ICON[n.kind] || 'bell')),
    n.from ? avatar(n.from, 'sm', { click: false }) : null,
    h('div', { class: 'chp-notif-b' }, h('span', { text: t(has(`chirp.notif.${n.kind}`) ? `chirp.notif.${n.kind}` : 'chirp.notif.other', { name: person(n.from).name || n.name || '' }) }), textOf(n) ? h('span', { class: 'chp-muted chp-clip', text: textOf(n) }) : null),
    h('span', { class: 'chp-time', text: ago(n.at) })))));
}

/* ---------- explore: search, trending, communities ---------- */
export async function exploreView(host, o = {}) {
  if (o.tag || o.community) {
    host.append(h('h2', { class: 'chp-h2', text: o.tag ? `#${o.tag}` : t(`chirp.cm.${o.community}`) }));
    if (o.community) {
      const cms = await run('chirp.communities', {}, { quiet: true });
      const cm = cms?.list.find((c) => c.id === o.community);
      if (cm) host.append(h('div', { class: 'chp-row' }, h('span', { class: 'chp-muted', tx: 'chirp.cm.members', txArgs: { n: cm.count } }), h('span', { class: 'grow' }),
        h('button', { type: 'button', class: `chp-btn ${cm.joined ? 'chp-btn-q' : 'chp-btn-p'}`, tx: cm.joined ? 'chirp.cm.leave' : 'chirp.cm.join', on: { click: async () => { await run('chirp.community.join', { id: cm.id, on: !cm.joined }); nav.refresh(); } } })));
    }
    feedView(host, { tag: o.tag, community: o.community, noComposer: !o.community });
    return;
  }
  const q = h('input', { class: 'chp-field chp-search', type: 'search', tp: 'chirp.search.ph', ta: 'chirp.search.ph', value: o.q || '' });
  const results = h('div');
  const go = async () => {
    const r = await run('chirp.search', { q: q.value }, { quiet: true });
    results.replaceChildren();
    if (!r) return;
    // the whole world: millions of people from the crowd, jobs, photos, groups (src/chirp/people)
    if (q.value.trim() && globalThis.hivedeskChirp?.hasSection?.('people')) results.append(h('button', { type: 'button', class: 'chp-btn', tx: 'people.searchWorld', on: { click: () => nav.go('section:people', { q: q.value.trim() }) } }));
    if (!r.people.length && !r.posts.length) { results.append(h('div', { class: 'chp-empty' }, h('p', { tx: 'chirp.search.none' }))); return; }
    if (r.people.length) results.append(h('div', { class: 'chp-people' }, r.people.map((c) => { S.people.set(c.id, { ...person(c.id), ...c }); return personRow(c.id); })));
    for (const p of r.posts) results.append(card(p));
  };
  let timer = null;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(go, 250); });
  host.append(q, results);
  if (o.q) go();
  const tr = await run('chirp.trends', {}, { quiet: true });
  host.append(h('h3', { class: 'chp-h3', tx: 'chirp.trending' }), trendList(tr?.trends || []));
  const cms = await run('chirp.communities', {}, { quiet: true });
  if (cms) host.append(h('h3', { class: 'chp-h3', tx: 'chirp.communities' }), h('div', { class: 'chp-cms' }, cms.list.map((c) => h('button', { type: 'button', class: `chp-cm ${c.joined ? 'on' : ''}`, on: { click: () => nav.go('explore', { community: c.id }) } },
    h('span', { class: 'chp-cm-t', tx: `chirp.cm.${c.id}` }), h('span', { class: 'chp-muted', tx: 'chirp.cm.members', txArgs: { n: c.count } })))));
}

export function trendList(trends) {
  if (!trends.length) return h('p', { class: 'chp-muted', tx: 'chirp.trends.none' });
  return h('ol', { class: 'chp-trends' }, trends.map((x, i) => h('li', {}, h('button', { type: 'button', on: { click: () => nav.go('explore', { tag: x.tag }) } },
    h('span', { class: 'chp-muted', text: String(i + 1) }), h('span', { class: 'chp-trend-t', text: `#${x.tag}` }), h('span', { class: 'chp-muted', tx: 'chirp.trends.count', txArgs: { n: x.count } })))));
}

export function personRow(id) {
  const p = person(id);
  return h('button', { type: 'button', class: 'chp-person', on: { click: () => nav.go('profile', { id }) } }, avatar(id, 'sm', { click: false }),
    h('div', { class: 'chp-person-b' }, nameRow(id, { title: false }), p.bio ? h('span', { class: 'chp-muted chp-clip', text: p.bio }) : null));
}

export const fmtN = (n) => fmtNumber(n);
