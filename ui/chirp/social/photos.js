// Fotos: the visual tab of Chirp. Stories along the top (gone after 24 hours), a grid of photos and reels with
// their filters, a viewer with likes and comments, profile grids, influencer and sponsored labels, and posting
// the user's own photo or story with a filter.
import { h, clear, icon } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, onLive, loadPeople, nameOf, avatar, when, picture, upload, pickPicture, sheet, btn, ib, oops } from './common.js';

export const FILTERS = ['none', 'warm', 'cool', 'mono', 'fade', 'vivid', 'noir'];

/** @param {HTMLElement} host @returns {() => void} */
export function renderPhotos(host) {
  host.classList.add('cs-root', 'cs-photos');
  const S = { data: null, profile: null };
  const storiesEl = h('div', { class: 'cs-stories', role: 'list' });
  const bar = h('div', { class: 'cs-photobar' },
    btn('chirp.social.photos.post', 'camera', () => compose(false), 'btn btn-sm btn-primary'),
    btn('chirp.social.photos.story', 'plus', () => compose(true)));
  const gridEl = h('div', { class: 'cs-grid' });
  const head = h('div', { class: 'cs-gridhead' });
  clear(host).append(storiesEl, bar, head, gridEl);

  async function load() {
    S.data = await cmd('chirp.photos.feed', {}).catch((err) => { oops(err); return null; });
    paint();
  }
  const filterOf = (p) => (FILTERS.includes(p.meta?.filter) ? p.meta.filter : 'none');

  function paintStories() {
    clear(storiesEl);
    const byAuthor = new Map();
    for (const s of S.data?.stories || []) { if (!byAuthor.has(s.authorId)) byAuthor.set(s.authorId, []); byAuthor.get(s.authorId).push(s); }
    for (const [id, list] of byAuthor) {
      const seen = list.every((s) => s.seen);
      storiesEl.append(h('button', { type: 'button', role: 'listitem', class: ['cs-story', seen && 'seen'], on: { click: () => viewStories(list) } }, avatar(id, 52), h('span', { text: id === 'me' ? t('chirp.social.you') : String(nameOf(id)).split(' ')[0] })));
    }
    if (!byAuthor.size) storiesEl.append(h('p', { class: 'cs-sub', tx: 'chirp.social.photos.noStories' }));
  }

  function tile(p) {
    return h('button', { type: 'button', class: 'cs-tile', on: { click: () => viewPost(p) } },
      picture(p.media, { filter: filterOf(p) }),
      !p.media ? h('span', { class: 'cs-tile-text', text: p.text }) : null,
      p.kind === 'reel' ? h('span', { class: 'cs-tile-badge' }, icon('play')) : null,
      p.meta?.sponsored ? h('span', { class: 'cs-tile-ad', tx: 'chirp.social.photos.ad' }) : null,
      h('span', { class: 'cs-tile-likes' }, icon('star'), String((p.likes || []).length)));
  }

  function paint() {
    paintStories();
    clear(head); clear(gridEl);
    const list = S.profile ? S.profile.posts : (S.data?.posts || []);
    if (S.profile) {
      head.append(ib('chirp.social.back', 'chevronL', () => { S.profile = null; paint(); }), avatar(S.profile.id, 48),
        h('div', {}, h('b', { text: S.profile.name }), h('div', { class: 'cs-sub', text: `@${S.profile.handle}` }), S.profile.influencer ? h('span', { class: 'cs-chip', tx: 'chirp.social.photos.influencer' }) : null),
        h('span', { class: 'cs-sub', tx: 'chirp.social.photos.count', txArgs: { n: list.length } }));
    }
    if (!list.length) gridEl.append(h('p', { class: 'cs-empty', tx: 'chirp.social.photos.empty' }));
    for (const p of list) gridEl.append(tile(p));
  }

  async function openProfile(id) {
    S.profile = await cmd('chirp.photos.grid', { id }).catch((err) => { oops(err); return null; });
    paint();
  }

  async function viewPost(p) {
    const th = await cmd('chirp.thread', { id: p.id }).catch(() => null);
    await sheet(nameOf(p.authorId), (body, done) => {
      const comments = h('div', { class: 'cs-comments' }, ...(th?.replies || []).map((c) => h('div', { class: 'cs-comment' }, h('b', { text: nameOf(c.authorId) }), ' ', h('span', { text: c.text }))));
      const input = h('input', { class: 'field-in', tp: 'chirp.social.photos.addComment', ta: 'chirp.social.photos.addComment', maxLength: 500 });
      const like = h('button', { type: 'button', class: ['cs-like', (p.likes || []).includes('me') && 'on'], on: { click: async () => { const r = await run('chirp.photos.like', { postId: p.id }); if (r) { like.classList.toggle('on'); { const n = Array.isArray(r.likes) ? r.likes.length : Number(r.likes); like.lastChild.textContent = Number.isFinite(n) && n > 0 ? String(n) : ''; } } } } }, icon('star'), h('span', { text: String((p.likes || []).length) }));
      const send = async () => { const text = input.value.trim(); if (!text) return; input.value = ''; const c = await run('chirp.photos.comment', { postId: p.id, text }); if (c) comments.append(h('div', { class: 'cs-comment' }, h('b', { tx: 'chirp.social.you' }), ' ', h('span', { text: c.text }))); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
      body.classList.add('cs-viewer');
      body.append(...[picture(p.media, { filter: filterOf(p), cls: 'cs-big' }),
        h('div', { class: 'cs-post-h' }, h('button', { type: 'button', class: 'cs-link', text: nameOf(p.authorId), on: { click: () => { done(null); openProfile(p.authorId); } } }), p.meta?.sponsored ? h('span', { class: 'cs-chip', tx: 'chirp.social.photos.ad' }) : null, h('span', { class: 'cs-time', text: when(p.at) })),
        p.text ? h('p', { class: 'cs-text', text: p.text }) : null, like, comments, h('div', { class: 'cs-compose' }, input, btn('chirp.social.send', 'arrow', send, 'btn btn-sm btn-primary'))].filter((x) => x != null && x !== false));
    });
  }

  function viewStories(list) {
    let i = 0;
    let timer = null;
    const box = h('div', { class: 'cs-storyview' });
    const back = h('div', { class: 'cs-sheet-back cs-story-back', role: 'dialog', 'aria-modal': 'true', on: { click: (e) => { if (e.target === back) close(); } } }, box);
    const close = () => { clearTimeout(timer); back.remove(); load(); };
    const show = () => {
      const s = list[i];
      if (!s) { close(); return; }
      cmd('chirp.photos.view', { id: s.id }).catch(() => {});
      clear(box).append(
        ...[h('div', { class: 'cs-story-bars' }, ...list.map((_, k) => h('i', { class: k < i ? 'done' : k === i ? 'now' : '' }))),
        h('div', { class: 'cs-story-h' }, avatar(s.authorId, 28), h('b', { text: nameOf(s.authorId) }), h('span', { class: 'cs-time', text: when(s.at) }), ib('chirp.social.close', 'x', close)),
        s.media ? picture(s.media, { filter: s.filter, cls: 'cs-big' }) : h('div', { class: 'cs-story-text', text: s.text }),
        s.media && s.text ? h('p', { class: 'cs-story-cap', text: s.text }) : null,
        h('div', { class: 'cs-story-nav' }, ib('chirp.social.prev', 'chevronL', () => { i = Math.max(0, i - 1); show(); }), ib('chirp.social.next', 'arrow', () => { i++; show(); }))].filter((x) => x != null && x !== false));
      clearTimeout(timer);
      timer = setTimeout(() => { i++; show(); }, 6000);
    };
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') { i++; show(); } if (e.key === 'ArrowLeft') { i = Math.max(0, i - 1); show(); } });
    document.body.append(back);
    show();
    back.querySelector('button')?.focus();
  }

  async function compose(story) {
    const file = await pickPicture();
    if (!file) return;
    let media;
    try { media = await upload(file); } catch (err) { oops(err); return; }
    const v = await sheet(t(story ? 'chirp.social.photos.story' : 'chirp.social.photos.post'), (body, done) => {
      let filter = 'none';
      const prev = picture(media, { cls: 'cs-big' });
      const chips = h('div', { class: 'cs-filters' }, ...FILTERS.map((f) => h('button', { type: 'button', class: ['cs-filter', f === filter && 'on'], tx: `chirp.social.filter.${f}`, on: { click: (e) => { filter = f; prev.className = `cs-pic f-${f} cs-big`; for (const b of chips.children) b.classList.toggle('on', b === e.currentTarget); } } })));
      const cap = h('textarea', { class: 'field-in cs-input', rows: 2, tp: 'chirp.social.photos.caption', ta: 'chirp.social.photos.caption', maxLength: 2200 });
      const reel = h('input', { type: 'checkbox' });
      body.append(...[prev, chips, cap, story ? null : h('label', { class: 'cs-check' }, reel, h('span', { tx: 'chirp.social.photos.asReel' })),
        h('div', { class: 'cs-sheet-f' }, btn('chirp.social.photos.share', 'check', () => done({ filter, caption: cap.value.trim(), reel: reel.checked }), 'btn btn-sm btn-primary'))].filter((x) => x != null && x !== false));
    });
    if (!v) return;
    if (story) await run('chirp.photos.story', { media, text: v.caption, filter: v.filter });
    else await run('chirp.photos.post', { media, caption: v.caption, filter: v.filter, reel: v.reel });
    load();
  }

  let timer = null;
  const off = onLive(['chirp.post', 'chirp.update', 'chirp.story'], (type, d) => {
    if ((type === 'chirp.post' || type === 'chirp.update') && d.tab !== 'fotos') return;
    clearTimeout(timer);
    timer = setTimeout(load, 800);
  });
  loadPeople().then(load);
  return () => { off(); clearTimeout(timer); };
}
