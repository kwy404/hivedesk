// Two small views of a chat message: the brief the assistant made of a short or sloppy request (collapsed,
// the person can open it, change a field and get a new answer with it), and the cards of the live data it
// looked up (weather, exchange rates, crypto, the time in other cities, holidays, earthquakes, news, air).
// Shared by the desktop and the Android app; plain DOM, theme colors only (ui/chat/understand.css).
import { h } from '../js/dom.js';
import { t, locale } from '../js/i18n.js';
import { ic } from './icons.js';

let styled = false;
function ensureStyles() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  if (document.querySelector('link[data-und-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./understand.css', import.meta.url).href;
  link.dataset.undCss = '';
  document.head.append(link);
}

const FIELDS = ['goal', 'audience', 'format', 'length', 'style'];

/**
 * The brief, collapsed.
 * @param {{ request?: string, goal?: string, audience?: string, format?: string, length?: string, style?: string,
 *   constraints?: string[], assumptions?: string[], edited?: boolean }} brief
 * @param {{ fixes?: Array<[string, string]>, onApply?: (brief: object) => void }} [o]
 *   onApply: given, the brief has a Change button; the person's version goes back to the chat for a new answer
 */
export function briefView(brief, o = {}) {
  ensureStyles();
  if (!brief || typeof brief !== 'object') return null;
  const rows = h('dl', { class: 'und-dl' });
  const paint = () => {
    rows.replaceChildren();
    for (const k of FIELDS) if (brief[k]) rows.append(h('dt', { tx: `und.f.${k}` }), h('dd', { text: brief[k] }));
    if (brief.constraints?.length) rows.append(h('dt', { tx: 'und.f.constraints' }), h('dd', { text: brief.constraints.join('; ') }));
    if (brief.assumptions?.length) rows.append(h('dt', { tx: 'und.f.assumptions' }), h('dd', { text: brief.assumptions.join('; ') }));
  };
  paint();
  const fixes = (o.fixes || []).filter((f) => Array.isArray(f) && f[0] !== f[1]).slice(0, 8);
  const box = h('details', { class: 'und-brief' },
    h('summary', {}, ic('spark'), h('span', { class: 'und-k', tx: brief.edited ? 'und.title.edited' : 'und.title' }), h('span', { class: 'und-req', text: brief.request || brief.goal || '' })),
    rows,
    fixes.length ? h('p', { class: 'und-fix', text: `${t('und.fixed')} ${fixes.map(([a, b]) => `${a} \u2192 ${b}`).join(', ')}` }) : null);
  if (typeof o.onApply === 'function') {
    const edit = h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', on: { click: () => openEditor() } }, ic('edit'), h('span', { tx: 'und.change' }));
    const acts = h('div', { class: 'und-acts' }, edit);
    box.append(acts);
    const openEditor = () => {
      const inputs = {};
      const form = h('form', { class: 'und-form', on: { submit: (e) => { e.preventDefault(); apply(); } } });
      for (const k of ['request', ...FIELDS]) {
        const id = `und-${k}-${Math.random().toString(36).slice(2, 7)}`;
        inputs[k] = h(k === 'request' ? 'textarea' : 'input', { id, class: 'und-in', value: brief[k] || '', rows: k === 'request' ? 2 : undefined });
        if (k === 'request') inputs[k].value = brief.request || '';
        form.append(h('label', { for: id, tx: `und.f.${k}` }), inputs[k]);
      }
      const cid = `und-c-${Math.random().toString(36).slice(2, 7)}`;
      inputs.constraints = h('input', { id: cid, class: 'und-in', value: (brief.constraints || []).join('; ') });
      form.append(h('label', { for: cid, tx: 'und.f.constraints' }), inputs.constraints);
      const apply = () => {
        const next = { ...brief, edited: true };
        for (const k of ['request', ...FIELDS]) next[k] = inputs[k].value.trim();
        next.constraints = inputs.constraints.value.split(';').map((x) => x.trim()).filter(Boolean);
        form.remove();
        acts.hidden = false;
        o.onApply(next);
      };
      form.append(h('div', { class: 'und-acts' },
        h('button', { type: 'submit', class: 'cx-btn cx-btn-s' }, ic('retry'), h('span', { tx: 'und.apply' })),
        h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'und.cancel', on: { click: () => { form.remove(); acts.hidden = false; } } })));
      acts.hidden = true;
      box.append(form);
      box.open = true;
      inputs.request.focus();
    };
  }
  return box;
}

/* ---------------- live data cards ---------------- */

const lang = () => locale() || 'en';
const num = (v, d = 1) => (Number.isFinite(Number(v)) ? new Intl.NumberFormat(lang(), { maximumFractionDigits: d }).format(Number(v)) : '?');
const money = (v, cur) => { try { return new Intl.NumberFormat(lang(), { style: 'currency', currency: cur, maximumFractionDigits: Number(v) < 1 ? 6 : 2 }).format(Number(v)); } catch { return `${num(v, 4)} ${cur}`; } };
const day = (iso) => { try { return new Intl.DateTimeFormat(lang(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`)); } catch { return iso; } };
const when = (iso) => {
  if (!iso) return '';
  const d = /^\d{4}-\d\d-\d\d$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) || !/T/.test(iso) ? iso : `${iso}`);
  if (Number.isNaN(d.getTime())) return iso;
  try { return new Intl.DateTimeFormat(lang(), /^\d{4}-\d\d-\d\d$/.test(iso) ? { dateStyle: 'medium' } : { dateStyle: 'short', timeStyle: 'short' }).format(d); } catch { return iso; }
};

function foot(c) {
  if (!c.source?.name) return null;
  const src = c.source.url ? h('a', { href: c.source.url, target: '_blank', rel: 'noopener', text: c.source.name }) : h('span', { text: c.source.name });
  return h('p', { class: 'und-src' }, h('span', { tx: 'world.source' }), ' ', src, c.at ? h('span', { text: ` \u00b7 ${when(c.at)}` }) : null, c.cached ? h('span', { text: ` \u00b7 ${t('world.cached')}` }) : null);
}

const card = (kind, title, ...kids) => h('section', { class: `und-card und-${kind}`, dataset: { kind } }, h('h4', { class: 'und-ct' }, title), ...kids);

const VIEWS = {
  weather(c) {
    const n = c.now || {};
    const days = (c.days || []).slice(0, c.focus === 'now' ? 3 : 7);
    return card('weather', h('span', { text: c.place || t('world.here') }),
      h('div', { class: 'und-big' }, h('strong', { text: `${num(n.temp, 0)}\u00b0` }), h('span', { tx: `world.wx.${n.group || 'cloudy'}` })),
      h('p', { class: 'und-line', text: t('world.feels', { t: num(n.feels, 0), h: num(n.humidity, 0), w: num(n.wind, 0) }) }),
      days.length ? h('div', { class: 'und-days' }, days.map((d) => h('div', { class: 'und-day' },
        h('span', { class: 'und-dn', text: day(d.date) }), h('span', { tx: `world.wx.${d.group || 'cloudy'}` }),
        h('span', { class: 'und-mm', text: `${num(d.min, 0)}\u00b0 / ${num(d.max, 0)}\u00b0` }),
        d.rainChance != null ? h('span', { class: 'und-rain', text: t('world.rain', { p: num(d.rainChance, 0) }) }) : null))) : null,
      days[0]?.sunrise ? h('p', { class: 'und-line', text: t('world.sun', { up: days[0].sunrise, down: days[0].sunset }) }) : null,
      foot(c));
  },
  currency(c) {
    return card('currency', h('span', { text: `${c.from} \u2192 ${c.to}` }),
      h('div', { class: 'und-big' }, h('strong', { text: money(c.value ?? c.rate, c.to) }), h('span', { text: c.amount && c.amount !== 1 ? money(c.amount, c.from) : `1 ${c.from}` })),
      h('p', { class: 'und-line', text: t('world.rate', { date: when(c.date) }) }), foot(c));
  },
  crypto(c) {
    return card('crypto', h('span', { tx: 'world.crypto' }),
      h('ul', { class: 'und-list' }, (c.list || []).map((x) => h('li', {}, h('b', { text: x.label || x.coin }), h('span', { text: ` ${money(x.price, x.vs)}` }),
        x.change24h != null ? h('span', { class: x.change24h < 0 ? 'und-down' : 'und-up', text: ` ${x.change24h > 0 ? '+' : ''}${num(x.change24h, 2)}% 24h` }) : null))), foot(c));
  },
  time(c) {
    return card('time', h('span', { tx: 'world.time' }),
      h('ul', { class: 'und-list' }, (c.places || []).map((p) => h('li', {}, h('b', { text: String(p.name || p.tz).replace(/\b\p{L}/gu, (x) => x.toUpperCase()) }),
        h('span', { class: 'und-t', text: ` ${p.time}` }), h('span', { class: 'und-m', text: ` ${day(p.date)} \u00b7 ${p.offset}` })))), foot(c));
  },
  holidays(c) {
    return card('holidays', h('span', { text: t('world.holidays', { country: c.country }) }),
      h('ul', { class: 'und-list' }, (c.list || []).slice(0, 6).map((x) => h('li', {}, h('b', { text: when(x.date) }), h('span', { text: ` ${x.name}` })))), foot(c));
  },
  quakes(c) {
    return card('quakes', h('span', { text: t('world.quakes', { n: c.count ?? 0 }) }),
      h('ul', { class: 'und-list' }, (c.list || []).slice(0, 5).map((x) => h('li', {}, h('b', { text: `M${num(x.mag, 1)}` }), h('span', { text: ` ${x.place}` }),
        h('span', { class: 'und-m', text: ` \u00b7 ${when(x.time)}${x.km != null ? ` \u00b7 ${num(x.km, 0)} km` : ''}` }), x.tsunami ? h('span', { class: 'und-down', tx: 'world.tsunami' }) : null))), foot(c));
  },
  news(c) {
    return card('news', h('span', { text: c.topic ? t('world.newsOn', { topic: c.topic }) : t('world.news') }),
      h('ul', { class: 'und-list und-news' }, (c.list || []).slice(0, 6).map((x) => h('li', {}, h('a', { href: x.url, target: '_blank', rel: 'noopener', text: x.title }),
        x.source ? h('span', { class: 'und-m', text: ` \u00b7 ${x.source}` }) : null))), foot(c));
  },
  air(c) {
    return card('air', h('span', { text: c.place || t('world.here') }),
      h('div', { class: 'und-big' }, h('strong', { text: `AQI ${num(c.aqi, 0)}` }), h('span', { tx: `world.air.${c.level}` })),
      h('p', { class: 'und-line', text: `PM2.5 ${num(c.pm25)} \u00b5g/m\u00b3 \u00b7 PM10 ${num(c.pm10)} \u00b5g/m\u00b3` }), foot(c));
  },
  location(c) {
    return card('location', h('span', { tx: 'world.location' }), h('p', { class: 'und-line', text: [c.name, c.country].filter(Boolean).join(', ') || '?' }),
      h('p', { class: 'und-m', tx: `world.via.${c.via || 'ip'}` }));
  }
};

/** Other parts add their own card kinds (ui/markets: market charts, ui/routines: routine cards). */
export function registerCardView(kind, fn) { if (kind && typeof fn === 'function') VIEWS[kind] = fn; }

/**
 * The cards of the live data of an answer.
 * @param {object[]} cards
 * @param {{ onSettings?: () => void }} [o] onSettings: a "Set my city" button under a card that needed a place
 */
export function worldView(cards, o = {}) {
  ensureStyles();
  const list = (Array.isArray(cards) ? cards : []).filter((c) => c && typeof c === 'object');
  if (!list.length) return null;
  const wrap = h('div', { class: 'und-cards', role: 'group', ta: 'world.cards' });
  for (const c of list) {
    if (c.failed) {
      const key = c.code === 'needs_place' ? 'world.needsPlace' : c.code === 'off' ? 'world.off' : c.code === 'offline' || c.code === 'stopped' ? 'world.offline' : 'world.failed';
      wrap.append(h('p', { class: 'und-fail', dataset: { kind: c.kind || '' } }, ic('warn'), h('span', { tx: key }),
        c.code === 'needs_place' && o.onSettings ? h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'world.setCity', on: { click: () => o.onSettings() } }) : null));
      continue;
    }
    const view = VIEWS[c.kind];
    if (!view) continue;
    try { wrap.append(view(c)); } catch { /* a card with odd data is left out, the answer still has the facts */ }
  }
  return wrap.childNodes.length ? wrap : null;
}
