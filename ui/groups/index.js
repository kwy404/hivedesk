// Groups: chat with friends or a study group straight between your computers, with no server (src/groups/).
// A person makes a group and invites each friend with six words (or the link with them); the friend types or
// pastes them under "Join a group". Messages, pictures and files go to everyone in the group, end to end; each
// computer keeps the history and catches up when it comes back. Starting a message with "@hive" asks this
// computer's assistant, and its answer is shared with the group, labeled.
// Reached from the chat tools and Ctrl K in Chat mode, and as a window on the Dev desk.
import { h, clear, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtTime } from '../js/i18n.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { PipeOffer, PipeJoin } from '../lend/core/p2p-pipe.js';
import { readJoinInput, lendLink } from '../lend/core/link.js';
import { encodeQR, qrSvg } from '../lend/core/qr.js';

export const LINK_BASE = 'https://kwy404.github.io/hivedesk/';
const UPLOAD_BYTES = 10 * 1024 * 1024;

/** The engine socket as p2p-pipe.js expects it. */
const hive = {
  command: (type, data) => net.command(type, data),
  on: (ev, fn) => {
    const type = String(ev).replace(/^live:/, '');
    return net.on('live', (f) => { if (f.type === type) fn(f.data || {}); });
  }
};

// Data channels opened from this window live as long as the app, not the panel.
const links = new Set();
const keep = (x) => { links.add(x); x.on?.('closed', () => links.delete(x)); x.on?.('failed', () => links.delete(x)); return x; };

const listeners = new Set();
let liveOff = null;
function watchLive() {
  if (liveOff) return;
  liveOff = net.on('live', (f) => {
    if (!f || typeof f.type !== 'string' || !f.type.startsWith('groups.')) return;
    for (const fn of listeners) { try { fn(f.type, f.data || {}); } catch (err) { console.error(err); } }
  });
}

/** Reads a picked file as base64. */
function readBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error || new Error('read'));
    r.readAsDataURL(file);
  });
}

const fileUrl = (g, fileId) => net.withToken(`/api/groups/file?g=${encodeURIComponent(g)}&id=${encodeURIComponent(fileId)}`);
const sizeText = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function build(host, ctx) {
  host.classList.add('wp', 'wp-groups');
  watchLive();
  const S = { view: 'list', g: null, invite: null, join: null, timer: null };
  const body = h('div', { class: 'gr-body' });
  host.append(body);

  const refresh = () => {
    clearTimeout(S.timer);
    S.timer = setTimeout(() => { if (S.view === 'list') paintList(); else if (S.view === 'group') paintGroup({ keepScroll: true }); }, 80);
  };
  const onLive = (type, d) => {
    if (type === 'groups.join.update' && S.join && d.joinId === S.join.joinId) {
      if (d.phase === 'joined' && d.g) { S.join = null; openGroup(d.g); } else if (d.phase === 'failed') { S.join.failed = d.reason || 'failed'; paintJoin(); }
      return;
    }
    if (type === 'groups.ai.failed') notify({ title: t('groups.ai.failed'), tone: 'warn', timeout: 6000 });
    if (S.view === 'list' || (S.view === 'group' && (!d.g || d.g === S.g))) refresh();
  };
  listeners.add(onLive);

  /* ---------- the list ---------- */
  async function paintList() {
    S.view = 'list';
    ctx.setSub?.('');
    const r = await call('groups.list', {}, { quiet: true });
    const list = r?.groups || [];
    const items = list.map((g) => {
      const others = g.members.filter((m) => !m.me && !m.left);
      const on = others.filter((m) => m.online).length;
      const last = g.last ? `${g.last.name}: ${g.last.kind === 'file' ? t('groups.sentFile') : g.last.text}` : t('groups.noMessages');
      return h('button', { type: 'button', class: 'gr-item', on: { click: () => openGroup(g.id) } },
        h('span', { class: 'gr-ava', 'aria-hidden': 'true' }, icon('people')),
        h('span', { class: 'gr-item-t' },
          h('b', { text: g.name }),
          h('span', { class: 'wp-muted', text: g.left ? t('groups.youLeft') : t('groups.members', { n: others.length + 1, on }) }),
          h('span', { class: 'gr-last', text: last })));
    });
    clear(body).append(
      h('p', { class: 'wp-muted', tx: 'groups.intro' }),
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => paintNew() } }, icon('plus'), h('span', { tx: 'groups.new' })),
        h('button', { type: 'button', class: 'btn', on: { click: () => { S.join = null; paintJoin(); } } }, icon('link'), h('span', { tx: 'groups.join' }))),
      items.length ? h('div', { class: 'gr-list', role: 'list' }, ...items) : h('p', { class: 'wp-empty', tx: 'groups.empty' }),
      h('p', { class: 'wp-muted small', tx: 'groups.private' }));
  }

  /* ---------- a new group ---------- */
  function paintNew() {
    S.view = 'new';
    const name = h('input', { class: 'wp-in', id: 'gr-name', maxlength: 60, tp: 'groups.namePh' });
    const go = async () => {
      const r = await call('groups.create', { name: name.value.trim() || t('groups.defaultName') });
      if (r?.group) { await openGroup(r.group.id); makeInvite(); }
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    clear(body).append(back(),
      h('h3', { tx: 'groups.new' }),
      h('label', { for: 'gr-name', tx: 'groups.name' }), name,
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-primary', tx: 'groups.create', on: { click: go } })));
    name.focus();
  }

  /* ---------- joining ---------- */
  function paintJoin() {
    S.view = 'join';
    const box = h('textarea', { class: 'wp-area', id: 'gr-words', rows: 3, tp: 'groups.wordsPh' });
    const addr = h('input', { class: 'wp-in', id: 'gr-addr', maxlength: 80, tp: 'groups.addressPh' });
    const status = h('p', { class: 'wp-muted', role: 'status' });
    if (S.join?.failed) { status.className = 'wp-err'; status.textContent = t(S.join.failed === 'words' ? 'groups.joinWords' : 'groups.joinFailed'); }
    else if (S.join) status.textContent = t('groups.joining');
    const go = async () => {
      const read = readJoinInput(box.value);
      if (!read.ok) { status.className = 'wp-err'; status.textContent = t('groups.joinWords'); return; }
      status.className = 'wp-muted'; status.textContent = t('groups.joining');
      const r = await call('groups.join', { words: read.words.join(' '), ...(addr.value.trim() ? { address: addr.value.trim() } : {}) }, { timeout: 60000 });
      if (!r) { status.className = 'wp-err'; status.textContent = t('groups.joinFailed'); return; }
      S.join = { joinId: r.joinId };
      if (r.rendezvous) {
        // meet the inviter on the public relays; the engine runs the encrypted handshake through this channel
        const pj = keep(new PipeJoin({ hive, rendezvous: r.rendezvous, joinId: r.p2pJoinId }));
        pj.on('failed', () => { if (S.join?.joinId === r.joinId) { S.join.failed = 'failed'; if (S.view === 'join') paintJoin(); } });
        pj.on('timeout', () => { if (S.join?.joinId === r.joinId) { S.join.failed = 'timeout'; if (S.view === 'join') paintJoin(); } });
        pj.start().catch(() => {});
      }
      const s = await call('groups.join.status', { joinId: r.joinId }, { quiet: true });
      if (s?.phase === 'joined' && s.g) { S.join = null; openGroup(s.g); }
    };
    clear(body).append(back(),
      h('h3', { tx: 'groups.join' }),
      h('label', { for: 'gr-words', tx: 'groups.wordsLabel' }), box,
      h('details', { class: 'gr-adv' }, h('summary', { tx: 'groups.sameNetwork' }),
        h('label', { for: 'gr-addr', class: 'wp-muted', tx: 'groups.addressLabel' }), addr),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-primary', tx: 'groups.joinGo', on: { click: go } })),
      status,
      h('p', { class: 'wp-muted small', tx: 'groups.joinHint' }));
    box.focus();
  }

  /* ---------- inviting ---------- */
  async function makeInvite() {
    const r = await call('groups.invite', { g: S.g });
    if (!r) return;
    S.invite = r;
    const po = keep(new PipeOffer({ hive, rendezvous: r.rendezvous }));
    po.on('piped', () => notify({ title: t('groups.friendConnecting'), tone: 'info', timeout: 5000 }));
    po.on('expired', () => { if (S.invite === r) { S.invite = null; paintGroup({ keepScroll: true }); } });
    po.start().catch(() => {});
    r.offer = po;
    paintGroup({ keepScroll: true });
  }

  function inviteCard() {
    const r = S.invite;
    if (!r) return null;
    const words = r.words.join(' ');
    const link = lendLink(r.words, LINK_BASE);
    const message = t('groups.inviteText', { words, link });
    const copy = async (text) => { try { await navigator.clipboard.writeText(text); notify({ title: t('groups.copied'), tone: 'ok', timeout: 2500 }); } catch { /* the words are on screen */ } };
    let qr = null;
    try { qr = h('div', { class: 'gr-qr', html: qrSvg(encodeQR(link), { title: t('groups.qr') }) }); } catch { qr = null; }
    return h('div', { class: 'wp-card gr-invite', role: 'region', ta: 'groups.inviteTitle' },
      h('b', { tx: 'groups.inviteTitle' }),
      h('p', { class: 'wp-muted', tx: 'groups.inviteHow' }),
      h('p', { class: 'gr-words', text: words }),
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => copy(message) } }, icon('copy'), h('span', { tx: 'groups.copyInvite' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'groups.copyWords', on: { click: () => copy(words) } }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'groups.inviteDone', on: { click: () => { r.offer?.stop(); call('groups.invite.cancel', { inviteId: r.inviteId }, { quiet: true }); S.invite = null; paintGroup({ keepScroll: true }); } } })),
      qr ? h('details', { class: 'gr-adv' }, h('summary', { tx: 'groups.qr' }), qr) : null,
      h('p', { class: 'wp-muted small', text: t('groups.inviteKeep', { time: fmtTime(Date.parse(r.expiresAt)) }) + (r.lan ? ` ${t('groups.inviteLan', { address: r.lan })}` : '') }));
  }

  /* ---------- one group ---------- */
  async function openGroup(g) {
    S.g = g;
    if (S.invite && S.invite.g !== g) S.invite = null;
    await paintGroup();
  }

  function messageEl(g, m, byId) {
    if (m.kind === 'create' || m.kind === 'join' || m.kind === 'leave') {
      const key = m.kind === 'create' ? 'groups.created' : m.kind === 'join' ? 'groups.joined' : 'groups.left';
      return h('p', { class: 'gr-note', role: 'listitem', text: t(key, { name: m.kind === 'create' ? m.name : m.member?.name || m.name }) });
    }
    if (m.deleted) return h('p', { class: 'gr-note', role: 'listitem', text: t('groups.removed', { name: m.name }) });
    const who = m.kind === 'ai' ? t('groups.aiFrom', { name: m.mine ? t('groups.yourComputer') : m.name }) : m.mine ? t('groups.you') : m.name;
    const parts = [h('span', { class: 'gr-who' }, m.kind === 'ai' ? icon('sparkle') : null, h('span', { text: who }), h('span', { class: 'gr-time', text: fmtTime(m.ts) }))];
    if (m.kind === 'ai' && m.re && byId.get(m.re)) parts.push(h('span', { class: 'gr-re', text: t('groups.answering', { text: (byId.get(m.re).text || '').replace(/^\s*@hive\b[\s,:]*/i, '').slice(0, 80) }) }));
    if (m.text) parts.push(h('span', { class: 'gr-text', text: m.text }));
    if (m.file) {
      if (/^image\//.test(m.file.mime) && m.file.have) parts.push(h('a', { href: fileUrl(g, m.file.fileId), target: '_blank', rel: 'noopener', class: 'gr-pic' }, h('img', { src: fileUrl(g, m.file.fileId), alt: m.file.name, loading: 'lazy' })));
      else parts.push(h('span', { class: 'gr-file' }, icon('doc'),
        m.file.have ? h('a', { href: fileUrl(g, m.file.fileId), download: m.file.name, text: m.file.name }) : h('span', { text: `${m.file.name} · ${t('groups.fileComing')}` }),
        h('span', { class: 'wp-muted', text: sizeText(m.file.size) })));
    }
    if (m.asking) parts.push(h('span', { class: 'wp-muted', role: 'status', tx: 'groups.asking' }));
    const row = h('div', { class: `gr-msg${m.mine ? ' gr-mine' : ''}${m.kind === 'ai' ? ' gr-ai' : ''}`, role: 'listitem' }, h('div', { class: 'gr-bubble' }, ...parts));
    if (m.mine && (m.kind === 'text' || m.kind === 'file' || m.kind === 'ai')) {
      row.append(h('button', { type: 'button', class: 'gr-x', ta: 'groups.remove', title: t('groups.remove'), on: { click: async () => { if (await ask({ title: t('groups.remove'), text: t('groups.removeQ'), yes: t('groups.remove') })) call('groups.remove', { g, id: m.id }); } } }, icon('trash')));
    }
    return row;
  }

  async function paintGroup({ keepScroll = false } = {}) {
    S.view = 'group';
    const g = S.g;
    const r = await call('groups.messages', { g }, { quiet: !keepScroll ? false : true });
    if (!r) { paintList(); return; }
    const grp = r.group;
    ctx.setSub?.(grp.name);
    const prevList = body.querySelector('.gr-msgs');
    const atEnd = !prevList || prevList.scrollTop + prevList.clientHeight >= prevList.scrollHeight - 40;
    const draft = body.querySelector('#gr-input')?.value || '';
    const others = grp.members.filter((m) => !m.me && !m.left);
    const on = others.filter((m) => m.online).length;
    const byId = new Map(r.messages.map((m) => [m.id, m]));
    const list = h('div', { class: 'gr-msgs', role: 'list', 'aria-live': 'polite' }, ...r.messages.map((m) => messageEl(g, m, byId)));
    const input = h('textarea', { class: 'wp-area gr-input', id: 'gr-input', rows: 2, tp: 'groups.writePh', ta: 'groups.write' });
    input.value = draft;
    const fileIn = h('input', { type: 'file', hidden: true, on: { change: async () => {
      const f = fileIn.files?.[0];
      fileIn.value = '';
      if (!f) return;
      if (f.size > UPLOAD_BYTES) { notify({ title: t('groups.tooBig', { mb: UPLOAD_BYTES / 1048576 }), tone: 'warn' }); return; }
      const data = await readBase64(f).catch(() => null);
      if (data) await call('groups.file', { g, name: f.name, mime: f.type || 'application/octet-stream', data }, { timeout: 120000 });
    } } });
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      const res = await call('groups.send', { g, text });
      if (!res) input.value = text;
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
    const composer = grp.left
      ? h('div', { class: 'wp-card' }, h('p', { tx: 'groups.leftNote' }), h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'groups.forget', on: { click: async () => { if (await ask({ title: t('groups.forget'), text: t('groups.forgetQ'), yes: t('groups.forget') })) { await call('groups.forget', { g }); paintList(); } } } })))
      : h('div', { class: 'gr-compose' },
        h('div', { class: 'gr-compose-row' },
          h('button', { type: 'button', class: 'btn btn-quiet gr-attach', ta: 'groups.attach', title: t('groups.attach'), on: { click: () => fileIn.click() } }, icon('upload')),
          input,
          h('button', { type: 'button', class: 'btn btn-primary', ta: 'groups.send', title: t('groups.send'), on: { click: send } }, h('span', { tx: 'groups.send' }))),
        h('p', { class: 'wp-muted small', tx: 'groups.hiveHint' }), fileIn);
    clear(body).append(...[
      h('div', { class: 'gr-head' },
        back(),
        h('div', { class: 'gr-head-t' }, h('b', { text: grp.name }),
          h('span', { class: 'wp-muted', title: grp.members.filter((m) => !m.left).map((m) => m.name).join(', '), text: grp.left ? t('groups.youLeft') : t('groups.members', { n: others.length + 1, on }) })),
        grp.left ? null : h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => makeInvite() } }, icon('plus'), h('span', { tx: 'groups.invite' })),
        grp.left ? null : h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'groups.leave', on: { click: async () => { if (await ask({ title: t('groups.leave'), text: t('groups.leaveQ'), yes: t('groups.leave') })) { S.invite?.offer?.stop(); S.invite = null; await call('groups.leave', { g }); paintGroup(); } } } })),
      S.invite?.g === g ? inviteCard() : null,
      !grp.left && !others.length ? h('p', { class: 'wp-muted', tx: 'groups.alone' }) : null,
      list,
      composer].filter(Boolean));
    if (!keepScroll || atEnd) list.scrollTop = list.scrollHeight;
    if (!keepScroll) input.focus?.();
  }

  function back() {
    return h('button', { type: 'button', class: 'btn btn-sm btn-quiet gr-back', ta: 'groups.back', title: t('groups.back'), on: { click: () => { S.g = null; paintList(); } } }, icon('arrow'), h('span', { tx: 'groups.all' }));
  }

  paintList();
  const offL = onLocale(() => refresh());
  ctx.onDispose?.(() => { listeners.delete(onLive); offL(); clearTimeout(S.timer); });
}

definePanel({ id: 'groups', titleKey: 'groups.title', icon: 'people', size: [560, 680], min: [320, 420], css: '/groups/groups.css', build });

/** Opens Groups. */
export const open = () => openPanel('groups');

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('groups.title'), label: t('groups.title'), icon: 'people', chat: true, run: open },
    { group: t('groups.title'), label: t('groups.join'), icon: 'link', chat: true, run: open }
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ groups: () => open() });
  globalThis.hivedeskGroups = { open, links };
}
