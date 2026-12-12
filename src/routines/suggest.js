// Smart suggestions: when the person asks the same kind of thing twice (the BTC price, the weather, the news on
// a topic), the chat offers to send it by itself every day. Each kind is offered once; "Nao" is remembered.
// Pure apart from the small JSON file it keeps in <home>/routines/suggest.json.
import fs from 'node:fs';
import path from 'node:path';
import { detectWorld } from '../world/intent.js';
import { detectMarkets } from '../markets/intent.js';
import { fold } from '../markets/symbols.js';

const COIN_SYMBOL = { bitcoin: 'BTC', ethereum: 'ETH', solana: 'SOL', dogecoin: 'DOGE', cardano: 'ADA', ripple: 'XRP', litecoin: 'LTC' };

/** The repeatable thing a message asks for: { key, routine } or null. */
export function repeatable(text) {
  const w = detectWorld(text);
  const m = detectMarkets(text);
  const quote = m.find((x) => x.tool === 'quote' || x.tool === 'chart');
  if (quote) {
    const sym = quote.args.symbol;
    return { key: `quote:${sym}`, routine: { name: sym, trigger: { type: 'time', at: '10:00', source: { kind: 'quote', symbol: sym } }, actions: [{ type: 'quote', symbols: [sym] }], area: 'investor' } };
  }
  for (const it of w) {
    if (it.tool === 'crypto') {
      const coin = (it.args.coins || [it.args.coin])[0] || 'bitcoin';
      const sym = COIN_SYMBOL[coin] || 'BTC';
      return { key: `quote:${sym}`, routine: { name: sym, trigger: { type: 'time', at: '10:00', source: { kind: 'quote', symbol: sym } }, actions: [{ type: 'quote', symbols: [sym] }], area: 'investor' } };
    }
    if (it.tool === 'currency' && it.args.from) {
      const sym = `${it.args.from}${it.args.to || 'BRL'}`;
      return { key: `quote:${sym}`, routine: { name: sym, trigger: { type: 'time', at: '10:00', source: { kind: 'quote', symbol: sym } }, actions: [{ type: 'quote', symbols: [sym] }], area: 'investor' } };
    }
    if (it.tool === 'weather') return { key: 'weather', routine: { name: 'Tempo', trigger: { type: 'time', at: '07:00' }, actions: [{ type: 'ask', prompt: fold(text).slice(0, 200), notify: true, web: true }], area: 'home' } };
    if (it.tool === 'news') return { key: `news:${fold(it.args.topic || '')}`, routine: { name: 'Noticias', trigger: { type: 'time', at: '08:00' }, actions: [{ type: 'ask', prompt: `Resumo das noticias${it.args.topic ? ` sobre ${it.args.topic}` : ''} de hoje`, notify: true, web: true }], area: 'home' } };
  }
  return null;
}

export function createSuggester({ home = null, now = Date.now, min = 2 } = {}) {
  const file = home ? path.join(home, 'routines', 'suggest.json') : null;
  let st = { counts: {}, offered: {}, dismissed: {} };
  if (file) { try { st = { ...st, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* new */ } }
  const save = () => { if (!file) return; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(st)); } catch { /* best effort */ } };
  return {
    /** Records a chat message; returns a suggestion card { kind: 'routine-suggest', key, routine } the second time. */
    seen(text, { enabled = true, hasRoutine = () => false } = {}) {
      const r = repeatable(text);
      if (!r) return null;
      const c = (st.counts[r.key] ||= { n: 0, last: 0 });
      c.n += 1;
      c.last = now();
      let out = null;
      if (enabled && c.n >= min && !st.offered[r.key] && !st.dismissed[r.key] && !hasRoutine(r)) {
        st.offered[r.key] = now();
        out = { kind: 'routine-suggest', key: r.key, routine: r.routine };
      }
      save();
      return out;
    },
    /** True the first time a key is offered (and never after a "Nao"). */
    once(key) { const k = String(key); if (st.offered[k] || st.dismissed[k]) return false; st.offered[k] = now(); save(); return true; },
    dismiss(key) { st.dismissed[String(key)] = now(); save(); return true; },
    reset() { st = { counts: {}, offered: {}, dismissed: {} }; save(); }
  };
}
