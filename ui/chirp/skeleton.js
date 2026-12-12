// Loading placeholders of the Chirp world: neutral blocks shaped like the content that is coming (posts, a
// profile, chat rows, the bank home, a statement, the brokerage, the marketplace). They show at once and are
// replaced when the engine answers. The look is the shared .sk class of ui/css/polish.css (a soft pulse, still
// under prefers-reduced-motion).
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';

const sk = (...cls) => h('span', { class: ['sk', ...cls] });
const col = (...kids) => h('div', { class: 'sk-col' }, ...kids);
const row = (...kids) => h('div', { class: 'sk-row' }, ...kids);
const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const WIDTHS = ['sk-w90', 'sk-w70', 'sk-w50'];

const SHAPES = {
  /** Chirp posts: avatar, name line, two or three text lines, sometimes a picture. */
  feed: () => times(4, (i) => h('div', { class: 'sk-row sk-sep', style: { alignItems: 'flex-start' } }, sk('sk-circle'),
    col(sk('sk-line', 'sk-w30'), sk('sk-line', 'sk-w90'), sk('sk-line', WIDTHS[i % 3]), i === 1 ? sk('sk-media') : null))),
  /** A profile: big avatar and name, the bio, counters, then posts. */
  profile: () => [row(sk('sk-circle', 'sk-xl'), col(sk('sk-title'), sk('sk-line', 'sk-w30'))), sk('sk-line', 'sk-w90'), sk('sk-line', 'sk-w70'),
    row(sk('sk-line', 'sk-w30'), sk('sk-line', 'sk-w30')), ...SHAPES.feed().slice(0, 2)],
  /** Chat rows (DMs, groups): avatar, name and the last message. */
  rows: () => times(6, (i) => row(sk('sk-circle'), col(sk('sk-line', 'sk-w50'), sk('sk-line', WIDTHS[(i + 1) % 3])))),
  /** An open conversation: bubbles on both sides. */
  thread: () => times(5, (i) => h('div', { class: 'sk-row', style: { justifyContent: i % 2 ? 'flex-end' : 'flex-start' } }, sk('sk-card', i % 2 ? 'sk-w50' : 'sk-w70', 'sk-bubble'))),
  /** The bank home: balance, the card, quick actions, latest movements. */
  bank: () => [col(sk('sk-line', 'sk-w30'), sk('sk-num')), sk('sk-card'), row(...times(4, () => sk('sk-circle'))), ...SHAPES.statement().slice(0, 4)],
  /** A statement: one line per movement with icon, text and amount. */
  statement: () => times(8, (i) => row(sk('sk-circle', 'sk-s'), col(sk('sk-line', WIDTHS[i % 3]), sk('sk-line', 'sk-w30')), sk('sk-line', 'sk-amt'))),
  /** The brokerage: portfolio total, a chart, a list of assets. */
  broker: () => [col(sk('sk-line', 'sk-w30'), sk('sk-num')), sk('sk-card', 'sk-chart'), ...times(5, () => row(sk('sk-circle', 'sk-s'), col(sk('sk-line', 'sk-w50')), sk('sk-line', 'sk-amt')))],
  /** The marketplace: a grid of listing cards (photo, title, price). */
  market: () => [h('div', { class: 'sk-grid' }, times(6, () => col(sk('sk-media', 'sk-sq'), sk('sk-line', 'sk-w90'), sk('sk-line', 'sk-w30'))))],
  /** Anything else: a few lines. */
  list: () => times(5, (i) => sk('sk-line', WIDTHS[i % 3]))
};

/** The placeholder of a shape (feed, profile, rows, thread, bank, statement, broker, market, list). */
export function skeleton(shape = 'list') {
  const make = SHAPES[shape] || SHAPES.list;
  return h('div', { class: `sk-wrap sk-${shape}`, role: 'status', 'aria-busy': 'true', 'aria-label': t('ui.sk.loading'), dataset: { skeleton: shape } }, make());
}

/** Shows the placeholder in host until the promise settles, then removes it (the caller paints the content). */
export async function withSkeleton(host, shape, promise) {
  const el = skeleton(shape);
  host.append(el);
  try { return await promise; } finally { el.remove(); }
}
