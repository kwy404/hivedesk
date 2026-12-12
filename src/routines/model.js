// The chat model turns plain words into a routine when the parser (src/routines/parse.js) is not sure. The
// model fills a small flat form (easy for small local models); toRoutine() maps it to the routine shape and
// cleanRoutine() checks it. On any failure the parser's draft (if any) is used.
import { cleanRoutine } from './schema.js';

export const FORM_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    when: { type: 'string', enum: ['daily', 'weekly', 'interval', 'once_in_minutes', 'cron', 'price_above', 'price_below', 'price_drop_pct', 'indicator_above', 'indicator_below', 'page_change', 'feed', 'file', 'pc_event', 'phone_event', 'sunrise', 'sunset', 'arrive', 'leave'] },
    time: { type: 'string' }, days: { type: 'array', items: { type: 'integer' } }, minutes: { type: 'number' }, cron: { type: 'string' },
    symbol: { type: 'string' }, indicator: { type: 'string' }, value: { type: 'number' }, url: { type: 'string' }, folder: { type: 'string' }, event: { type: 'string' }, place: { type: 'string' },
    onlyIfChanged: { type: 'boolean' },
    action: { type: 'string', enum: ['notify', 'quote', 'ask', 'report', 'speak', 'image', 'webhook', 'mission'] },
    message: { type: 'string' }, symbols: { type: 'array', items: { type: 'string' } }
  },
  required: ['name', 'when', 'action']
};

const SYSTEM = `You turn a request for something that should happen by itself (a routine) into a JSON form. Fields:
name: a short title in the user's language. when: one of daily, weekly, interval, once_in_minutes, cron, price_above, price_below, price_drop_pct, indicator_above, indicator_below, page_change, feed, file, pc_event, phone_event, sunrise, sunset, arrive, leave.
time: HH:MM (24 h) for daily and weekly. days: weekdays 0=Sunday..6=Saturday for weekly. minutes: for interval and once_in_minutes. cron: 5 fields when needed.
symbol: market symbol (BTC, ETH, USDBRL, EURBRL, PETR4, VALE3, AAPL, ^BVSP, SELIC, GOLD). indicator: rsi, sma20, ema50, macd. value: the number to compare (percent for price_drop_pct).
url: page or feed address. folder: for file (like ~/Downloads). event: for pc_event (login, idle, battery_low, usb, app_open, app_close, download_done) or phone_event (charging, wifi, notification). place: for arrive or leave.
onlyIfChanged: true when the user says only if it changed.
action: notify (a reminder or alert, message is the text), quote (send prices of symbols), ask (the assistant writes something each time, message is the request), report (a PDF), speak, image, webhook, mission.
Answer with the JSON only.`;

/**
 * @param {object} f the form
 * @param {{ now?: number, lang?: string, text?: string }} [o]
 */
export function toRoutine(f, o = {}) {
  if (!f || typeof f !== 'object') return null;
  const now = o.now ?? Date.now();
  const sym = f.symbol ? String(f.symbol).toUpperCase().replace(/^\$/, '') : '';
  const needs = [];
  let trigger;
  let conditions = null;
  const time = /^\d{1,2}:\d{2}$/.test(String(f.time || '')) ? f.time : '08:00';
  switch (f.when) {
    case 'daily': trigger = { type: 'time', at: time }; break;
    case 'weekly': trigger = { type: 'time', at: time, days: Array.isArray(f.days) && f.days.length ? f.days : [1] }; break;
    case 'interval': trigger = { type: 'interval', everyMs: Math.max(1, Number(f.minutes) || 60) * 60e3 }; break;
    case 'once_in_minutes': trigger = { type: 'once', at: now + Math.max(1, Number(f.minutes) || 10) * 60e3 }; break;
    case 'cron': trigger = { type: 'cron', expr: String(f.cron || '0 8 * * *') }; break;
    case 'price_above': case 'price_below':
      trigger = { type: 'value', source: { kind: 'quote', symbol: sym || 'BTC' }, everyMs: 5 * 60e3 };
      conditions = { kind: 'crosses', dir: f.when === 'price_above' ? 'above' : 'below', value: Number(f.value) || 0 };
      break;
    case 'price_drop_pct':
      trigger = { type: 'value', source: { kind: 'quote', symbol: sym || 'BTC' }, everyMs: 10 * 60e3 };
      conditions = { kind: 'movedPct', pct: Math.abs(Number(f.value) || 5), dir: 'down', since: 'notified' };
      break;
    case 'indicator_above': case 'indicator_below':
      trigger = { type: 'value', source: { kind: 'indicator', symbol: sym || 'BTC', name: String(f.indicator || 'rsi').toLowerCase(), range: '6m' }, everyMs: 30 * 60e3 };
      conditions = { kind: 'crosses', dir: f.when === 'indicator_above' ? 'above' : 'below', value: Number(f.value) || 70 };
      break;
    case 'page_change': trigger = { type: 'page', url: String(f.url || ''), everyMs: Math.max(5, Number(f.minutes) || 60) * 60e3, mode: 'change' }; conditions = { kind: 'changed' }; if (!f.url) needs.push('url'); break;
    case 'feed': trigger = { type: 'feed', url: String(f.url || ''), everyMs: Math.max(5, Number(f.minutes) || 60) * 60e3 }; if (!f.url) needs.push('url'); break;
    case 'file': trigger = { type: 'file', path: String(f.folder || '~/Downloads'), on: 'add' }; break;
    case 'pc_event': trigger = { type: 'pc', event: String(f.event || 'login') }; break;
    case 'phone_event': trigger = { type: 'phone', event: String(f.event || 'charging') }; break;
    case 'sunrise': case 'sunset': trigger = { type: 'sun', event: f.when }; break;
    case 'arrive': case 'leave': trigger = { type: 'location', on: f.when === 'leave' ? 'leave' : 'enter', place: { name: String(f.place || ''), lat: null, lon: null, radiusM: 300 } }; needs.push('place'); break;
    default: return null;
  }
  if (sym && (trigger.type === 'time' || trigger.type === 'cron') && f.action === 'quote') trigger.source = { kind: 'quote', symbol: sym };
  if (f.onlyIfChanged && conditions?.kind !== 'changed') conditions = conditions ? { op: 'and', items: [conditions, { kind: 'changed' }] } : { kind: 'changed' };
  const msg = String(f.message || f.name || '').slice(0, 1000);
  const action = {
    notify: { type: 'notify', title: f.name, text: trigger.type === 'value' ? `${msg ? `${msg}: ` : ''}{{label}} {{value}} ({{source}}, {{time}})` : msg },
    quote: { type: 'quote', symbols: (f.symbols?.length ? f.symbols : [sym || 'BTC']).slice(0, 6) },
    ask: { type: 'ask', prompt: msg, notify: true, web: true },
    report: { type: 'report', prompt: msg, format: 'pdf' },
    speak: { type: 'speak', text: msg },
    image: { type: 'image', prompt: msg },
    webhook: { type: 'webhook', url: String(f.url || '') },
    mission: { type: 'mission', goal: msg }
  }[f.action] || { type: 'notify', text: msg };
  return { routine: { name: String(f.name || o.text || 'Rotina').slice(0, 80), text: o.text || '', lang: o.lang || '', trigger, conditions, actions: [action] }, needs };
}

/**
 * Asks the model. turn: ({ messages, options }) -> { text, json }.
 * @returns {Promise<{ routine: object, needs: string[] } | null>}
 */
export async function modelRoutine(text, { turn, lang, now, signal } = {}) {
  if (typeof turn !== 'function') return null;
  const r = await turn({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `Language: ${lang || 'pt-BR'}. Today: ${new Date(now ?? Date.now()).toISOString().slice(0, 16)}.\nRequest: ${String(text).slice(0, 600)}` }], options: { schema: FORM_SCHEMA, maxTokens: 400, temperature: 0.1 }, signal });
  let form = r?.json;
  if (!form && r?.text) { try { form = JSON.parse(String(r.text).replace(/^[^{]*/, '').replace(/[^}]*$/, '')); } catch { form = null; } }
  const out = toRoutine(form, { now, lang, text });
  if (!out) return null;
  if (!out.needs.length) cleanRoutine(out.routine); // throws when the model made something invalid
  return out;
}
