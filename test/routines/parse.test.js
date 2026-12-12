import { describe, it, expect } from 'vitest';
import { parseRoutine } from '../../src/routines/parse.js';
import { cleanRoutine } from '../../src/routines/schema.js';

const P = (s) => parseRoutine(s, { now: 1000 });

describe('plain words to a routine (no model)', () => {
  it('todo dia as 10h me manda o preco do BTC', () => {
    const r = P('todo dia as 10h me manda o preco do BTC');
    expect(r.routine.trigger).toEqual({ type: 'time', at: '10:00', source: { kind: 'quote', symbol: 'BTC' } });
    expect(r.routine.actions).toEqual([{ type: 'quote', symbols: ['BTC'] }]);
    expect(r.needs).toEqual([]);
    expect(() => cleanRoutine(r.routine)).not.toThrow();
  });
  it('toda segunda 8h resumo das noticias de tecnologia', () => {
    const r = P('toda segunda 8h resumo das noticias de tecnologia').routine;
    expect(r.trigger).toEqual({ type: 'time', at: '08:00', days: [1] });
    expect(r.actions[0]).toMatchObject({ type: 'ask', prompt: 'resumo das noticias de tecnologia', web: true });
  });
  it('me avisa se o dolar passar de 6 reais', () => {
    const r = P('me avisa se o dolar passar de 6 reais').routine;
    expect(r.trigger).toMatchObject({ type: 'value', source: { kind: 'quote', symbol: 'USDBRL' } });
    expect(r.conditions).toEqual({ kind: 'crosses', dir: 'above', value: 6 });
  });
  it('a cada hora confere se saiu nota no site da faculdade (asks for the address)', () => {
    const r = P('a cada hora confere se saiu nota no site da faculdade');
    expect(r.routine.trigger).toMatchObject({ type: 'page', everyMs: 3600e3 });
    expect(r.routine.area).toBe('student');
    expect(r.needs).toEqual(['url']);
    const withUrl = P('a cada hora confere se saiu nota em https://portal.uni.example/notas');
    expect(withUrl.routine.trigger.url).toBe('https://portal.uni.example/notas');
    expect(withUrl.needs).toEqual([]);
  });
  it('lembra de beber agua a cada 2h / remind me to stretch every 30 minutes', () => {
    const r = P('lembra de beber agua a cada 2h').routine;
    expect(r.trigger).toEqual({ type: 'interval', everyMs: 7200e3 });
    expect(r.actions[0].text).toBe('Beber agua');
    expect(P('remind me to stretch every 30 minutes').routine).toMatchObject({ trigger: { everyMs: 1800e3 }, actions: [{ text: 'Stretch' }] });
  });
  it('indicators, drops in percent with memory, below a price', () => {
    expect(P('me avisa se o RSI do BTC passar de 70').routine.trigger.source).toEqual({ kind: 'indicator', symbol: 'BTC', name: 'rsi', range: '6m' });
    expect(P('me avisa se a PETR4 cair mais de 5% desde o ultimo aviso').routine.conditions).toEqual({ kind: 'movedPct', pct: 5, dir: 'down', since: 'notified' });
    expect(P('notify me if bitcoin drops below 80000').routine.conditions).toEqual({ kind: 'crosses', dir: 'below', value: 80000 });
  });
  it('files, PC, phone, the sun, places, one time', () => {
    expect(P('quando chegar um PDF em Downloads').routine.trigger).toEqual({ type: 'file', path: '~/Downloads', on: 'add', pattern: '*.pdf' });
    expect(P('quando a bateria estiver fraca me avisa').routine.trigger).toEqual({ type: 'pc', event: 'battery_low' });
    expect(P('quando o download terminar me avisa').routine.trigger).toEqual({ type: 'pc', event: 'download_done' });
    expect(P('quando o celular estiver carregando me avisa').routine.trigger).toEqual({ type: 'phone', event: 'charging' });
    expect(P('ao por do sol me lembra de fechar a janela').routine.trigger).toMatchObject({ type: 'sun', event: 'sunset' });
    const home = P('quando eu chegar em casa me lembra de tirar o lixo');
    expect(home.routine.trigger).toMatchObject({ type: 'location', on: 'enter', place: { name: 'Casa' } });
    expect(home.needs).toEqual(['place']);
    expect(P('me lembra em 10 minutos de tirar o bolo').routine.trigger).toEqual({ type: 'once', at: 1000 + 600e3 });
  });
  it('English times and weekdays, only if changed, and nothing for small talk', () => {
    expect(P('every day at 9am send me the price of AAPL').routine.trigger).toMatchObject({ type: 'time', at: '09:00' });
    expect(P('weekdays at 7:30 tell me if it will rain').routine.trigger).toMatchObject({ type: 'time', at: '07:30', days: [1, 2, 3, 4, 5] });
    expect(P('a cada 30 min confere https://loja.example/produto e so avisa se mudar').routine.conditions).toEqual({ kind: 'changed' });
    expect(P('ola tudo bem?')).toBeNull();
  });
});
