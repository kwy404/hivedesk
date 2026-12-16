// Population of Chirp in the window: the People section (search across millions of procedural people, chirps,
// hashtags, photos, jobs, products, sites and groups with filters; any crowd member opens as a full profile with
// a Promote button), the Algoritmo section (why each For You post was recommended, the bubble map with
// percentages, reset, mute and boost topics, "see the world as"), and a profile extra with tribe, pay and family.
import { h, icon } from '../../js/dom.js';
import { t, fmtNumber, locale } from '../../js/i18n.js';
import { ensureCss } from '../../js/panel.js';
import { hexAvatar } from '../logo.js';
import { nav, run, num, rich, ago, avatar } from '../feed/kit.js';
import { card, remember } from '../feed/card.js';

const TYPES = ['all', 'people', 'chirps', 'tags', 'photos', 'jobs', 'products', 'sites', 'groups'];
const LENSES = ['gamer', 'investidor', 'gotico', 'atleta', 'artista'];
let tribesCache = null;

const money = (n) => `F$ ${fmtNumber(Math.round(n || 0))}`;
const crowdAv = (p, size = 'md') => {
  const el = h('span', { class: `chp-av chp-av-${size}` });
  el.innerHTML = hexAvatar(p.look?.seed ?? 1, p.name, {});
  return el;
};
const openPerson = (id) => nav.go('section:people', { person: id });

/** A crowd person as a row. */
function personRow(p) {
  const core = !String(p.id).startsWith('cr');
  return h('button', { type: 'button', class: 'ppl-row', on: { click: () => (core ? nav.go('profile', { id: p.id }) : openPerson(p.id)) } },
    core ? avatar(p.id, 'sm', { click: false }) : crowdAv(p, 'sm'),
    h('span', { class: 'ppl-row-b' },
      h('span', { class: 'ppl-row-n' }, h('b', { text: p.name }), h('span', { class: 'chp-handle', text: p.handle ? `@${p.handle}` : '' }), core ? h('span', { class: 'chp-chip', tx: `people.tier.${p.tier || 'core'}` }) : null),
      h('span', { class: 'chp-muted', text: [p.job, p.city, p.age ? t('people.age', { n: p.age }) : ''].filter(Boolean).join(' · ') }),
      h('span', { class: 'ppl-chips' }, (p.tribeNames || (p.tribes || []).map((x) => x.name || x)).slice(0, 3).map((x) => h('span', { class: 'chp-chip', text: x })))),
    p.followers != null ? h('span', { class: 'ppl-row-f' }, h('b', { text: num(p.followers) }), h('span', { class: 'chp-muted', tx: 'people.followers' })) : null);
}

/** The full profile of a crowd member, expanded from their seed. */
async function personView(host, id) {
  const r = await run('chirp.people.person', { id });
  if (!r) return;
  const p = r.person;
  const promoted = r.promotedId;
  const promote = h('button', { type: 'button', class: 'chp-btn chp-btn-q', on: { click: async () => {
    promote.disabled = true;
    const x = await run('chirp.people.promote', { id });
    if (x) nav.go('profile', { id: x.id }); else promote.disabled = false;
  } } }, icon('plus'), h('span', { tx: promoted ? 'people.openProfile' : 'people.promote' }));
  if (promoted) promote.onclick = (e) => { e.stopImmediatePropagation(); nav.go('profile', { id: promoted }); };
  const kv = (k, v) => (v ? h('div', { class: 'ppl-kv' }, h('span', { class: 'chp-muted', tx: k }), h('span', { text: String(v) })) : null);
  host.append(h('div', { class: 'ppl-prof' },
    h('div', { class: 'ppl-prof-h' }, crowdAv(p, 'lg'), h('div', {},
      h('h2', { class: 'ppl-name', text: p.name }), h('div', { class: 'chp-handle', text: p.handle ? `@${p.handle}` : '' }),
      h('div', { class: 'chp-row' }, h('span', { class: 'chp-ai', tx: 'chirp.ai' }), h('span', { class: 'chp-chip', tx: 'people.tier.crowd' }), h('span', { class: 'chp-muted', tx: 'people.seed', txArgs: { seed: p.seed } }))), promote),
    h('p', { class: 'ppl-bio', text: p.bio }),
    h('div', { class: 'ppl-stats' }, h('span', {}, h('b', { text: num(p.followers) }), ' ', h('span', { tx: 'people.followers' })), h('span', {}, h('b', { text: num(p.following) }), ' ', h('span', { tx: 'people.following' }))),
    h('div', { class: 'ppl-grid' },
      kv('people.k.age', t('people.age', { n: p.age })), kv('people.k.city', [p.city, p.country].filter(Boolean).join(', ')), kv('people.k.job', p.job),
      kv('people.k.pay', `${money(p.salary)} (${money(p.salaryRange.min)} → ${money(p.salaryRange.max)})`), kv('people.k.level', p.seniority), kv('people.k.schedule', t(`people.sched.${p.schedule}`)),
      kv('people.k.personality', p.personality.join(', ')), kv('people.k.interests', p.interests.map((x) => `#${x}`).join(' '))),
    p.complaints?.length ? h('div', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.workLife' }), h('ul', { class: 'ppl-list' }, p.complaints.map((x) => h('li', { text: x })))) : null,
    ...p.tribesFull.map((tr) => h('div', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', text: tr.name }),
      h('div', { class: 'ppl-chips' }, tr.slang.map((x) => h('span', { class: 'chp-chip', text: x }))),
      tr.groups.length ? h('div', { class: 'chp-muted', tx: 'people.groups', txArgs: { list: tr.groups.join(', ') } }) : null,
      tr.rivals.length ? h('div', { class: 'chp-muted', tx: 'people.rivals', txArgs: { list: tr.rivals.join(', ') } }) : null,
      tr.jokes.length ? h('div', { class: 'chp-muted', tx: 'people.joke', txArgs: { text: tr.jokes[0] } }) : null)),
    h('div', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.looks' }), h('p', { class: 'chp-muted', text: p.lookPrompt })),
    h('div', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.recent' }),
      ...p.posts.map((x) => h('div', { class: 'ppl-post' }, rich(x.text), h('span', { class: 'chp-time', text: ago(x.at) }))))));
}

/** Search results by type. */
function results(list, r) {
  list.replaceChildren();
  const sec = (key, items, fn) => { if (items?.length) list.append(h('h3', { class: 'chp-h3', tx: key }), ...items.map(fn)); };
  sec('people.type.people', r.people, personRow);
  sec('people.type.chirps', r.chirps, (p) => { remember(p); return card(p); });
  sec('people.type.photos', r.photos, (p) => { remember(p); return card(p); });
  sec('people.type.tags', r.tags, (x) => h('button', { type: 'button', class: 'ppl-row', on: { click: () => nav.go('explore', { tag: x.tag }) } }, h('b', { text: `#${x.tag}` }), h('span', { class: 'chp-muted', tx: 'people.posts', txArgs: { n: x.count } })));
  if (r.jobs) {
    sec('people.type.jobs', r.jobs.posts, (p) => { remember(p); return card(p); });
    sec('people.occupations', r.jobs.occupations, (o) => h('div', { class: 'ppl-row' }, h('span', { class: 'ppl-row-b' }, h('b', { text: o.pt }), h('span', { class: 'chp-muted', text: o.sector })), h('span', { class: 'ppl-row-f', text: `${money(o.pay.min)} → ${money(o.pay.max)}` })));
  }
  sec('people.type.products', r.products, (x) => h('div', { class: 'ppl-row' }, h('b', { text: x.title || x.name || x.id }), h('span', { class: 'chp-muted', text: x.price != null ? money(x.price) : '' })));
  sec('people.type.sites', r.sites, (x) => h('div', { class: 'ppl-row' }, h('b', { text: x.name }), h('span', { class: 'chp-muted', text: x.site })));
  sec('people.type.groups', r.groups, (x) => h('div', { class: 'ppl-row' }, h('b', { text: x.name }), h('span', { class: 'chp-muted', text: x.members ? t('people.members', { n: x.members }) : '' })));
  if (!list.children.length) list.append(h('div', { class: 'chp-empty' }, h('p', { tx: 'people.none' })));
}

async function peopleView(host, args = {}) {
  ensureCss('/chirp/people/people.css');
  if (args.person) return personView(host, args.person);
  const stats = await run('chirp.people.stats', {}, { quiet: true });
  if (!tribesCache) tribesCache = (await run('chirp.people.tribes', {}, { quiet: true }))?.list || [];
  const q = h('input', { class: 'ppl-in', type: 'search', tp: 'people.searchHint', value: args.q || '' });
  const type = h('select', { class: 'ppl-sel', ta: 'people.type' }, TYPES.map((x) => h('option', { value: x, tx: `people.type.${x}` })));
  const tribeSel = h('select', { class: 'ppl-sel', ta: 'people.tribe' }, h('option', { value: '', tx: 'people.anyTribe' }), tribesCache.map((x) => h('option', { value: x.id, text: x.name })));
  const city = h('input', { class: 'ppl-in ppl-in-s', type: 'text', tp: 'people.city' });
  const list = h('div', { class: 'ppl-list-host' });
  const go = async () => {
    const r = await run('chirp.people.search', { q: q.value, type: type.value, tribe: tribeSel.value || undefined, city: city.value || undefined });
    if (r) results(list, r);
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  for (const el of [type, tribeSel]) el.addEventListener('change', go);
  host.append(h('div', { class: 'ppl' },
    stats ? h('p', { class: 'chp-muted ppl-pop', tx: 'people.population', txArgs: { n: fmtNumber(stats.people), occ: stats.occupations, tribes: stats.tribes, ext: stats.extended } }) : null,
    h('div', { class: 'ppl-bar' }, q, type, tribeSel, city, h('button', { type: 'button', class: 'chp-btn chp-btn-q', on: { click: go } }, icon('search'), h('span', { tx: 'people.search' }))),
    list));
  if (args.q) return go();
  const near = await run('chirp.people.sample', { n: 24 }, { quiet: true });
  list.append(h('h3', { class: 'chp-h3', tx: 'people.near' }), ...(near?.list || []).map(personRow));
}

/** One reason in plain words. */
const why = (w) => t(`people.why.${w.code}`, { id: w.code === 'lens' && !w.name ? t(`people.lens.${w.id}`) : w.name || w.id || '', pct: w.pct || 0, n: num(w.n || 0) });

/** The Algoritmo screen: why, bubble map, controls. */
async function algoView(host) {
  ensureCss('/chirp/people/people.css');
  const b = await run('chirp.people.bubble', {});
  if (!b) return;
  const bars = (items, kind) => h('div', { class: 'ppl-bars' }, items.length ? items.map((x) => h('div', { class: 'ppl-barrow' },
    h('span', { class: 'ppl-bar-l', text: kind === 'topic' ? `#${x.id}` : String(locale() || '').startsWith('pt') ? x.name : x.en || x.name }),
    h('span', { class: 'ppl-bar-t' }, h('span', { class: 'ppl-bar-f', style: { width: `${Math.max(2, x.pct)}%` } })),
    h('span', { class: 'ppl-bar-p', text: `${x.pct}%` }),
    h('button', { type: 'button', class: 'chp-chip chp-chip-btn', tx: 'people.mute', on: { click: async () => { await run('chirp.people.bubble.mute', { id: x.id }); rerender(); } } }),
    h('button', { type: 'button', class: 'chp-chip chp-chip-btn', tx: 'people.boost', on: { click: async () => { await run('chirp.people.bubble.boost', { id: x.id }); rerender(); } } }))) : h('p', { class: 'chp-muted', tx: 'people.algo.emptyMap' }));
  const rerender = () => { host.replaceChildren(); algoView(host); };
  const word = h('input', { class: 'ppl-in ppl-in-s', type: 'text', tp: 'people.algo.topicHint' });
  const lensRow = h('div', { class: 'ppl-chips' }, LENSES.map((id) => h('button', { type: 'button', class: `chp-chip chp-chip-btn ${b.lens?.id === id ? 'on' : ''}`, 'aria-pressed': String(b.lens?.id === id), tx: `people.lens.${id}`, on: { click: async () => { await run('chirp.people.bubble.lens', { id: b.lens?.id === id ? null : id, minutes: 30 }); rerender(); } } })));
  const chips = (arr, cmd) => h('div', { class: 'ppl-chips' }, arr.map((x) => h('button', { type: 'button', class: 'chp-chip chp-chip-btn', title: t('people.remove'), text: `${x} ×`, on: { click: async () => { await run(cmd, { id: x, on: false }); rerender(); } } })));
  host.append(h('div', { class: 'ppl' },
    h('p', { class: 'chp-muted', tx: 'people.algo.intro', txArgs: { n: b.events } }),
    h('section', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.algo.map' }), bars(b.tribes, 'tribe'), b.topics.length ? bars(b.topics, 'topic') : null),
    h('section', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.algo.lens' }), h('p', { class: 'chp-muted', tx: b.lens ? 'people.algo.lensOn' : 'people.algo.lensHint', txArgs: { name: !b.lens ? '' : b.lens.id.startsWith('char:') ? b.cast.find((c) => `char:${c.id}` === b.lens.id)?.name || '' : t(`people.lens.${b.lens.id}`) } }), lensRow),
    h('section', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.algo.controls' }),
      h('div', { class: 'ppl-bar' }, word,
        h('button', { type: 'button', class: 'chp-btn', tx: 'people.mute', on: { click: async () => { if (word.value.trim()) { await run('chirp.people.bubble.mute', { id: word.value.trim().replace(/^#/, '') }); rerender(); } } } }),
        h('button', { type: 'button', class: 'chp-btn', tx: 'people.boost', on: { click: async () => { if (word.value.trim()) { await run('chirp.people.bubble.boost', { id: word.value.trim().replace(/^#/, '') }); rerender(); } } } }),
        h('button', { type: 'button', class: 'chp-btn', tx: 'people.algo.reset', on: { click: async () => { if (confirm(t('people.algo.resetAsk'))) { await run('chirp.people.bubble.reset', {}); rerender(); } } } })),
      b.muted.length ? h('div', {}, h('span', { class: 'chp-muted', tx: 'people.algo.muted' }), chips(b.muted, 'chirp.people.bubble.mute')) : null,
      b.boosted.length ? h('div', {}, h('span', { class: 'chp-muted', tx: 'people.algo.boosted' }), chips(b.boosted, 'chirp.people.bubble.boost')) : null),
    h('section', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.algo.why' }),
      b.recent.length ? h('div', { class: 'ppl-why-list' }, b.recent.map((x) => h('button', { type: 'button', class: 'ppl-why', on: { click: () => nav.go('thread', { id: x.id }) } },
        h('span', { class: 'ppl-why-t', text: x.text }), h('ul', { class: 'ppl-list' }, x.why.map((w) => h('li', { text: why(w) })))))) : h('p', { class: 'chp-muted', tx: 'people.algo.noRecent' })),
    h('section', { class: 'ppl-sec' }, h('h3', { class: 'chp-h3', tx: 'people.algo.others' }),
      h('div', { class: 'ppl-why-list' }, b.cast.filter((c) => c.tribes.length).map((c) => h('div', { class: 'ppl-barrow' }, h('span', { class: 'ppl-bar-l', text: c.name }), h('span', { class: 'chp-muted', text: c.tribes.map((x) => `${x.name} ${x.pct}%`).join(', ') }),
        h('button', { type: 'button', class: `chp-chip chp-chip-btn ${b.lens?.id === `char:${c.id}` ? 'on' : ''}`, tx: 'people.algo.seeAs', on: { click: async () => { await run('chirp.people.bubble.lens', b.lens?.id === `char:${c.id}` ? { id: null } : { characterId: c.id, minutes: 30 }); rerender(); } } })))))));
}

/** On a character's profile: tier, tribes, pay and family (children only as family members, never accounts). */
async function profileExtra(id) {
  if (id === 'me') return null;
  const r = await run('chirp.people.character', { id }, { quiet: true });
  if (!r) return null;
  ensureCss('/chirp/people/people.css');
  const fam = r.family;
  return h('div', { class: 'ppl-extra' },
    h('div', { class: 'ppl-chips' }, h('span', { class: 'chp-chip', tx: `people.tier.${r.tier}` }), r.tribes.map((x) => h('span', { class: 'chp-chip', text: x.name }))),
    r.audience ? h('div', { class: 'chp-muted', tx: 'people.audience', txArgs: { n: num(r.audience) } }) : null,
    r.pay?.title ? h('div', { class: 'chp-muted', tx: 'people.payLine', txArgs: { job: r.pay.title, min: money(r.pay.min), max: money(r.pay.max) } }) : null,
    fam ? h('div', { class: 'chp-muted' },
      fam.partner ? h('div', { tx: 'people.partner', txArgs: { name: fam.partner.name } }) : null,
      fam.kids.length ? h('div', { tx: 'people.kids', txArgs: { list: fam.kids.map((k) => (k.grownId ? `${k.first} (${k.age})` : t('people.kid', { name: k.first, n: k.age }))).join(', '), cost: money(fam.monthlyCost) } }) : null) : null);
}

/** Under a feed card: the crowd's comments and why this post was recommended (opened on demand). */
export async function crowdBox(host, post) {
  ensureCss('/chirp/people/people.css');
  const r = await run('chirp.people.crowd', { postId: post.id }, { quiet: true });
  run('chirp.people.view', { postId: post.id }, { quiet: true });
  host.replaceChildren();
  if (!r) return;
  const reasons = r.why || post.why || [];
  if (reasons.length) host.append(h('div', { class: 'ppl-whybox' }, h('b', { tx: 'people.algo.whyThis' }), h('ul', { class: 'ppl-list' }, reasons.map((w) => h('li', { text: why(w) })))));
  host.append(h('div', { class: 'chp-muted', tx: 'people.crowdLine', txArgs: { views: num(r.stats?.views), likes: num(r.stats?.likes), reposts: num(r.stats?.reposts) } }));
  for (const c of r.comments || []) {
    // answering a crowd comment pulls that person out of the crowd: their comment becomes a real reply you can answer
    const answer = h('button', { type: 'button', class: 'chp-chip chp-chip-btn', tx: 'people.answer', on: { click: async (e) => {
      e.stopPropagation();
      answer.disabled = true;
      const x = await run('chirp.people.promote', { id: c.id, postId: post.id, text: c.text });
      if (x) nav.go('thread', { id: post.id, reply: true }); else answer.disabled = false;
    } } });
    host.append(h('div', { class: 'ppl-cm' }, h('button', { type: 'button', class: 'ppl-cm-n', text: `${c.name} @${c.handle}`, on: { click: (e) => { e.stopPropagation(); openPerson(c.id); } } }), h('span', { text: c.text }), c.likes ? h('span', { class: 'chp-muted', text: ` · ${num(c.likes)}` }) : null, answer));
  }
}

let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  ensureCss('/chirp/people/people.css');
  const g = (globalThis.hivedeskChirp ||= {});
  const people = { icon: 'people', labelKey: 'people.nav', render: (host, a) => peopleView(host, a || {}) };
  const algo = { icon: 'sparkle', labelKey: 'people.algo.nav', render: (host) => algoView(host) };
  if (g.registerSection) { g.registerSection('people', people); g.registerSection('algo', algo); g.addProfileExtra?.(profileExtra); }
  else {
    Object.assign((g.pendingSections ||= {}), { people, algo });
    globalThis.addEventListener?.('hivedesk-chirp-ready', () => g.addProfileExtra?.(profileExtra), { once: true });
  }
  // opening a chirp is a soft signal for the For You bubble
  g.people = { crowdBox, openPerson, viewed: (id) => { run('chirp.people.view', { postId: id }, { quiet: true }); } };
}
