import { describe as group, it, expect } from 'vitest';
import { studyProgress, resultRecord, weakest } from '../../src/study/progress.js';
import { newCard, review, DAY } from '../../src/study/srs.js';

const NOW = Date.parse('2026-12-11T15:00:00Z');

group('progress per subject', () => {
  it('keeps a quiz result per subject with its TRI score', () => {
    const r = resultRecord({ total: 10, right: 7, percent: 70, tri: { score: 612.3 }, bySubject: { Matematica: { total: 6, right: 3 }, Biologia: { total: 4, right: 4 } } }, { topic: 'simulado', banca: 'enem', at: NOW });
    expect(r).toMatchObject({ banca: 'enem', tri: 612.3, bySubject: { Matematica: { total: 6, right: 3 }, Biologia: { total: 4, right: 4 } } });
    const one = resultRecord({ total: 5, right: 2, percent: 40, bySubject: {} }, { subject: 'Historia', at: NOW });
    expect(one.bySubject).toEqual({ Historia: { total: 5, right: 2 } });
  });

  it('sums accuracy, TRI trend, cards, minutes, today and the day streak, weakest first', () => {
    const results = [
      resultRecord({ total: 10, right: 4, tri: { score: 480 }, bySubject: { Matematica: { total: 10, right: 4 } } }, { at: NOW - 2 * DAY }),
      resultRecord({ total: 10, right: 6, tri: { score: 560 }, bySubject: { Matematica: { total: 10, right: 6 } } }, { at: NOW - DAY }),
      resultRecord({ total: 5, right: 5, bySubject: { Biologia: { total: 5, right: 5 } } }, { at: NOW })
    ];
    const reviewed = review(newCard({ front: 'a', back: 'b', subject: 'Biologia' }, NOW - DAY), 3, NOW - DAY);
    const cards = [reviewed.card, newCard({ front: 'c', back: 'd', subject: 'Biologia' }, NOW)];
    const p = studyProgress({ results, cards, reviews: [reviewed.log], sessions: [{ at: NOW, subject: 'Matematica', minutes: 50 }], now: NOW });
    expect(p.subjects.map((s) => s.subject)).toEqual(['Matematica', 'Biologia']);
    const m = p.subjects[0];
    expect(m).toMatchObject({ questions: 20, right: 10, accuracy: 50, quizzes: 2, tri: 560, trend: 80, minutes: 50 });
    expect(p.subjects[1]).toMatchObject({ accuracy: 100, cards: 2 });
    expect(p.streak).toBe(3);
    expect(p.today).toEqual({ reviews: 0, questions: 5, minutes: 50 });
    expect(p.total).toMatchObject({ questions: 25, right: 15, cards: 2 });
    expect(weakest(p)).toEqual(['Matematica']);
  });

  it('keeps yesterday\'s streak until the day is over and starts empty', () => {
    const results = [resultRecord({ total: 1, right: 1, bySubject: { X: { total: 1, right: 1 } } }, { at: NOW - DAY })];
    expect(studyProgress({ results, now: NOW }).streak).toBe(1);
    expect(studyProgress({ results, now: NOW + 2 * DAY }).streak).toBe(0);
    expect(studyProgress({ now: NOW })).toMatchObject({ subjects: [], streak: 0 });
  });
});
