import { describe, it, expect } from 'vitest';
import { detectWorld, placeIn, currencyIn, coinsIn, countryIn, newsTopic } from '../../src/world/intent.js';

const tools = (s) => detectWorld(s).map((x) => x.tool);

describe('which live lookups a message needs', () => {
  it('weather, with or without a place', () => {
    expect(detectWorld('vai chover hoje?')).toEqual([{ tool: 'weather', args: { place: '', focus: 'now' } }]);
    expect(detectWorld('vai chover em Lisboa amanha?')).toEqual([{ tool: 'weather', args: { place: 'Lisboa', focus: 'days' } }]);
    expect(detectWorld('what is the weather in New York today')[0].args.place).toBe('New York');
    expect(detectWorld('previsão do tempo pro Rio de Janeiro')[0].args.place).toBe('Rio de Janeiro');
    expect(tools('¿Va a llover mañana en Madrid?')).toEqual(['weather']);
    expect(tools('Wie wird das Wetter morgen?')).toEqual(['weather']);
    expect(tools('明日の天気は?')).toEqual(['weather']);
    expect(tools('quanto tempo leva para cozinhar arroz')).toEqual([]);
  });

  it('sunrise and air quality', () => {
    expect(detectWorld('que horas é o por do sol hoje?')[0]).toMatchObject({ tool: 'weather', args: { focus: 'sun' } });
    expect(detectWorld('qualidade do ar em São Paulo')).toEqual([{ tool: 'air', args: { place: 'São Paulo' } }]);
  });

  it('currency and crypto', () => {
    expect(detectWorld('cotação do dólar hoje')).toEqual([{ tool: 'currency', args: { from: 'USD', to: '', amount: 1 } }]);
    expect(detectWorld('quanto é 100 euros em reais?')).toEqual([{ tool: 'currency', args: { from: 'EUR', to: 'BRL', amount: 100 } }]);
    expect(detectWorld('convert 2.500 USD to JPY')[0].args).toEqual({ from: 'USD', to: 'JPY', amount: 2500 });
    expect(detectWorld('preço do bitcoin em reais')).toEqual([{ tool: 'crypto', args: { coins: ['bitcoin'], vs: 'BRL' } }]);
    expect(coinsIn('eth e btc')).toEqual(['ethereum', 'bitcoin']);
    expect(currencyIn('1,5 mil dolares').amount).toBe(1500);
    expect(tools('o real problema é outro')).toEqual([]);
  });

  it('holidays, earthquakes, news, location and time', () => {
    expect(detectWorld('qual o próximo feriado?')).toEqual([{ tool: 'holidays', args: { country: '' } }]);
    expect(detectWorld('feriados em Portugal')[0].args.country).toBe('PT');
    expect(detectWorld('teve terremoto essa semana?')).toEqual([{ tool: 'quakes', args: { period: 'week' } }]);
    expect(detectWorld('notícias sobre economia')[0]).toEqual({ tool: 'news', args: { topic: 'economia', country: '' } });
    expect(tools('onde eu estou?')).toEqual(['location']);
    expect(detectWorld('que horas são em Tóquio?')[0]).toMatchObject({ tool: 'time', args: { places: [{ tz: 'Asia/Tokyo' }] } });
    expect(detectWorld('what time is it in Reykjavik?')[0]).toEqual({ tool: 'time', args: { place: 'Reykjavik' } });
  });

  it('leaves normal requests alone', () => {
    for (const s of ['explique a fotossíntese', 'faz um trab de bio sobre celula pra amanha', 'write a poem about the sea', '```js\nconst rain = 1\n```', '']) expect(detectWorld(s)).toEqual([]);
  });

  it('reads places, countries and news topics', () => {
    expect(placeIn('vai chover em Belo Horizonte hoje?')).toBe('Belo Horizonte');
    expect(placeIn('vai chover perto de mim?')).toBe('');
    expect(countryIn('feriados no Brasil')).toBe('BR');
    expect(newsTopic('news about artificial intelligence')).toBe('artificial intelligence');
    expect(newsTopic('noticias de hoje')).toBe('');
  });
});
