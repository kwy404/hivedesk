// Chirp DMs: the chats between the user and the characters. A list (unread badges, moods, typing) and a chat
// with read receipts, "digitando...", voice notes in the character's voice, photos, and the love and safety
// actions (ask out, make it official, propose, break up, ask for a photo, mute, block). Characters write first
// too; new messages arrive live.
import { h, clear, icon } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { skeleton } from '../skeleton.js';
import { focus, cmd, run, onLive, people, loadPeople, nameOf, avatar, when, picture, voiceNote, audioOf, upload, pickPicture, btn, ib, oops } from './common.js';

const LOVE_STEPS = { null: ['date'], flirting: ['date'], crush: ['date'], dating: ['official', 'breakup'], official: ['propose', 'breakup'], engaged: ['marry', 'breakup'], married: ['breakup'], broken_up: ['reconcile'], divorced: ['reconcile'] };

/**
 * @param {HTMLElement} host
 * @param {{ open?: string }} [o]  open: a character id to open at once
 * @returns {() => void} cleanup
 */
export function renderDms(host, o = {}) {
  host.classList.add('cs-root', 'cs-dms');
  const S = { list: null, open: null, thread: null, typing: new Set(), adult: null };
  const listEl = h('div', { class: 'cs-list', role: 'list' });
  const paneEl = h('div', { class: 'cs-pane' });
  const split = h('div', { class: 'cs-split' }, h('aside', { class: 'cs-side' },
    h('div', { class: 'cs-side-h' }, h('h3', { tx: 'chirp.social.dms' }), btn('chirp.social.newMessage', 'plus', () => newMessage())), listEl), paneEl);
  clear(host).append(split);
  listEl.append(skeleton('rows'));

  async function refreshList() {
    S.list = await cmd('chirp.dm.list', {}).catch((err) => { oops(err); return null; });
    paintList();
  }
  function paintList() {
    clear(listEl);
    const rows = S.list?.threads || [];
    if (!rows.length) listEl.append(h('p', { class: 'cs-empty', tx: 'chirp.social.noDms' }));
    for (const r of rows) {
      if (r.name && !people.has(r.id)) people.set(r.id, { id: r.id, name: r.name, handle: r.handle });
      const last = r.last ? (r.last.kind === 'text' ? r.last.text : r.last.kind === 'system' ? t(`chirp.social.sys.${r.last.text}`) : t(`chirp.social.kind.${r.last.kind}`)) : '';
      listEl.append(h('button', { type: 'button', role: 'listitem', class: ['cs-row', S.open === r.id && 'on', r.unread && 'unread'], on: { click: () => openThread(r.id) } },
        avatar(r.id),
        h('span', { class: 'cs-row-t' },
          h('span', { class: 'cs-row-top' }, h('b', { text: r.name }), r.last ? h('span', { class: 'cs-time', text: when(r.last.at) }) : null),
          h('span', { class: 'cs-row-sub' }, S.typing.has(r.id) ? h('i', { tx: 'chirp.social.typing' }) : h('span', { class: 'cs-snip', text: `${r.last?.from === 'me' ? `${t('chirp.social.you')}: ` : ''}${last}` }))),
        r.muted ? icon('volume', 'cs-muted') : null,
        r.unread ? h('span', { class: 'cs-badge', text: String(r.unread) }) : null));
    }
  }

  async function openThread(id) {
    S.open = id;
    focus.thread = id;
    split.dataset.open = '1';
    if (!S.thread || S.thread.id !== id) clear(paneEl).append(skeleton('thread'));
    S.thread = await cmd('chirp.dm.open', { id }).catch((err) => { oops(err); return null; });
    S.adult = await cmd('chirp.love.adult.status', {}).catch(() => null);
    paintThread();
    refreshList();
  }

  const msgsEl = () => paneEl.querySelector('.cs-msgs');
  function bubble(m) {
    if (m.kind === 'system') return h('div', { class: 'cs-sys', text: t(`chirp.social.sys.${m.text}`, { name: nameOf(S.open) }) });
    const mine = m.from === 'me';
    const body = [];
    if (m.kind === 'voice') body.push(mine ? audioOf(m.media) : voiceNote(m.text, m.voice));
    else if (m.kind === 'photo' || m.kind === 'sticker') { body.push(picture(m.media, { cls: m.kind === 'sticker' ? 'cs-sticker' : '' })); if (m.text) body.push(h('div', { class: 'cs-text', text: m.text })); }
    else body.push(h('div', { class: 'cs-text', text: m.text }));
    // Favo adds Pix cards and Copy and Pay buttons for keys and codes (ui/chirp/favo/pix.js)
    const extra = globalThis.hivedeskDmExtras?.(m);
    if (extra?.node) { if (extra.replace) body.splice(0, body.length, extra.node); else body.push(extra.node); }
    const ticks = mine ? h('span', { class: ['cs-tick', m.readAt && 'read'], title: t(m.readAt ? 'chirp.social.read' : m.delivered === false ? 'chirp.social.notDelivered' : 'chirp.social.sent') }, icon(m.delivered === false ? 'x' : 'check')) : null;
    return h('div', { class: ['cs-msg', mine && 'mine'], dataset: { id: m.id } }, h('div', { class: 'cs-bubble' }, ...body, h('span', { class: 'cs-meta' }, when(m.at), ticks)));
  }

  function paintThread() {
    clear(paneEl);
    const th = S.thread;
    if (!th) { paneEl.append(h('div', { class: 'cs-blank' }, icon('chat'), h('p', { tx: 'chirp.social.pickChat' }))); return; }
    const state = th.love?.state || null;
    const steps = LOVE_STEPS[state] || LOVE_STEPS.null;
    const status = h('span', { class: 'cs-status' }, S.typing.has(th.id) ? t('chirp.social.typing') : t(`chirp.social.mood.${th.mood || 'calm'}`));
    const menu = h('div', { class: 'cs-menu', hidden: true },
      ...steps.map((s) => btn(`chirp.social.love.${s}`, s === 'breakup' ? 'x' : 'star', () => love(s))),
      btn('chirp.social.askSelfie', 'camera', () => photo(false)),
      S.adult?.active && state && ['dating', 'official', 'engaged', 'married'].includes(state) ? btn('chirp.social.askIntimate', 'lock', () => photo(true)) : null,
      btn(th.muted ? 'chirp.social.unmute' : 'chirp.social.mute', 'bell', async () => { await run('chirp.dm.mute', { id: th.id, on: !th.muted }); openThread(th.id); }),
      btn(th.blockedByMe ? 'chirp.social.unblock' : 'chirp.social.block', 'x', async () => { await run('chirp.dm.block', { id: th.id, on: !th.blockedByMe }); openThread(th.id); }, 'btn btn-sm btn-bad'));
    const head = h('div', { class: 'cs-head' },
      ib('chirp.social.back', 'chevronL', () => { split.dataset.open = ''; S.open = null; paintList(); }, { class: 'cs-ib cs-back' }),
      avatar(th.id, 40),
      h('div', { class: 'cs-head-t' }, h('b', { text: th.name }), h('span', { class: 'cs-sub' }, status, state ? h('span', { class: 'cs-chip', tx: `chirp.social.state.${state}` }) : null)),
      h('div', { class: 'cs-feel', title: t('chirp.social.feelTitle') }, ...['affection', 'trust', 'attraction', 'irritation'].map((k) => h('span', { class: `cs-meter m-${k}`, title: `${t(`chirp.social.meter.${k}`)} ${Math.round(th.feel?.[k] || 0)}` }, h('i', { style: { width: `${Math.round(th.feel?.[k] || 0)}%` } })))),
      ib('chirp.social.more', 'more', () => { menu.hidden = !menu.hidden; }));
    const msgs = h('div', { class: 'cs-msgs', role: 'log', 'aria-live': 'polite' }, ...(Array.isArray(th.messages) ? th.messages : []).map(bubble));
    const note = th.blockedByThem ? h('p', { class: 'cs-note', tx: 'chirp.social.blockedYou', txArgs: { name: th.name } }) : th.blockedByMe ? h('p', { class: 'cs-note', tx: 'chirp.social.youBlocked' }) : null;
    const input = h('textarea', { class: 'field-in cs-input', rows: 1, tp: 'chirp.social.writeMessage', ta: 'chirp.social.writeMessage' });
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      // the bubble shows at once; the engine's copy replaces it, and a failed send puts the text back
      const temp = { id: `tmp-${Date.now()}`, from: 'me', kind: 'text', text, at: Date.now(), delivered: true };
      addMessage(temp);
      const m = await run('chirp.dm.send', { id: th.id, text });
      msgsEl()?.querySelector(`[data-id="${CSS.escape(temp.id)}"]`)?.remove();
      if (S.thread) S.thread.messages = S.thread.messages.filter((x) => x.id !== temp.id);
      if (m) addMessage(m);
      else if (!input.value) input.value = text;
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    const compose = h('div', { class: 'cs-compose' },
      ib('chirp.social.attachPhoto', 'image', async () => { const f = await pickPicture(); if (!f) return; try { const media = await upload(f); const m = await run('chirp.dm.send', { id: th.id, kind: 'photo', media }); if (m) addMessage(m); } catch (err) { oops(err); } }),
      ...(globalThis.hivedeskDmTools || []).map((tool) => tool({ id: th.id })),
      input, h('button', { type: 'button', class: 'btn btn-sm btn-primary cs-send', ta: 'chirp.social.send', on: { click: send } }, icon('arrow')));
    paneEl.append(...[head, menu, msgs, note, th.blockedByMe ? null : compose].filter((x) => x != null && x !== false));
    msgs.scrollTop = msgs.scrollHeight;
    if (window.matchMedia?.('(min-width: 721px)').matches) input.focus();
  }

  function addMessage(m) {
    if (!S.thread || !m?.id) return;
    if (!Array.isArray(S.thread.messages)) S.thread.messages = [];
    const i = S.thread.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) S.thread.messages[i] = m; else S.thread.messages.push(m);
    const el = msgsEl();
    if (!el) return;
    el.querySelector(`[data-id="${CSS.escape(m.id)}"]`)?.replaceWith(bubble(m)) ?? null;
    if (!el.querySelector(`[data-id="${CSS.escape(m.id)}"]`)) el.append(bubble(m));
    el.scrollTop = el.scrollHeight;
  }

  async function love(step) {
    const r = await run('chirp.love.ask', { id: S.open, step });
    if (r) openThread(S.open);
  }
  async function photo(explicit) {
    const r = await run('chirp.dm.photo', { id: S.open, explicit });
    if (r) openThread(S.open);
  }

  async function newMessage() {
    await loadPeople();
    const pickList = h('div', { class: 'cs-picklist' }, ...[...(S.list?.people || []), ...(S.list?.threads || []), ...people.values()].filter((p) => p?.id && p.id !== 'me' && p.name).filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i)
      .map((p) => h('button', { type: 'button', class: 'cs-row', on: { click: () => { back.remove(); openThread(p.id); } } }, avatar(p.id), h('span', { class: 'cs-row-t' }, h('b', { text: p.name }), h('span', { class: 'cs-snip', text: `@${p.handle || ''}` })))));
    const back = h('div', { class: 'cs-sheet-back', on: { click: (e) => { if (e.target === back) back.remove(); } } },
      h('div', { class: 'cs-sheet', role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'cs-sheet-h' }, h('b', { tx: 'chirp.social.newMessage' }), ib('chirp.social.close', 'x', () => back.remove())), pickList));
    document.body.append(back);
  }

  const off = onLive(['chirp.dm', 'chirp.typing'], (type, d) => {
    if (type === 'chirp.typing') {
      if (d.where !== 'dm') return;
      if (d.typing ?? d.on) S.typing.add(d.characterId); else S.typing.delete(d.characterId);
      if (S.open === d.threadId) { const st = paneEl.querySelector('.cs-status'); if (st) st.textContent = (d.typing ?? d.on) ? t('chirp.social.typing') : t(`chirp.social.mood.${S.thread?.mood || 'calm'}`); }
      paintList();
      return;
    }
    if (type === 'chirp.dm.read') {
      if (S.open !== d.threadId || !S.thread) return;
      for (const m of S.thread.messages) if ((d.ids || []).includes(m.id)) { m.readAt = d.readAt; addMessage(m); }
      return;
    }
    if (d.message && S.open === d.threadId) {
      addMessage(d.message);
      if (d.message.from !== 'me') cmd('chirp.dm.open', { id: d.threadId }).catch(() => {});
    } else if (d.blocked && S.open === d.threadId) openThread(d.threadId);
    refreshList();
  });

  loadPeople().then(refreshList).then(() => { if (o.open) openThread(o.open); else paintThread(); });
  return () => { off(); focus.thread = null; };
}
