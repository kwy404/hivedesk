import { describe as group, it, expect } from 'vitest';
import { fsrsNext, fsrsInterval, retrievability, sm2Next, newCard, review, previewIntervals, dueQueue, deckStats, parseCards, cardsToTsv, intervalLabel, DAY, FSRS_WEIGHTS } from '../../src/study/srs.js';

group('FSRS-5', () => {
  it('starts with the default stability per grade and difficulty between 1 and 10', () => {
    for (const g of [1, 2, 3, 4]) {
      const m = fsrsNext(null, g, 0);
      expect(m.s).toBeCloseTo(FSRS_WEIGHTS[g - 1], 5);
      expect(m.d).toBeGreaterThanOrEqual(1);
      expect(m.d).toBeLessThanOrEqual(10);
    }
    expect(fsrsNext(null, 1, 0).d).toBeGreaterThan(fsrsNext(null, 4, 0).d);
  });
  it('the interval at 90% retention equals the stability', () => {
    expect(fsrsInterval(10)).toBe(10);
    expect(retrievability(10, 10)).toBeCloseTo(0.9, 5);
    expect(fsrsInterval(10, 0.8)).toBeGreaterThan(10);
  });
  it('grows stability on success and shrinks it on a lapse', () => {
    const m = { s: 10, d: 5 };
    const good = fsrsNext(m, 3, 10);
    const easy = fsrsNext(m, 4, 10);
    const hard = fsrsNext(m, 2, 10);
    const again = fsrsNext(m, 1, 10);
    expect(good.s).toBeGreaterThan(10);
    expect(easy.s).toBeGreaterThan(good.s);
    expect(hard.s).toBeLessThan(good.s);
    expect(again.s).toBeLessThan(10);
    expect(again.d).toBeGreaterThan(m.d);
  });
});

group('SM-2', () => {
  it('follows 1, 6, then interval times ease', () => {
    let s = sm2Next(null, 3);
    expect(s).toEqual({ ef: 2.5, n: 1, interval: 1 });
    s = sm2Next(s, 3);
    expect(s.interval).toBe(6);
    s = sm2Next(s, 3);
    expect(s.interval).toBe(15);
    const lapse = sm2Next(s, 1);
    expect(lapse.n).toBe(0);
    expect(lapse.interval).toBe(1);
    expect(lapse.ef).toBeLessThan(2.5);
    expect(sm2Next({ ef: 1.3, n: 3, interval: 10 }, 1).ef).toBe(1.3);
  });
});

group('cards and the daily queue', () => {
  const t0 = Date.UTC(2026, 0, 1, 12);
  it('reviews with both algorithms and logs the review', () => {
    for (const algo of ['fsrs', 'sm2']) {
      const c = newCard({ front: 'Capital do Brasil', back: 'Brasília', subject: 'Geografia', algo }, t0);
      const r1 = review(c, 3, t0);
      expect(r1.card.state).toBe('review');
      expect(r1.card.due).toBeGreaterThan(t0 + 0.9 * DAY);
      expect(r1.log).toMatchObject({ grade: 3, subject: 'Geografia' });
      const r2 = review(r1.card, 1, r1.card.due);
      expect(r2.card.lapses).toBe(1);
      expect(r2.card.state).toBe('relearning');
      expect(r2.card.due - r1.card.due).toBe(10 * 60000);
    }
  });
  it('previews longer intervals for better answers', () => {
    const c = review(newCard({ front: 'a', back: 'b' }, t0), 3, t0).card;
    const p = previewIntervals(c, c.due);
    expect(p[1]).toBeLessThan(p[2]);
    expect(p[2]).toBeLessThan(p[3]);
    expect(p[3]).toBeLessThan(p[4]);
    expect(intervalLabel(10 / 1440)).toEqual({ n: 10, unit: 'min' });
    expect(intervalLabel(45)).toEqual({ n: 2, unit: 'mo' });
  });
  it('queues due cards first and limits new ones', () => {
    const cards = Array.from({ length: 30 }, (_, i) => newCard({ front: `f${i}`, back: 'b', subject: i % 2 ? 'Math' : 'Bio' }, t0 + i));
    const seen = review(cards[0], 3, t0 - 5 * DAY).card;
    cards[0] = seen;
    const q = dueQueue(cards, { now: t0 + DAY, newPerDay: 10 });
    expect(q[0].id).toBe(seen.id);
    expect(q.length).toBe(11);
    expect(dueQueue(cards, { now: t0, newPerDay: 10, newToday: 8 }).filter((c) => c.state === 'new').length).toBe(2);
    expect(dueQueue(cards, { now: t0, subject: 'Math' }).every((c) => c.subject === 'Math')).toBe(true);
    const st = deckStats(cards, t0 + DAY);
    expect(st).toMatchObject({ total: 30, new: 29, review: 1, dueToday: 1 });
  });
});

group('import and export', () => {
  it('reads Markdown tables, Q/A pairs, TSV and term lines', () => {
    const md = '| Frente | Verso |\n|---|---|\n| **Mitocôndria** | Produz ATP |\n| Ribossomo | Faz proteínas |';
    expect(parseCards(md).map((c) => [c.front, c.back])).toEqual([['Mitocôndria', 'Produz ATP'], ['Ribossomo', 'Faz proteínas']]);
    expect(parseCards('Q: 2+2?\nA: 4\nP: Capital da França?\nR: Paris').map((c) => c.back)).toEqual(['4', 'Paris']);
    expect(parseCards('dog\tcachorro\ncat\tgato', { subject: 'Inglês' })[1]).toMatchObject({ front: 'cat', back: 'gato', subject: 'Inglês' });
    expect(parseCards('mitose :: divisão celular\nH2O - água').length).toBe(2);
  });
  it('writes Anki compatible TSV', () => {
    const tsv = cardsToTsv([newCard({ front: 'a\tb', back: 'c', subject: 'Língua Portuguesa' })]);
    expect(tsv).toBe('a b\tc\tLíngua_Portuguesa\n');
  });
});
