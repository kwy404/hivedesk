import { describe, it, expect } from 'vitest';
import { clockInfo, clockPrompt, timeNote, timeQuestion, timeInPlaces, validZone, asksTime } from '../../src/world/clock.js';

// 2026-03-08 12:30 UTC: the US already moved to daylight saving time (second Sunday of March), Europe not yet.
const DST_US = new Date(Date.UTC(2026, 2, 8, 12, 30, 0));
// 2026-07-01 23:30 UTC: a new day in Tokyo, still the evening in Sao Paulo.
const JULY = new Date(Date.UTC(2026, 6, 1, 23, 30, 0));

describe('the clock (offline, IANA zones)', () => {
  it('gives the local date, weekday, time and offset of a zone', () => {
    const c = clockInfo(JULY, 'America/Sao_Paulo');
    expect(c).toMatchObject({ date: '2026-07-01', time: '20:30', weekday: 'Wednesday', tz: 'America/Sao_Paulo', offset: 'UTC-03:00', offsetMinutes: -180 });
    const t = clockInfo(JULY, 'Asia/Tokyo');
    expect(t).toMatchObject({ date: '2026-07-02', time: '08:30', weekday: 'Thursday', offset: 'UTC+09:00' });
  });

  it('follows daylight saving time', () => {
    expect(clockInfo(DST_US, 'America/New_York').offset).toBe('UTC-04:00');
    expect(clockInfo(DST_US, 'Europe/London').offset).toBe('UTC+00:00');
    expect(clockInfo(JULY, 'Europe/London').offset).toBe('UTC+01:00');
    expect(clockInfo(new Date(Date.UTC(2026, 0, 15, 12)), 'America/New_York').offset).toBe('UTC-05:00');
    expect(clockInfo(new Date(Date.UTC(2026, 0, 15, 12)), 'Asia/Kolkata').offset).toBe('UTC+05:30');
  });

  it('falls back to the system zone for an unknown name', () => {
    expect(validZone('Mars/Olympus')).toBe(false);
    expect(validZone('Europe/Lisbon')).toBe(true);
    expect(clockInfo(JULY, 'Mars/Olympus').tz).not.toBe('Mars/Olympus');
  });

  it('writes the prompt line and the time note', () => {
    const p = clockPrompt(JULY, 'America/Sao_Paulo');
    expect(p).toContain('Today is Wednesday, 2026-07-01');
    expect(p).toContain('America/Sao_Paulo (UTC-03:00)');
    expect(timeNote(JULY, 'America/Sao_Paulo')).toBe('[Local time now: 20:30, Wednesday 2026-07-01, America/Sao_Paulo UTC-03:00]');
  });

  it('finds the cities of a time question in several languages', () => {
    expect(timeQuestion('que horas sao em Toquio?')).toEqual([{ name: 'toquio', tz: 'Asia/Tokyo' }]);
    expect(timeQuestion('Que horas são em São Paulo e em Nova York agora?').map((p) => p.tz)).toEqual(['America/Sao_Paulo', 'America/New_York']);
    expect(timeQuestion('what time is it in Los Angeles')[0].tz).toBe('America/Los_Angeles');
    expect(timeQuestion('¿Qué hora es en Madrid?')[0].tz).toBe('Europe/Madrid');
    expect(timeQuestion('Rio de Janeiro: que horas sao la?')[0]).toEqual({ name: 'rio de janeiro', tz: 'America/Sao_Paulo' });
    expect(timeQuestion('qual a capital de Toquio')).toEqual([]);
    expect(asksTime('東京は今何時?')).toBe(true);
  });

  it('answers the time in places from the zone rules', () => {
    const line = timeInPlaces([{ name: 'toquio', tz: 'Asia/Tokyo' }], JULY);
    expect(line).toBe('Time in Toquio now: 08:30, Thursday 2026-07-02 (Asia/Tokyo, UTC+09:00).');
  });
});
