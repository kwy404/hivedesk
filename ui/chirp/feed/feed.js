// The Feed tab: the composer, For You and Following, the list of chirps with older pages on scroll, and the
// new chirps pill (new chirps from others wait above the list until the person asks for them, so the list
// never jumps while reading). Everything arrives live over the WebSocket.
import { h, icon } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { S, ME, nav, run, avatar, onLive, person } from './kit.js';
import { card, remember } from './card.js';
import { skeleton } from '../skeleton.js';

// the population of the world (people search, the Algoritmo screen, crowd numbers under cards), from its own folder
import('../people/index.js').then((m) => m.install?.()).catch(() => {});

/** The composer: text, a poll, and quote or reply context. Calls onSent(post). */
export function composer({ replyTo = null, quoteOf = null, community = null, onSent, autofocus = false, compact = false } = {}) {
  const max = 1000;
  const area = h('textarea', { class: 'chp-input', rows: compact ? 2 : 3, maxLength: max, tp: replyTo ? 'chirp.compose.reply' : 'chirp.compose.ph', ta: 'chirp.compose.label' });
  const left = h('span', { class: 'chp-muted chp-left' });
  let pollOn = false;
  const pollBox = h('div', { class: 'chp-pollin', hidden: true }, [0, 1, 2].map((i) => h('input', { class: 'chp-field', maxLength: 60, tp: 'chirp.compose.option', txArgs: { n: i + 1 } })));
  const send = h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: replyTo ? 'chirp.compose.replyBtn' : 'chirp.compose.send', disabled: true });
  const sync = () => { const n = area.value.trim().length; send.disabled = !n; left.textContent = n > max - 80 ? String(max - n) : ''; };
  area.addEventListener('input', sync);
  area.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); go(); } });
  async function go() {
    const text = area.value.trim();
    if (!text) return;
    send.disabled = true;
    const options = pollOn ? [...pollBox.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean) : [];
    const p = await run('chirp.post', { text, replyTo, quoteOf, community, kind: options.length >= 2 ? 'poll' : 'text', poll: options.length >= 2 ? { options } : undefined });
    send.disabled = false;
    if (!p) return;
    area.value = '';
    for (const i of pollBox.querySelectorAll('input')) i.value = '';
    sync();
    remember(p);
    onSent?.(p);
  }
  send.addEventListener('click', go);
  const tools = h('div', { class: 'chp-compose-tools' },
    replyTo ? null : h('button', { type: 'button', class: 'chp-ib', ta: 'chirp.compose.poll', title: t('chirp.compose.poll'), on: { click: () => { pollOn = !pollOn; pollBox.hidden = !pollOn; } } }, icon('list')),
    h('span', { class: 'grow' }), left, send);
  if (autofocus) requestAnimationFrame(() => area.focus());
  return h('div', { class: `chp-compose ${compact ? 'compact' : ''}` }, avatar(ME, 'md', { dot: false }), h('div', { class: 'chp-compose-b' }, area, pollBox, tools));
}

/**
 * The feed view.
 * @param {HTMLElement} host
 * @param {{ tab?: string, mode?: string, community?: string, tag?: string, authorId?: string, noComposer?: boolean }} o
 */
export function feedView(host, o = {}) {
  const tab = o.tab || 'feed';
  let mode = o.mode || 'forYou';
  const list = h('div', { class: 'chp-list', role: 'feed', 'aria-busy': 'false' });
  const pill = h('button', { type: 'button', class: 'chp-pill', hidden: true, on: { click: () => showPending() } });
  const typingBar = h('div', { class: 'chp-typing', role: 'status', hidden: true });
  const more = h('div', { class: 'chp-more' });
  let next = null;
  let loading = false;
  const pending = [];
  const shown = new Set();

  const modes = h('div', { class: 'chp-modes', role: 'tablist' }, ['forYou', 'following'].map((m) => h('button', { type: 'button', role: 'tab', class: 'chp-mode', 'aria-selected': String(m === mode), tx: `chirp.mode.${m}`, on: { click: () => { mode = m; for (const b of modes.children) b.setAttribute('aria-selected', String(b.dataset.m === m)); load(true); } } })));
  for (const [i, m] of ['forYou', 'following'].entries()) modes.children[i].dataset.m = m;

  host.append(
    ...[tab === 'feed' && !o.authorId && !o.tag ? modes : null,
    o.noComposer ? null : composer({ community: o.community || null, onSent: (p) => { if (!p.replyTo) prepend([p]); } }),
    typingBar, pill, list, more].filter((x) => x != null && x !== false));

  function prepend(items) {
    for (const p of items.slice().reverse()) {
      if (shown.has(p.id)) continue;
      shown.add(p.id);
      list.prepend(card(p));
    }
  }

  async function load(reset = false) {
    if (loading) return;
    loading = true;
    list.setAttribute('aria-busy', 'true');
    if (reset) { list.replaceChildren(); shown.clear(); next = null; pending.length = 0; paintPill(); }
    // posts shaped placeholders while the first page comes
    const sk = list.children.length ? null : list.appendChild(skeleton('feed'));
    const r = await run('chirp.feed', { tab, mode: o.authorId || o.tag || o.community ? 'latest' : mode, before: reset ? undefined : next, limit: 25, community: o.community, tag: o.tag, authorId: o.authorId }, { quiet: true });
    loading = false;
    sk?.remove();
    list.setAttribute('aria-busy', 'false');
    if (!r) return;
    next = r.next;
    // the chirps a reply or quote points at come with the page, so cards can show them
    for (const p of [...(r.refs || []), ...r.items]) remember(p);
    for (const p of r.items) { if (shown.has(p.id)) continue; shown.add(p.id); list.append(card(p)); }
    if (!list.children.length) list.append(h('div', { class: 'chp-empty' }, h('p', { tx: mode === 'following' ? 'chirp.empty.following' : 'chirp.empty.feed' })));
    more.replaceChildren(...[next ? h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.more', on: { click: () => load() } }) : null].filter((x) => x != null && x !== false));
  }

  function paintPill() {
    pill.hidden = !pending.length;
    if (!pending.length) return;
    const faces = [...new Set(pending.map((p) => p.authorId))].slice(0, 3);
    pill.replaceChildren(icon('arrow', 'chp-up'), ...faces.map((id) => avatar(id, 'xs', { dot: false, click: false })), h('span', { tx: 'chirp.newPosts', txArgs: { n: pending.length } }));
  }
  function showPending() {
    prepend(pending.splice(0));
    paintPill();
    list.querySelector('.chp-empty')?.remove();
    host.closest('.chp-main')?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function fits(p) {
    if (p.tab !== tab || p.replyTo) return false;
    if (o.authorId) return p.authorId === o.authorId;
    if (o.tag) return p.tags.includes(o.tag);
    if (o.community) return p.community === o.community;
    if (mode === 'following') return p.authorId === ME || (S.st?.me && followingSet().has(p.authorId));
    return true;
  }
  const followingSet = () => new Set(S.following || []);

  const typing = new Map();
  function paintTyping() {
    const ids = [...typing.keys()].slice(0, 3);
    typingBar.hidden = !ids.length;
    if (!ids.length) return;
    typingBar.replaceChildren(h('span', { class: 'chp-dots' }, h('i'), h('i'), h('i')), h('span', { text: t(ids.length > 1 ? 'chirp.typingMany' : 'chirp.typing', { name: person(ids[0]).name, n: ids.length - 1 }) }));
  }

  const off = onLive((type, d) => {
    if (type === 'chirp.post') {
      remember(d);
      if (!fits(d) || shown.has(d.id)) return;
      if (d.authorId === ME) { prepend([d]); return; }
      pending.unshift(d);
      if (pending.length > 50) pending.length = 50;
      paintPill();
    } else if (type === 'chirp.typing') {
      if (d.on && !d.replyTo) typing.set(d.characterId, Date.now()); else typing.delete(d.characterId);
      paintTyping();
    }
  });
  nav.onLeave(off);
  load(true);
  return { reload: () => load(true), close: off };
}
