// One chirp as a card: author with the AI mark, time on the simulation clock, the text with links, its media
// (a picture with a placeholder until the image engine is done, a chart, a poll, a live room, the morning
// newspaper with its audio), the quoted chirp, and the action row with live counters that update in place.
import { h, icon } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { scrubNow } from '../../js/text-guard.js';
import { S, ME, nav, run, avatar, nameRow, rich, ago, num, imageUrl, person, speak, stopSpeaking } from './kit.js';

export const posts = new Map();
/** Cards on screen by chirp id, to update counters in place. */
const cards = new Map();

const SVG = {
  heart: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  repost: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10V8a2 2 0 0 1 2-2h11l-3-3M19 14v2a2 2 0 0 1-2 2H6l3 3"/></svg>',
  reply: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  quote: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h7M17 15l3 3-3 3"/></svg>'
};
const svgIcon = (k) => { const s = h('span', { class: 'chp-svg' }); s.innerHTML = SVG[k]; return s; };

export function remember(p) {
  if (p?.id) {
    if (!Array.isArray(p.likes) && !Number.isFinite(p.likes)) p.likes = [];
    if (!Array.isArray(p.reposts) && !Number.isFinite(p.reposts)) p.reposts = [];
    // the crowd's numbers and the For You reasons (src/chirp/people) stay when a frame without them arrives
    const old = posts.get(p.id);
    if (old && old !== p) { if (old.crowd && !p.crowd) p.crowd = old.crowd; if (old.why && !p.why) p.why = old.why; }
    posts.set(p.id, p);
  }
  return p;
}

/** A line chart from points, drawn as SVG (the finance bro's posts). */
function chart(m) {
  const pts = (m.points || []).map(Number).filter(Number.isFinite);
  if (pts.length < 2) return null;
  const min = Math.min(...pts); const max = Math.max(...pts); const W = 300; const H = 110;
  const xy = pts.map((v, i) => `${Math.round((i / (pts.length - 1)) * W)},${Math.round(H - 8 - ((v - min) / (max - min || 1)) * (H - 16))}`).join(' ');
  const up = pts[pts.length - 1] >= pts[0];
  const wrap = h('figure', { class: `chp-chart ${up ? 'up' : 'down'}` });
  wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${xy}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
  const pct = pts[0] ? ((pts[pts.length - 1] - pts[0]) / pts[0]) * 100 : NaN;
  wrap.append(h('figcaption', { text: `${m.label || ''}${Number.isFinite(pct) ? ` ${up ? '+' : ''}${pct.toFixed(1)}%` : ''}` }));
  return wrap;
}

function media(p) {
  const m = p.media;
  if (!m) return null;
  if (m.type === 'chart') return chart(m);
  if (m.type === 'image') {
    if (m.status === 'ready' && m.imageId) return h('div', { class: 'chp-media' }, h('img', { src: imageUrl(m.imageId), alt: m.prompt || '', loading: 'lazy' }));
    if (m.status === 'pending') return h('div', { class: 'chp-media chp-media-wait', role: 'status' }, h('span', { class: 'chp-shimmer' }), h('span', { class: 'chp-media-note', tx: 'chirp.media.pending' }));
    if (m.status === 'failed') return h('div', { class: 'chp-media chp-media-off' }, h('span', { class: 'chp-media-note', tx: 'chirp.media.failed' }));
  }
  return null;
}

function poll(p) {
  if (!p.poll) return null;
  // votes of the cast plus the crowd's votes (src/chirp/people), when the feed carries them
  const opts = Array.isArray(p.poll.options) ? p.poll.options : [];
  const votes = (o, i) => (o?.votes?.length || 0) + (p.crowd?.poll?.[i] || 0);
  const total = opts.reduce((n, o, i) => n + votes(o, i), 0);
  const mine = opts.findIndex((o) => o?.votes?.includes(ME));
  return h('div', { class: 'chp-poll' }, opts.map((o, i) => {
    const pct = total ? Math.round((votes(o, i) / total) * 100) : 0;
    return h('button', { type: 'button', class: `chp-poll-o ${mine === i ? 'on' : ''}`, on: { click: async (e) => { e.stopPropagation(); const r = await run('chirp.vote', { id: p.id, option: i }); if (r) update(r); } } },
      h('span', { class: 'chp-poll-bar', style: { width: `${mine === -1 ? 0 : pct}%` } }), h('span', { class: 'chp-poll-l', text: o?.label }), mine === -1 ? null : h('span', { class: 'chp-poll-p', text: `${pct}%` }));
  }), h('span', { class: 'chp-muted', tx: 'chirp.poll.votes', txArgs: { n: total } }));
}

function newspaper(p) {
  const hl = p.meta?.headlines || [];
  const by = person(p.authorId);
  const play = h('button', { type: 'button', class: 'chp-btn chp-btn-q' }, icon('play'), h('span', { tx: 'chirp.paper.listen' }));
  let playing = false;
  play.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (playing) { stopSpeaking(); playing = false; return; }
    playing = true;
    const prof = await run('chirp.profile', { id: p.authorId }, { quiet: true });
    try { await speak([p.meta?.lead, ...hl].filter(Boolean).join('. '), prof?.voice || {}); } catch { /* notice shown */ }
    playing = false;
  });
  return h('div', { class: 'chp-paper' },
    h('div', { class: 'chp-paper-h' }, h('span', { class: 'chp-paper-t', tx: 'chirp.paper.title' }), h('span', { class: 'chp-muted', text: p.meta?.day || '' })),
    p.meta?.lead ? h('p', { class: 'chp-paper-lead', text: p.meta.lead }) : null,
    h('ol', { class: 'chp-paper-l' }, hl.map((x) => h('li', { text: x }))),
    h('div', { class: 'chp-row' }, play, h('span', { class: 'chp-muted', tx: 'chirp.paper.by', txArgs: { name: by.name } })));
}

function quoteBox(id) {
  const q = posts.get(id);
  if (!q) return null;
  return h('div', { class: 'chp-quote', on: { click: (e) => { e.stopPropagation(); nav.go('thread', { id }); } } },
    h('div', { class: 'chp-quote-h' }, avatar(q.authorId, 'xs', { dot: false, click: false }), nameRow(q.authorId, { title: false }), h('span', { class: 'chp-time', text: q.at ? ago(q.at) : '' })),
    h('div', { class: 'chp-text', text: q.deleted ? t('chirp.deleted') : String(q.text || '').slice(0, 280) }));
}

/** Counts with the crowd of procedural people added (likes, reposts and comments they leave in aggregate). */
// likes and reposts arrive as a list of ids (computer) or as a plain number (phone, crowd, older saves)
const ids = (v) => (Array.isArray(v) ? v : []);
const sizeOf = (v) => (Array.isArray(v) ? v.length : Number.isFinite(Number(v)) ? Number(v) : 0);
const crowdN = (p, kind, n) => (Number(n) || 0) + (p.crowd ? (kind === 'like' ? p.crowd.likes : kind === 'repost' ? p.crowd.reposts : kind === 'reply' ? p.crowd.comments : 0) || 0 : 0);

/** The crowd's comments and why this post was recommended, opened under the card on demand. */
function crowdAct(p, el) {
  if (!p.crowd && !p.why) return null;
  const box = h('div', { class: 'ppl-crowd' });
  const b = h('button', { type: 'button', class: 'chp-act chp-act-why', ta: 'people.crowdOpen', title: t('people.crowdOpen') }, icon('people'), h('span', { class: 'chp-count', text: p.crowd?.views ? num(p.crowd.views) : '' }));
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (box.childElementCount) { box.replaceChildren(); return; }
    globalThis.hivedeskChirp?.people?.crowdBox?.(box, p);
  });
  el._crowdBox = box;
  return b;
}

function action(kind, p) {
  const on = kind === 'like' ? ids(p.likes).includes(ME) : kind === 'repost' ? ids(p.reposts).includes(ME) : false;
  const count = crowdN(p, kind, kind === 'like' ? sizeOf(p.likes) : kind === 'repost' ? sizeOf(p.reposts) : kind === 'reply' ? p.replies || 0 : p.quotes || 0);
  const b = h('button', { type: 'button', class: `chp-act chp-act-${kind} ${on ? 'on' : ''}`, ta: `chirp.act.${kind}`, title: t(`chirp.act.${kind}`) }, svgIcon(kind), h('span', { class: 'chp-count', text: count ? num(count) : '' }));
  b.dataset.kind = kind;
  b.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (kind === 'reply') return nav.go('thread', { id: p.id, reply: true });
    if (kind === 'quote') return nav.compose?.({ quoteOf: p.id });
    const r = await run('chirp.react', { id: p.id, kind });
    if (r) update(r);
  });
  return b;
}

/**
 * A card. o.compact: inside a thread (no reply context line); o.focus: the main chirp of a thread.
 */
export function card(p, o = {}) {
  remember(p);
  const el = h('article', { class: `chp-card ${o.focus ? 'chp-card-focus' : ''} ${p.authorId === ME ? 'mine' : ''}`, tabindex: '0', on: { click: () => { if (!o.focus) { globalThis.hivedeskChirp?.people?.viewed?.(p.id); nav.go('thread', { id: p.id }); } }, keydown: (e) => { if (e.key === 'Enter' && e.target === el && !o.focus) nav.go('thread', { id: p.id }); } } });
  el.dataset.id = p.id;
  fill(el, p, o);
  if (!cards.has(p.id)) cards.set(p.id, new Set());
  cards.get(p.id).add(el);
  return el;
}

function fill(el, p, o) {
  el.replaceChildren();
  el.dataset.kind = p.kind;
  const parent = p.replyTo && !o.compact ? posts.get(p.replyTo) : null;
  const body = h('div', { class: 'chp-card-b' },
    h('div', { class: 'chp-card-h' }, nameRow(p.authorId), h('span', { class: 'chp-time', title: p.at ? new Date(p.at).toLocaleString() : null, text: p.at ? ago(p.at) : '' }),
      p.community ? h('button', { type: 'button', class: 'chp-chip', text: t(`chirp.cm.${p.community}`), on: { click: (e) => { e.stopPropagation(); nav.go('explore', { community: p.community }); } } }) : null),
    p.replyTo && !o.compact ? h('div', { class: 'chp-ctx', tx: 'chirp.replyingTo', txArgs: { handle: parent ? person(parent.authorId).handle : '' } }) : null,
    p.deleted ? h('div', { class: 'chp-text chp-muted', tx: 'chirp.deleted' })
      : p.meta?.newspaper ? newspaper(p)
        : h('div', { class: `chp-text ${o.focus ? 'chp-text-lg' : ''}` }, rich(p.text)),
    p.kind === 'audio' && p.meta?.roomId ? h('button', { type: 'button', class: 'chp-roomcard', on: { click: (e) => { e.stopPropagation(); nav.go('room', { id: p.meta.roomId }); } } }, icon('mic'), h('span', { tx: 'chirp.room.open' })) : null,
    p.meta?.realWorld ? h('div', { class: 'chp-rw' }, icon('globe'), h('span', { text: p.meta.realWorld.title }), h('span', { class: 'chp-muted', text: p.meta.realWorld.source || '' })) : null,
    media(p), poll(p),
    p.quoteOf ? quoteBox(p.quoteOf) : null,
    p.deleted ? null : h('div', { class: 'chp-acts' }, action('reply', p), action('repost', p), action('quote', p), action('like', p), crowdAct(p, el),
      // buttons other parts add to every card (Denunciar from src/chirp/society)
      ...(globalThis.hivedeskChirp?.postActions || []).map((fn) => { try { return fn(p); } catch { return null; } }),
      p.authorId === ME && !p.deleted ? h('button', { type: 'button', class: 'chp-act chp-act-del', ta: 'chirp.act.delete', title: t('chirp.act.delete'), on: { click: async (e) => { e.stopPropagation(); const r = await run('chirp.delete', { id: p.id }); if (r) update({ ...p, deleted: true, text: '' }); } } }, icon('trash')) : null));
  el.append(avatar(p.authorId, 'md'), body);
  if (el._crowdBox) { body.append(el._crowdBox); el._crowdBox = null; }
  // a post still arriving in parts never shows undefined, null or NaN, even before the page guard sees it
  scrubNow(el);
}

/** A chirp changed (picture ready, poll vote, deletion): every card of it is drawn again. */
export function update(p) {
  remember(p);
  for (const el of cards.get(p.id) || []) {
    if (!el.isConnected) { cards.get(p.id).delete(el); continue; }
    fill(el, p, { compact: el.closest('.chp-thread') != null, focus: el.classList.contains('chp-card-focus') });
  }
}

/** Counters from a live frame: { id, likes?, reposts?, replies?, quotes? }; the numbers tick in place. */
export function counts(f) {
  const p = posts.get(f.id);
  if (p) {
    if (f.kind === 'like' || f.kind === 'repost') {
      const key = f.kind === 'like' ? 'likes' : 'reposts';
      if (!Array.isArray(p[key])) p[key] = typeof f[key] === 'number' ? f[key] : sizeOf(p[key]) + (f.on ? 1 : -1);
      else {
        const list = p[key];
        const i = list.indexOf(f.who);
        if (f.on && i === -1) list.push(f.who);
        if (!f.on && i !== -1) list.splice(i, 1);
      }
    }
    if (typeof f.replies === 'number') p.replies = f.replies;
    if (typeof f.quotes === 'number') p.quotes = f.quotes;
  }
  for (const el of cards.get(f.id) || []) {
    if (!el.isConnected) continue;
    for (const kind of ['like', 'repost', 'reply', 'quote']) {
      const b = el.querySelector(`.chp-act-${kind}`);
      if (!b || !p) continue;
      const n = crowdN(p, kind, kind === 'like' ? sizeOf(p.likes) : kind === 'repost' ? sizeOf(p.reposts) : kind === 'reply' ? p.replies : p.quotes);
      const c = b.querySelector('.chp-count');
      const text = n ? num(n) : '';
      if (c.textContent !== text) { c.textContent = text; c.classList.remove('tick'); void c.offsetWidth; c.classList.add('tick'); }
      if (kind === 'like') b.classList.toggle('on', ids(p.likes).includes(ME));
      if (kind === 'repost') b.classList.toggle('on', ids(p.reposts).includes(ME));
    }
  }
}

/** Presence dots of every avatar on screen. */
export function presence(root, id, online) {
  for (const d of root.querySelectorAll(`.chp-av[data-person="${CSS.escape(id)}"] .chp-dot`)) d.hidden = !online;
  if (S.presence) S.presence[id] = { ...(S.presence[id] || {}), online };
}
