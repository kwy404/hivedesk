// Chirp love life: the relationship graph (couples, exes, crushes, friends and rivals), the status of everyone,
// the user's own relationships, and the Adult mode card. Updates live as the world moves.
import { h, clear, icon } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, onLive, people, loadPeople, nameOf, avatar, oops } from './common.js';
import { renderAdultCard } from './adult.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; };
const TOGETHER = ['dating', 'official', 'engaged', 'married'];

/** Positions on a circle, the user in the middle. */
export function layout(nodes, size = 520) {
  const c = size / 2;
  const others = nodes.filter((n) => n.id !== 'me');
  const r = size * 0.4;
  const pos = { me: { x: c, y: c } };
  others.forEach((n, i) => { const a = (i / Math.max(1, others.length)) * Math.PI * 2 - Math.PI / 2; pos[n.id] = { x: Math.round(c + r * Math.cos(a)), y: Math.round(c + r * Math.sin(a)) }; });
  return pos;
}

/** @param {HTMLElement} host @returns {() => void} */
export function renderLove(host) {
  host.classList.add('cs-root', 'cs-love');
  const graphBox = h('div', { class: 'cs-graph' });
  const side = h('div', { class: 'cs-love-side' });
  clear(host).append(h('div', { class: 'cs-love-grid' }, h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('people'), h('b', { tx: 'chirp.social.graph' })), graphBox, legend()), side));
  let timer = null;

  function legend() {
    return h('div', { class: 'cs-legend' }, ...['together', 'crush', 'ex', 'friends', 'rivals'].map((k) => h('span', { class: `lg-${k}` }, h('i'), h('span', { tx: `chirp.social.edge.${k}` }))));
  }
  const edgeClass = (k) => (TOGETHER.includes(k) ? 'together' : k === 'flirting' || k === 'crush' ? 'crush' : ['broken_up', 'divorced'].includes(k) ? 'ex' : k);

  async function paint() {
    const g = await cmd('chirp.love.graph', {}).catch((err) => { oops(err); return null; });
    if (!g) return;
    for (const n of g.nodes) if (n.id !== 'me' && !people.has(n.id)) people.set(n.id, n);
    clear(graphBox);
    const size = 520;
    const pos = layout(g.nodes, size);
    const root = svg('svg', { viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': t('chirp.social.graph') });
    for (const e of g.edges) {
      const a = pos[e.a], b = pos[e.b];
      if (!a || !b) continue;
      const line = svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `ed ed-${edgeClass(e.kind)}` });
      const title = svg('title');
      title.textContent = `${nameOf(e.a)} / ${nameOf(e.b)}: ${t(`chirp.social.state.${e.kind}`)}`;
      line.append(title);
      root.append(line);
    }
    for (const n of g.nodes) {
      const p = pos[n.id];
      const grp = svg('g', { class: `nd ${n.id === 'me' ? 'nd-me' : ''}`, transform: `translate(${p.x} ${p.y})` });
      grp.append(svg('circle', { r: n.id === 'me' ? 16 : 12 }));
      const label = svg('text', { y: n.id === 'me' ? 30 : 26, 'text-anchor': 'middle' });
      label.textContent = n.id === 'me' ? t('chirp.social.you') : String(n.name || n.id).split(' ')[0];
      grp.append(label);
      root.append(grp);
    }
    graphBox.append(root);

    clear(side);
    const mine = g.edges.filter((e) => (e.a === 'me' || e.b === 'me') && !['friends', 'rivals'].includes(e.kind));
    side.append(h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('star'), h('b', { tx: 'chirp.social.myLove' })),
      mine.length ? h('div', { class: 'cs-couples' }, ...mine.map((e) => { const other = e.a === 'me' ? e.b : e.a; return h('div', { class: 'cs-couple' }, avatar(other, 28), h('span', { text: nameOf(other) }), h('span', { class: 'cs-chip', tx: `chirp.social.state.${e.kind}` })); }))
        : h('p', { class: 'cs-sub', tx: 'chirp.social.noLove' })));
    const couples = g.edges.filter((e) => e.a !== 'me' && e.b !== 'me' && (TOGETHER.includes(e.kind) || ['broken_up', 'divorced', 'flirting'].includes(e.kind)));
    side.append(h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('people'), h('b', { tx: 'chirp.social.couples' })),
      couples.length ? h('div', { class: 'cs-couples' }, ...couples.map((e) => h('div', { class: 'cs-couple' }, avatar(e.a, 24), avatar(e.b, 24), h('span', { text: `${nameOf(e.a)} / ${nameOf(e.b)}` }), h('span', { class: 'cs-chip', tx: `chirp.social.state.${e.kind}` }))))
        : h('p', { class: 'cs-sub', tx: 'chirp.social.noCouples' })));
    renderAdultCard(side);
  }

  const off = onLive(['chirp.event', 'chirp.affection'], (type, d) => {
    if (type === 'chirp.event' && !String(d.kind || '').startsWith('love') && d.kind !== 'wedding') return;
    clearTimeout(timer);
    timer = setTimeout(paint, 1500);
  });
  loadPeople().then(paint);
  return () => { off(); clearTimeout(timer); };
}
