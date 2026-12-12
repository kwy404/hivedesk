// Prive in the Chirp window: discover creators (adult pages only while Adult mode is on), a creator page with
// subscribe, cancel, tip, pay per view posts and DMs, the promos characters post (with reportable spam bots),
// and the user's own page (open it, publish studio content, run promos with discount codes, see fans and
// earnings, block rude fans). Fictional F$ through the Favo bank.
import { h, icon, clear } from '../../js/dom.js';
import { t, fmtDate } from '../../js/i18n.js';
import { run, cmd, frame, load, pic, btn, empty, note, pill, sec, field, input, select, sheet, row, face, money, toast, onLive } from './kit.js';

const TABS = [{ id: 'discover', key: 'apps.prive.discover', icon: 'search' }, { id: 'subs', key: 'apps.prive.subs', icon: 'star' }, { id: 'promos', key: 'apps.prive.promos', icon: 'tag' }, { id: 'mine', key: 'apps.prive.mine', icon: 'user' }];

/** Mounts Prive. o.target opens a creator page (from a hivedesk://prive/<id> link). */
export function renderPrive(host, o = {}) {
  let st = null;
  const f = frame('prive', TABS, (id) => show(id));
  clear(host).append(f.el);
  const refresh = async () => { st = await cmd('prive.state', {}); f.setBalance(st.balance); return st; };

  async function show(tab, arg) {
    const b = f.body;
    if (tab === 'page') return load(b, () => pageView(arg), 4);
    if (tab === 'discover') return load(b, async () => { await refresh(); return discover(); }, 4);
    if (tab === 'subs') return load(b, async () => { await refresh(); return st.subs.length ? h('div', { class: 'ap-grid' }, st.subs.map(card)) : empty('apps.prive.noSubs'); });
    if (tab === 'promos') return load(b, async () => { await refresh(); return promos(); }, 5, 'row');
    if (tab === 'mine') return load(b, async () => { await refresh(); return mine(); });
    return null;
  }
  const card = (c) => h('button', { type: 'button', class: 'ap-card ap-creator', on: { click: () => show('page', c.id) } },
    pic(null, c.handle?.length || 3, { cls: 'ap-cover' }),
    h('span', { class: 'ap-creator-h' }, face(c, 40), h('span', { class: 'ap-row-main' }, h('b', { text: c.name }), h('span', { class: 'ap-muted', text: `@${c.handle}` }))),
    h('span', { class: 'ap-creator-f' }, pill(`apps.prive.niche.${c.niche}`, c.adult ? 'ap-pill-adult' : ''), h('span', { class: 'ap-price', text: t('apps.prive.perMonth', { price: money(c.price) }) })),
    c.subscribed ? pill('apps.prive.subscribed', 'ap-pill-on') : null);

  function discover() {
    const out = [];
    if (!st.adult) out.push(note('apps.prive.adultOff'));
    out.push(st.creators.length ? h('div', { class: 'ap-grid' }, st.creators.map(card)) : empty('apps.prive.none'));
    return out;
  }

  async function pageView(id) {
    const p = await cmd('prive.page', { id });
    const c = p.creator;
    const code = input('', { tp: 'apps.prive.code', max: 20 });
    const head = h('div', { class: 'ap-hero' }, face(c, 64), h('div', { class: 'ap-row-main' }, h('h2', { class: 'ap-h2', text: c.name }), h('span', { class: 'ap-muted', text: `@${c.handle}` }), c.bio ? h('p', { text: c.bio }) : null,
      h('div', { class: 'ap-chips' }, pill(`apps.prive.niche.${c.niche}`, c.adult ? 'ap-pill-adult' : ''), pill('apps.prive.subsN', '', { n: c.subs }), pill('apps.prive.postsN', '', { n: c.posts }), c.code ? pill('apps.prive.codeOn', 'ap-pill-on', { code: c.code.code, pct: c.code.pct }) : null)));
    const actions = h('div', { class: 'ap-actions' });
    if (c.blocked) actions.append(note('apps.prive.blockedYou'));
    else if (c.subscribed) actions.append(btn('apps.prive.tip', () => tipSheet(c), { ic: 'star' }), btn('apps.prive.cancel', async () => { if (await run('prive.cancel', { id: c.id })) show('page', c.id); }, { kind: 'danger' }), h('span', { class: 'ap-muted', tx: 'apps.prive.renews', txArgs: { date: fmtDate(p.creator.sub?.renewAt || Date.now(), { day: 'numeric', month: 'short' }) } }));
    else actions.append(field('apps.prive.code', code), btn('apps.prive.subscribe', async () => { const r = await run('prive.subscribe', { id: c.id, code: code.value.trim() }); if (r) { toast(t('apps.prive.subOk', { name: c.name })); show('page', c.id); } }, { kind: 'primary', args: { price: money(c.price) } }));
    const posts = h('div', { class: 'ap-grid ap-posts' }, p.posts.length ? p.posts.map((x) => postCard(x, c)) : empty('apps.prive.noPosts'));
    return [btn('apps.back', () => show(f.tab), { ic: 'chevronL' }), head, actions, sec('apps.prive.posts', posts), sec('apps.prive.dms', dmBox(c, p.dms)), p.fans?.length ? sec('apps.prive.topFans', ...p.fans.map((x) => row({ title: x.name, sub: `@${x.handle}`, value: money(x.spent) }))) : null];
  }
  function postCard(x, c) {
    const unlock = async () => { const r = await run('prive.unlock', { postId: x.id }); if (r) show('page', c.id); };
    return h('article', { class: 'ap-card ap-post' }, pic(x.imageId, x.seed, { locked: x.locked }),
      x.kind === 'video' ? h('span', { class: 'ap-badge' }, icon('play'), h('span', { tx: 'apps.prive.video' })) : null,
      h('p', { class: 'ap-post-c', text: x.caption || t('apps.prive.lockedCaption') }),
      h('div', { class: 'ap-post-f' }, x.ppv ? pill('apps.prive.ppv', 'ap-pill-on', { price: money(x.ppv) }) : null, h('span', { class: 'grow' }),
        x.locked && c.subscribed ? btn(x.ppv ? 'apps.prive.unlockFor' : 'apps.prive.unlock', unlock, { kind: 'primary', ic: 'lock', args: { price: money(x.ppv) } }) : null,
        !x.locked ? btn('apps.prive.like', async () => { await run('prive.like', { postId: x.id }); }, { ic: 'star' }) : null));
  }
  function dmBox(c, list) {
    const log = h('div', { class: 'ap-chat', 'aria-live': 'polite' }, list.length ? list.map((m) => h('div', { class: ['ap-msg', m.from === 'me' ? 'is-me' : ''] }, h('span', { text: m.text }))) : empty('apps.prive.noDms'));
    const box = input('', { tp: 'apps.prive.dmPh', max: 600 });
    const send = async () => { const text = box.value.trim(); if (!text) return; box.value = ''; log.append(h('div', { class: 'ap-msg is-me' }, h('span', { text })), h('div', { class: 'ap-msg ap-typing' }, h('span', { tx: 'apps.typing' }))); const r = await run('prive.dm', { id: c.id, text }); if (r?.blocked) toast(t('apps.prive.gotBlocked'), 'warn'); show('page', c.id); };
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    return h('div', {}, log, h('div', { class: 'ap-send' }, box, btn('apps.send', send, { kind: 'primary', ic: 'arrow' })));
  }
  function tipSheet(c) {
    sheet('apps.prive.tipTitle', (body, close) => {
      const amt = input('10', { type: 'number', min: 1 });
      body.append(field('apps.amount', amt), h('div', { class: 'ap-chips' }, [5, 10, 25, 50].map((n) => h('button', { type: 'button', class: 'ap-chip', text: money(n), on: { click: () => { amt.value = String(n); } } }))),
        btn('apps.prive.tip', async () => { if (await run('prive.tip', { id: c.id, amount: Number(amt.value) })) { close(); show('page', c.id); } }, { kind: 'primary' }));
    }, { name: c.name });
  }

  function promos() {
    const list = st.promos.map((p) => row({ lead: h('span', { class: 'ap-row-ic' }, icon(p.kind === 'story' ? 'film' : p.kind === 'code' ? 'tag' : 'link')), title: p.text, sub: t(`apps.prive.promo.${p.kind}`), on: () => show('page', p.creatorId) }));
    const bots = st.bots.map((b) => row({ lead: h('span', { class: 'ap-row-ic ap-warn' }, icon('approval')), title: b.text, sub: `@${b.handle}`, extra: btn('apps.prive.reportBot', async () => { if (await run('prive.report', { botId: b.id })) { toast(t('apps.prive.reported')); show('promos'); } }, { kind: 'danger' }) }));
    return [sec('apps.prive.promosTitle', ...(list.length ? list : [empty('apps.prive.noPromos')])), bots.length ? sec('apps.prive.bots', note('apps.prive.botsNote'), ...bots) : null];
  }

  function mine() {
    if (!st.me) {
      const niche = select(st.niches.map((n) => ({ value: n, key: `apps.prive.niche.${n}` })), 'art');
      const price = input('19.90', { type: 'number', min: 1 });
      const bio = input('', { tp: 'apps.prive.bioPh', max: 300 });
      return [sec('apps.prive.openTitle', note('apps.prive.openNote'), field('apps.prive.niche', niche), field('apps.prive.price', price), field('apps.prive.bio', bio),
        btn('apps.prive.open', async () => { if (await run('prive.become', { niche: niche.value, price: Number(price.value), bio: bio.value })) show('mine'); }, { kind: 'primary' }))];
    }
    const me = st.me;
    const cap = input('', { tp: 'apps.prive.capPh', max: 400 });
    const ppv = input('0', { type: 'number', min: 0 });
    const kind = select(['photo', 'video', 'text'].map((k) => ({ value: k, key: `apps.prive.kind.${k}` })), 'photo');
    const img = input('', { tp: 'apps.prive.imgPh', max: 120 });
    const pct = input('20', { type: 'number', min: 5 });
    return [
      h('div', { class: 'ap-stats' }, stat('apps.prive.earnings', money(me.earnings)), stat('apps.prive.subsL', String(me.subs)), stat('apps.prive.priceL', money(me.price)), stat('apps.prive.fee', `${Math.round(st.fee * 100)}%`)),
      sec('apps.prive.publish', note('apps.prive.studioNote'), field('apps.prive.caption', cap), field('apps.prive.kind', kind), field('apps.prive.ppvL', ppv), field('apps.prive.imageId', img),
        btn('apps.prive.post', async () => { if (await run('prive.publish', { caption: cap.value, ppv: Number(ppv.value), kind: kind.value, imageId: img.value.trim() || null })) { toast(t('apps.prive.posted')); show('mine'); } }, { kind: 'primary', ic: 'upload' })),
      sec('apps.prive.promote', h('div', { class: 'ap-actions' },
        ...['bio', 'teaser', 'story'].map((k) => btn(`apps.prive.promo.${k}`, async () => { if (await run('prive.promo', { kind: k })) toast(t('apps.prive.promoted')); })),
        field('apps.prive.pct', pct), btn('apps.prive.promo.code', async () => { if (await run('prive.promo', { kind: 'code', pct: Number(pct.value) })) { toast(t('apps.prive.promoted')); show('mine'); } }, { kind: 'primary' })),
      me.code ? note('apps.prive.codeOn', { code: me.code.code, pct: me.code.pct }) : null),
      sec('apps.prive.fans', ...(me.fans.length ? me.fans.map((x) => row({ title: x.name, sub: `@${x.handle}`, value: money(x.spent), extra: btn('apps.prive.block', async () => { if (await run('prive.block', { fanId: x.id })) show('mine'); }, { kind: 'danger' }) })) : [empty('apps.prive.noFans')])),
      sec('apps.prive.myPosts', h('div', { class: 'ap-grid ap-posts' }, me.posts.length ? me.posts.map((x) => h('article', { class: 'ap-card ap-post' }, pic(x.imageId, x.seed), h('p', { class: 'ap-post-c', text: x.caption }), h('div', { class: 'ap-post-f' }, x.ppv ? pill('apps.prive.ppv', 'ap-pill-on', { price: money(x.ppv) }) : null, pill('apps.prive.sales', '', { n: x.sales })))) : empty('apps.prive.noPosts')))
    ];
  }
  const stat = (key, value) => h('div', { class: 'ap-stat' }, h('span', { class: 'ap-stat-l', tx: key }), h('b', { class: 'ap-stat-v', text: value }));

  const off = onLive((type) => { if (type === 'apps.prive' && !f.el.isConnected) off(); });
  if (o.target) show('page', o.target); else show('discover');
  return { dispose: () => { off(); f.el.remove(); }, open: (id) => show('page', id) };
}
