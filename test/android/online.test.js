// android/web/online.js: the phone's own weather, money, crypto and web search, and the chat that uses them.
import { describe, it, expect } from 'vitest';
import { detectIntent, placeOf, parseAmount, parseDuckDuckGo, skyOf, homeCurrency, createOnline } from '../../android/web/online.js';
import { chatBackend } from '../../android/web/logic.js';

const t = (k, v) => `${k}${v ? ` ${JSON.stringify(v)}` : ''}`;
const DDG = `<div class="result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FParis&amp;rut=x">Paris - <b>Wikipedia</b></a></h2>
<a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">Paris is the <b>capital</b> of France.</a></div>
<a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a>
<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.britannica.com%2Fplace%2FParis">Paris | Britannica</a>`;

/** A fake native request: answers by host, or fails like a phone without internet. */
function fakeRequest(offline = false) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    if (offline) throw Object.assign(new Error('cannot find geocoding-api.open-meteo.com (no internet)'), { code: 'network' });
    const u = new URL(url);
    if (u.host === 'geocoding-api.open-meteo.com') {
      return { status: 200, text: JSON.stringify({ results: u.searchParams.get('name') === 'Atlantis' ? [] : [{ name: 'São Paulo', admin1: 'São Paulo', country: 'Brasil', latitude: -23.5, longitude: -46.6 }] }) };
    }
    if (u.host === 'api.open-meteo.com') {
      return { status: 200, text: JSON.stringify({ current: { temperature_2m: 26.7, weather_code: 95, wind_speed_10m: 12 }, daily: { time: ['2026-12-12', '2026-12-13'], temperature_2m_min: [20, 21], temperature_2m_max: [28, 30], precipitation_probability_max: [90, 40], weather_code: [80, 3] } }) };
    }
    if (u.host === 'api.frankfurter.dev') return { status: 200, text: JSON.stringify({ base: 'USD', date: '2026-12-11', rates: { BRL: 5.5 } }) };
    if (u.host === 'api.coingecko.com') return { status: 200, text: JSON.stringify({ bitcoin: { brl: 276000, brl_24h_change: 3.4 } }) };
    if (u.host === 'html.duckduckgo.com') return { status: 200, text: DDG };
    return { status: 404, text: '' };
  };
  fn.calls = calls;
  return fn;
}

describe('what the person asks for', () => {
  it('finds weather, money, crypto and search, and leaves plain chat alone', () => {
    expect(detectIntent('Como está o tempo em São Paulo hoje?', 'pt-BR')).toEqual({ kind: 'weather', place: 'São Paulo' });
    expect(detectIntent('previsão do tempo para amanhã em Recife')).toEqual({ kind: 'weather', place: 'Recife' });
    expect(detectIntent('weather in London tomorrow')).toEqual({ kind: 'weather', place: 'London' });
    expect(detectIntent('vai chover amanhã?')).toEqual({ kind: 'weather', place: '' });
    expect(detectIntent('quanto é 100 dólares em reais?', 'pt-BR')).toEqual({ kind: 'currency', amount: 100, from: 'USD', to: 'BRL' });
    expect(detectIntent('cotação do euro', 'pt-BR')).toEqual({ kind: 'currency', amount: 1, from: 'EUR', to: 'BRL' });
    expect(detectIntent('R$ 50 em dólar', 'pt-BR')).toMatchObject({ from: 'BRL', to: 'USD', amount: 50 });
    expect(detectIntent('quanto está o bitcoin hoje?', 'pt-BR')).toMatchObject({ kind: 'crypto', coin: 'bitcoin', vs: 'brl' });
    expect(detectIntent('price of ethereum', 'en')).toMatchObject({ kind: 'crypto', coin: 'ethereum', vs: 'usd' });
    expect(detectIntent('pesquise quem ganhou o jogo do flamengo')).toEqual({ kind: 'search', query: 'quem ganhou o jogo do flamengo' });
    expect(detectIntent('search for capacitor 8 release notes')).toEqual({ kind: 'search', query: 'capacitor 8 release notes' });
    expect(detectIntent('últimas notícias sobre o Brasil')).toMatchObject({ kind: 'search' });
    for (const plain of ['me explique fotossíntese', 'quanto tempo leva para cozinhar arroz?', 'O real problema é esse', 'oi', '']) expect(detectIntent(plain, 'pt-BR')).toBe(null);
  });

  it('reads places, amounts and the home currency', () => {
    expect(placeOf('meteo a Roma')).toBe('Roma');
    expect(placeOf('погода в Москве')).toBe('Москве');
    expect(placeOf('how is the weather')).toBe('');
    expect(parseAmount('1.234,56')).toBe(1234.56);
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount('2,5')).toBe(2.5);
    expect(homeCurrency('pt-BR')).toBe('BRL');
    expect(homeCurrency('de')).toBe('EUR');
    expect(homeCurrency('en')).toBe('USD');
    expect(skyOf(0)).toBe('clear');
    expect(skyOf(95)).toBe('thunder');
    expect(skyOf(81)).toBe('showers');
  });

  it('parses DuckDuckGo results with their real links, without ads', () => {
    expect(parseDuckDuckGo(DDG)).toEqual([
      { title: 'Paris - Wikipedia', url: 'https://en.wikipedia.org/wiki/Paris', snippet: 'Paris is the capital of France.' },
      { title: 'Paris | Britannica', url: 'https://www.britannica.com/place/Paris', snippet: '' }
    ]);
  });
});

describe('the lookups', () => {
  it('answer weather, money and crypto from the data, with the source', async () => {
    const on = createOnline({ request: fakeRequest(), t, locale: () => 'en' });
    const w = on.answer(await on.lookup('weather in São Paulo'));
    expect(w).toContain('**São Paulo, Brasil**');
    expect(w).toContain('android.online.sky.thunder');
    expect(w).toContain('[Open-Meteo](https://open-meteo.com)');
    const c = on.answer(await on.lookup('100 usd to brl'));
    expect(c).toContain('$100.00');
    expect(c).toContain('R$550.00');
    expect(c).toContain('frankfurter');
    const b = on.answer(await on.lookup('bitcoin price in brl'));
    expect(b).toContain('Bitcoin');
    expect(b).toContain('+3.4');
  });

  it('a search gives the model numbered results and lists the sources', async () => {
    const on = createOnline({ request: fakeRequest(), t, locale: () => 'en' });
    const d = await on.lookup('search for capital of France');
    expect(d.results).toHaveLength(2);
    expect(on.context(d)).toContain('[1] Paris - Wikipedia (https://en.wikipedia.org/wiki/Paris)');
    expect(on.sources(d)).toContain('1. [Paris - Wikipedia](https://en.wikipedia.org/wiki/Paris)');
  });

  it('says plainly when there is no internet, no place or no such place', async () => {
    const off = createOnline({ request: fakeRequest(true), t, locale: () => 'en' });
    const e = await off.lookup('weather in Paris').catch((x) => x);
    expect(e).toMatchObject({ code: 'offline', intent: { kind: 'weather' } });
    expect(off.failText(e)).toBe('android.online.needsInternet {"why":"cannot find geocoding-api.open-meteo.com (no internet)"}');
    const on = createOnline({ request: fakeRequest(), t, locale: () => 'en' });
    expect(on.failText(await on.lookup('vai chover amanhã?').catch((x) => x))).toBe('android.online.weather.noPlace');
    expect(on.failText(await on.lookup('weather in Atlantis').catch((x) => x))).toContain('android.online.weather.notFound');
  });
});

describe('the phone chat uses them', () => {
  const backend = (reply = 'Paris [1].') => ({ mode: 'local', status: async () => ({}), chat: async (req) => { backend.last = req; return { text: reply }; } });

  it('answers the weather without the model, and a search with the model and its sources', async () => {
    const b = backend();
    const chat = chatBackend({ backend: b, systemPrompt: () => 'SYSTEM', online: createOnline({ request: fakeRequest(), t, locale: () => 'en' }) });
    const w = await chat.chat({ messages: [{ role: 'user', content: 'weather in São Paulo' }] });
    expect(w.online).toEqual({ kind: 'weather' });
    expect(backend.last).toBeUndefined();
    const s = await chat.chat({ messages: [{ role: 'user', content: 'search for capital of France' }] });
    expect(backend.last.messages[0].content).toContain('Web search results for "capital of France"');
    expect(s.text).toMatch(/^Paris \[1\]\.\n\n\*\*android\.online\.sources\*\*\n1\. \[Paris - Wikipedia\]/);
    const plain = await chat.chat({ messages: [{ role: 'user', content: 'tell me a joke' }] });
    expect(plain.text).toBe('Paris [1].');
  });

  it('offline, the chat says it needs the internet instead of failing silently', async () => {
    const chat = chatBackend({ backend: backend(), systemPrompt: () => 'S', online: createOnline({ request: fakeRequest(true), t, locale: () => 'en' }) });
    const r = await chat.chat({ messages: [{ role: 'user', content: 'search for news' }] });
    expect(r.text).toContain('android.online.needsInternet');
    expect(r.online).toMatchObject({ kind: 'search', error: 'offline' });
  });
});
