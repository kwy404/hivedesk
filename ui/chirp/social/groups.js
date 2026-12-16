// Chirp group chats: family, work, friends, college, condo and fan groups with the characters, plus groups the
// user creates. Text with @mentions, replies, reactions, voice notes (characters speak with their own voice),
// photos and stickers, polls, events with RSVP, pins, renames, admins who add, remove and silence people, muted
// groups, unread badges, read receipts and "digitando...".
import { h, clear, icon } from '../../js/dom.js';
import { t, fmtDateTime } from '../../js/i18n.js';
import { skeleton } from '../skeleton.js';
import { focus, cmd, run, onLive, people, loadPeople, nameOf, handleOf, avatar, when, picture, voiceNote, audioOf, upload, pickPicture, recordVoice, sheet, btn, ib, oops } from './common.js';

export const REACTIONS = ['like', 'love', 'laugh', 'wow', 'sad', 'angry'];
const KIND_ICON = { family: 'people', work: 'office', friends: 'face', college: 'cap', condo: 'office', fans: 'star', custom: 'chat' };

/** @param {HTMLElement} host @returns {() => void} */
export function renderGroups(host) {
  host.classList.add('cs-root', 'cs-groups');
  const S = { list: null, open: null, g: null, replyTo: null, typing: new Map(), rec: null };
  const listEl = h('div', { class: 'cs-list', role: 'list' });
  const paneEl = h('div', { class: 'cs-pane' });
  const split = h('div', { class: 'cs-split' }, h('aside', { class: 'cs-side' },
    h('div', { class: 'cs-side-h' }, h('h3', { tx: 'chirp.social.groups' }), btn('chirp.social.newGroup', 'plus', () => newGroup())), listEl), paneEl);
  clear(host).append(split);
  listEl.append(skeleton('rows'));

  const groupName = (g) => (g.nameKey || (g.name === g.kind && g.kind !== 'custom') ? t(`chirp.social.gkind.${g.kind}`) : g.name);

  async function refreshList() {
    S.list = await cmd('chirp.group.list', {}).catch((err) => { oops(err); return null; });
    if (S.list && !S.list.groups.length) { await cmd('chirp.group.seed', {}).catch(() => null); S.list = await cmd('chirp.group.list', {}).catch(() => S.list); }
    paintList();
  }
  function paintList() {
    clear(listEl);
    for (const g of S.list?.groups || []) {
      const last = g.last;
      const typing = S.typing.get(g.id);
      const snip = typing?.size ? t('chirp.social.typingWho', { name: nameOf([...typing][0]) })
        : last ? (last.kind === 'system' ? t(`chirp.social.sys.${last.text}`, sysArgs(last)) : `${nameOf(last.from)}: ${last.kind === 'text' ? last.text : t(`chirp.social.kind.${last.kind}`)}`) : '';
      listEl.append(h('button', { type: 'button', role: 'listitem', class: ['cs-row', S.open === g.id && 'on', g.unread && !g.muted && 'unread', g.left && 'left'], on: { click: () => openGroup(g.id) } },
        h('span', { class: 'cs-ava cs-gava' }, icon(KIND_ICON[g.kind] || 'chat')),
        h('span', { class: 'cs-row-t' },
          h('span', { class: 'cs-row-top' }, h('b', { text: groupName(g) }), last ? h('span', { class: 'cs-time', text: when(last.at) }) : null),
          h('span', { class: 'cs-row-sub' }, typing?.size ? h('i', { text: snip }) : h('span', { class: 'cs-snip', text: snip }))),
        g.muted ? icon('volume', 'cs-muted') : null,
        g.unread ? h('span', { class: ['cs-badge', g.muted && 'quiet'], text: String(g.unread) }) : null));
    }
  }
  const sysArgs = (m) => ({ by: nameOf(m.data?.by), who: nameOf(m.data?.who), to: m.data?.to || '', minutes: m.data?.minutes || 0 });

  async function openGroup(id) {
    S.open = id;
    focus.group = id;
    split.dataset.open = '1';
    if (!S.g || S.g.id !== id) clear(paneEl).append(skeleton('thread'));
    S.g = await cmd('chirp.group.open', { id }).catch((err) => { oops(err); return null; });
    S.replyTo = null;
    paintGroup();
    refreshList();
  }

  const byId = (id) => S.g?.messages?.find((m) => m.id === id);
  function textWithMentions(text) {
    const out = [];
    const re = /@([a-z0-9_]{2,20})/gi;
    let last = 0; let m;
    while ((m = re.exec(text))) { out.push(text.slice(last, m.index), h('span', { class: 'cs-mention', text: m[0] })); last = m.index + m[0].length; }
    out.push(text.slice(last));
    return h('div', { class: 'cs-text' }, ...out);
  }

  function messageEl(m) {
    if (m.kind === 'system') return h('div', { class: 'cs-sys', dataset: { id: m.id }, text: t(`chirp.social.sys.${m.text}`, sysArgs(m)) });
    const mine = m.from === 'me';
    const parts = [];
    if (!mine) parts.push(h('span', { class: 'cs-author', text: nameOf(m.from) }, S.g.members.find((x) => x.id === m.from)?.role ? h('i', { class: 'cs-role', tx: `chirp.social.role.${S.g.members.find((x) => x.id === m.from).role}` }) : null));
    if (m.replyTo && byId(m.replyTo)) { const r = byId(m.replyTo); parts.push(h('div', { class: 'cs-quote' }, h('b', { text: nameOf(r.from) }), h('span', { text: r.text || t(`chirp.social.kind.${r.kind}`) }))); }
    if (m.kind === 'voice') parts.push(mine ? audioOf(m.media) : voiceNote(m.text, m.voice));
    else if (m.kind === 'photo' || m.kind === 'sticker') parts.push(picture(m.media, { cls: m.kind === 'sticker' ? 'cs-sticker' : '' }));
    if (m.kind === 'poll' && m.poll) {
      const total = m.poll.options.reduce((n, o) => n + o.votes.length, 0) || 1;
      parts.push(h('div', { class: 'cs-poll' }, h('b', { text: m.text }), ...m.poll.options.map((o, i) => h('button', { type: 'button', class: ['cs-opt', o.votes.includes('me') && 'on'], on: { click: () => act('chirp.group.vote', { messageId: m.id, option: i }) } },
        h('i', { style: { width: `${Math.round((o.votes.length / total) * 100)}%` } }), h('span', { text: o.text }), h('em', { text: String(o.votes.length) })))));
    } else if (m.kind === 'event' && m.event) {
      const counts = { yes: 0, maybe: 0, no: 0 };
      for (const v of Object.values(m.event.rsvp || {})) counts[v] = (counts[v] || 0) + 1;
      parts.push(h('div', { class: 'cs-event' }, icon('clock'), h('div', {}, h('b', { text: m.event.title }), h('div', { class: 'cs-sub', text: `${fmtDateTime(m.event.at)}${m.event.place ? ` · ${m.event.place}` : ''}` }),
        h('div', { class: 'cs-rsvp' }, ...['yes', 'maybe', 'no'].map((a) => h('button', { type: 'button', class: ['btn btn-xs btn-quiet', m.event.rsvp?.me === a && 'on'], on: { click: () => act('chirp.group.rsvp', { messageId: m.id, answer: a }) } }, h('span', { tx: `chirp.social.rsvp.${a}` }), ` ${counts[a] || 0}`))))));
    } else if (m.kind === 'text' || ((m.kind === 'photo' || m.kind === 'sticker') && m.text)) parts.push(textWithMentions(m.text));
    const reacts = Object.entries(m.reactions || {}).filter(([, l]) => l.length);
    const readers = Object.keys(m.readBy || {}).filter((x) => x !== 'me').length;
    return h('div', { class: ['cs-msg', mine && 'mine', (m.mentions || []).includes('me') && 'mentioned'], dataset: { id: m.id } },
      mine ? null : avatar(m.from, 28),
      h('div', { class: 'cs-bubble' }, ...parts,
        reacts.length ? h('div', { class: 'cs-reacts' }, ...reacts.map(([k, l]) => h('button', { type: 'button', class: ['cs-react', l.includes('me') && 'on'], on: { click: () => act('chirp.group.react', { messageId: m.id, reaction: k }) } }, h('span', { tx: `chirp.social.react.${k}` }), ` ${l.length}`))) : null,
        h('span', { class: 'cs-meta' }, when(m.at), mine ? h('span', { class: ['cs-tick', readers && 'read'], title: t('chirp.social.readBy', { n: readers }) }, icon('check')) : null)),
      h('div', { class: 'cs-acts' },
        ib('chirp.social.reply', 'undo', () => { S.replyTo = m.id; paintReply(); paneEl.querySelector('.cs-input')?.focus(); }),
        ib('chirp.social.reactTo', 'face', (e) => reactMenu(e.currentTarget, m)),
        ib('chirp.social.pin', 'star', () => act('chirp.group.pin', { messageId: m.id, on: !S.g.pinned.includes(m.id) })),
        m.kind === 'photo' ? ib('chirp.social.makeSticker', 'shape', async () => { if (await run('chirp.group.sticker', { media: m.media })) refreshList(); }) : null));
  }

  function reactMenu(anchor, m) {
    const menu = h('div', { class: 'cs-reactmenu', role: 'menu' }, ...REACTIONS.map((k) => h('button', { type: 'button', role: 'menuitem', tx: `chirp.social.react.${k}`, on: { click: () => { menu.remove(); act('chirp.group.react', { messageId: m.id, reaction: k }); } } })));
    anchor.closest('.cs-msg').append(menu);
    setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }), 0);
  }

  async function act(type, data) {
    const r = await run(type, { id: S.open, ...data });
    if (r && S.open) { S.g = await cmd('chirp.group.open', { id: S.open }).catch(() => S.g); paintGroup(); }
    return r;
  }

  function paintReply() {
    const bar = paneEl.querySelector('.cs-replybar');
    if (!bar) return;
    clear(bar);
    const r = S.replyTo && byId(S.replyTo);
    bar.hidden = !r;
    if (r) bar.append(h('span', { tx: 'chirp.social.replyingTo', txArgs: { name: nameOf(r.from) } }), h('span', { class: 'cs-snip', text: r.text || '' }), ib('chirp.social.close', 'x', () => { S.replyTo = null; paintReply(); }));
  }

  function paintGroup() {
    clear(paneEl);
    const g = S.g;
    if (!g) { paneEl.append(h('div', { class: 'cs-blank' }, icon('people'), h('p', { tx: 'chirp.social.pickGroup' }))); return; }
    const typing = S.typing.get(g.id);
    const head = h('div', { class: 'cs-head' },
      ib('chirp.social.back', 'chevronL', () => { split.dataset.open = ''; S.open = null; paintList(); }, { class: 'cs-ib cs-back' }),
      h('span', { class: 'cs-ava cs-gava' }, icon(KIND_ICON[g.kind] || 'chat')),
      h('div', { class: 'cs-head-t' }, h('b', { text: groupName(g) }), h('span', { class: 'cs-sub cs-status', text: typing?.size ? t('chirp.social.typingWho', { name: nameOf([...typing][0]) }) : t('chirp.social.members', { n: g.members.length }) })),
      ib('chirp.social.membersTitle', 'people', () => membersSheet()),
      ib(g.muted ? 'chirp.social.unmute' : 'chirp.social.mute', 'bell', () => act('chirp.group.mute', { on: !g.muted })),
      ib('chirp.social.rename', 'writer', () => renameSheet()),
      g.left ? null : ib('chirp.social.leave', 'power', async () => {
        const ok = await sheet(t('chirp.social.leave'), (body, done) => body.append(h('p', { tx: 'chirp.social.leaveAsk' }), h('div', { class: 'cs-sheet-f' }, btn('chirp.social.leave', 'power', () => done(true), 'btn btn-sm btn-bad'))));
        if (ok) act('chirp.group.leave', {});
      }));
    const pins = g.pinned.map(byId).filter(Boolean);
    const pinBar = pins.length ? h('div', { class: 'cs-pins' }, icon('star'), h('span', { class: 'cs-snip', text: `${nameOf(pins[0].from)}: ${pins[0].text || t(`chirp.social.kind.${pins[0].kind}`)}` })) : null;
    const msgs = h('div', { class: 'cs-msgs', role: 'log', 'aria-live': 'polite' }, ...(Array.isArray(g.messages) ? g.messages : []).map(messageEl));
    paneEl.append(head, pinBar, msgs);
    if (g.left) { paneEl.append(h('p', { class: 'cs-note', tx: 'chirp.social.youLeft' })); msgs.scrollTop = msgs.scrollHeight; return; }
    const meMuted = g.members.find((x) => x.id === 'me')?.muted;
    if (meMuted) { paneEl.append(h('p', { class: 'cs-note', tx: 'chirp.social.youSilenced' })); msgs.scrollTop = msgs.scrollHeight; return; }
    const input = h('textarea', { class: 'field-in cs-input', rows: 1, tp: 'chirp.social.writeGroup', ta: 'chirp.social.writeGroup' });
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      const m = await run('chirp.group.send', { id: g.id, text, replyTo: S.replyTo });
      S.replyTo = null; paintReply();
      if (m) addMessage(m);
      else if (!input.value) input.value = text;
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    const mic = ib('chirp.social.voiceNote', 'mic', async () => {
      try {
        if (!S.rec) { S.rec = await recordVoice(); mic.classList.add('rec'); return; }
        const file = await S.rec.stop(); S.rec = null; mic.classList.remove('rec');
        const media = await upload(file);
        const m = await run('chirp.group.send', { id: g.id, kind: 'voice', media });
        if (m) addMessage(m);
      } catch (err) { S.rec = null; mic.classList.remove('rec'); oops(err); }
    });
    const tools = h('div', { class: 'cs-tools' },
      ib('chirp.social.attachPhoto', 'image', async () => { const f = await pickPicture(); if (!f) return; try { const media = await upload(f); const m = await run('chirp.group.send', { id: g.id, kind: 'photo', media }); if (m) addMessage(m); } catch (err) { oops(err); } }),
      ib('chirp.social.sticker', 'shape', () => stickerSheet()),
      mic,
      ib('chirp.social.poll', 'chart', () => pollSheet()),
      ib('chirp.social.event', 'clock', () => eventSheet()),
      ib('chirp.social.mention', 'user', () => mentionSheet(input)));
    paneEl.append(h('div', { class: 'cs-replybar', hidden: true }), h('div', { class: 'cs-compose' }, tools, input, h('button', { type: 'button', class: 'btn btn-sm btn-primary cs-send', ta: 'chirp.social.send', on: { click: send } }, icon('arrow'))));
    paintReply();
    msgs.scrollTop = msgs.scrollHeight;
  }

  function addMessage(m) {
    if (!S.g) return;
    if (!Array.isArray(S.g.messages)) S.g.messages = [];
    const i = S.g.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) S.g.messages[i] = m; else S.g.messages.push(m);
    const el = paneEl.querySelector('.cs-msgs');
    if (!el) return;
    const old = el.querySelector(`[data-id="${CSS.escape(m.id)}"]`);
    if (old) old.replaceWith(messageEl(m)); else el.append(messageEl(m));
    el.scrollTop = el.scrollHeight;
  }

  async function newGroup() {
    await loadPeople();
    const v = await sheet(t('chirp.social.newGroup'), (body, done) => {
      const name = h('input', { class: 'field-in', tp: 'chirp.social.groupName', ta: 'chirp.social.groupName', maxLength: 60 });
      const boxes = [...people.values()].map((p) => h('label', { class: 'cs-check' }, h('input', { type: 'checkbox', value: p.id }), avatar(p.id, 24), h('span', { text: p.name })));
      body.append(name, h('p', { class: 'cs-sub', tx: 'chirp.social.addPeople' }), h('div', { class: 'cs-checks' }, ...boxes),
        h('div', { class: 'cs-sheet-f' }, btn('chirp.social.create', 'check', () => done({ name: name.value.trim(), members: boxes.map((b) => b.querySelector('input')).filter((x) => x.checked).map((x) => x.value) }), 'btn btn-sm btn-primary')));
    });
    if (!v?.name) return;
    const g = await run('chirp.group.create', v);
    if (g) { await refreshList(); openGroup(g.id); }
  }
  async function renameSheet() {
    const v = await sheet(t('chirp.social.rename'), (body, done) => {
      const name = h('input', { class: 'field-in', value: S.g.name, maxLength: 60, ta: 'chirp.social.groupName' });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(name.value.trim()); });
      body.append(name, h('div', { class: 'cs-sheet-f' }, btn('chirp.social.save', 'check', () => done(name.value.trim()), 'btn btn-sm btn-primary')));
    });
    if (v) act('chirp.group.rename', { name: v });
  }
  async function pollSheet() {
    const v = await sheet(t('chirp.social.poll'), (body, done) => {
      const q = h('input', { class: 'field-in', tp: 'chirp.social.pollQuestion', ta: 'chirp.social.pollQuestion', maxLength: 140 });
      const opts = [0, 1, 2, 3].map((i) => h('input', { class: 'field-in', tp: 'chirp.social.pollOption', txArgs: { n: i + 1 }, ta: 'chirp.social.pollOption', maxLength: 80 }));
      body.append(q, ...opts, h('div', { class: 'cs-sheet-f' }, btn('chirp.social.create', 'check', () => done({ text: q.value.trim(), options: opts.map((o) => o.value.trim()).filter(Boolean) }), 'btn btn-sm btn-primary')));
    });
    if (v?.text && v.options.length >= 2) { const m = await run('chirp.group.send', { id: S.open, kind: 'poll', text: v.text, poll: { options: v.options } }); if (m) addMessage(m); }
  }
  async function eventSheet() {
    const v = await sheet(t('chirp.social.event'), (body, done) => {
      const title = h('input', { class: 'field-in', tp: 'chirp.social.eventTitle', ta: 'chirp.social.eventTitle', maxLength: 80 });
      const at = h('input', { class: 'field-in', type: 'datetime-local', ta: 'chirp.social.eventWhen' });
      const place = h('input', { class: 'field-in', tp: 'chirp.social.eventPlace', ta: 'chirp.social.eventPlace', maxLength: 120 });
      body.append(title, at, place, h('div', { class: 'cs-sheet-f' }, btn('chirp.social.create', 'check', () => done({ text: title.value.trim(), at: at.value ? new Date(at.value).getTime() : 0, place: place.value.trim() }), 'btn btn-sm btn-primary')));
    });
    if (v?.text) { const m = await run('chirp.group.send', { id: S.open, kind: 'event', text: v.text, event: { at: v.at || undefined, place: v.place } }); if (m) addMessage(m); }
  }
  async function stickerSheet() {
    const pack = S.list?.stickers || [];
    const v = await sheet(t('chirp.social.sticker'), (body, done) => {
      if (!pack.length) body.append(h('p', { class: 'cs-sub', tx: 'chirp.social.noStickers' }));
      body.append(h('div', { class: 'cs-stickers' }, ...pack.map((m) => h('button', { type: 'button', class: 'cs-stk', ta: 'chirp.social.sticker', on: { click: () => done(m) } }, picture(m)))));
    });
    if (v) { const m = await run('chirp.group.send', { id: S.open, kind: 'sticker', media: v }); if (m) addMessage(m); }
  }
  async function mentionSheet(input) {
    const v = await sheet(t('chirp.social.mention'), (body, done) => {
      body.append(...S.g.members.filter((x) => x.id !== 'me').map((m) => h('button', { type: 'button', class: 'cs-row', on: { click: () => done(m.id) } }, avatar(m.id, 24), h('span', { text: `${m.name} @${handleOf(m.id)}` }))));
    });
    if (v) { input.value = `${input.value}${input.value && !input.value.endsWith(' ') ? ' ' : ''}@${handleOf(v)} `; input.focus(); }
  }
  async function membersSheet() {
    await loadPeople();
    const g = S.g;
    const meAdmin = g.admins.includes('me');
    await sheet(t('chirp.social.membersTitle'), (body, done) => {
      for (const m of g.members) {
        body.append(h('div', { class: 'cs-member' }, avatar(m.id, 28), h('span', { class: 'cs-row-t' }, h('b', { text: m.id === 'me' ? t('chirp.social.you') : m.name }),
          h('span', { class: 'cs-sub' }, [m.admin && t('chirp.social.admin'), m.role && t(`chirp.social.role.${m.role}`), m.muted && t('chirp.social.silenced')].filter(Boolean).join(' · '))),
        meAdmin && m.id !== 'me' ? h('span', { class: 'cs-member-acts' },
          ib(m.admin ? 'chirp.social.unadmin' : 'chirp.social.makeAdmin', 'key', () => { done(null); act('chirp.group.admin', { memberId: m.id, on: !m.admin }); }),
          ib(m.muted ? 'chirp.social.unsilence' : 'chirp.social.silence', 'volume', () => { done(null); act('chirp.group.silence', { memberId: m.id, minutes: m.muted ? 0 : 60 }); }),
          ib('chirp.social.remove', 'trash', () => { done(null); act('chirp.group.remove', { memberId: m.id }); })) : null));
      }
      if (meAdmin) {
        const outside = [...people.values()].filter((p) => !g.members.some((m) => m.id === p.id));
        if (outside.length) {
          const sel = h('select', { class: 'field-sel', ta: 'chirp.social.addPerson' }, ...outside.map((p) => h('option', { value: p.id, text: p.name })));
          body.append(h('div', { class: 'cs-sheet-f' }, sel, btn('chirp.social.addPerson', 'plus', () => { done(null); act('chirp.group.add', { memberId: sel.value }); }, 'btn btn-sm btn-primary')));
        }
      } else body.append(h('p', { class: 'cs-sub', tx: 'chirp.social.onlyAdmins' }));
    });
  }

  const off = onLive(['chirp.group', 'chirp.typing'], (type, d) => {
    if (type === 'chirp.typing') {
      if (d.where !== 'group') return;
      const set = S.typing.get(d.groupId) || new Set();
      if (d.typing) set.add(d.characterId); else set.delete(d.characterId);
      S.typing.set(d.groupId, set);
      if (S.open === d.groupId) { const st = paneEl.querySelector('.cs-head .cs-status'); if (st) st.textContent = set.size ? t('chirp.social.typingWho', { name: nameOf([...set][0]) }) : t('chirp.social.members', { n: S.g?.members.length || 0 }); }
      paintList();
      return;
    }
    if (type === 'chirp.group.read') {
      const m = S.open === d.groupId && byId(d.messageId);
      if (m) { for (const id of d.readBy || []) (m.readBy ||= {})[id] ||= Date.now(); addMessage(m); }
      return;
    }
    if (S.open === d.groupId && S.g) {
      if (d.group) Object.assign(S.g, { ...d.group, messages: S.g.messages, nameKey: S.g.nameKey && d.group.name === S.g.name });
      if (d.message) addMessage(d.message);
      if (d.group && (d.message?.kind === 'system' || !d.message)) paintGroup();
      if (d.message && d.message.from !== 'me') cmd('chirp.group.open', { id: d.groupId }).catch(() => {});
    }
    refreshList();
  });

  loadPeople().then(refreshList).then(() => paintGroup());
  return () => { off(); focus.group = null; };
}
