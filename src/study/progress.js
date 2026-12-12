// Progress per subject: quiz and simulado results (accuracy, the last TRI score and its trend), flashcards
// (due today, mature), minutes studied, and the day streak. Pure functions over plain JSON, isomorphic.
import { deckStats, DAY } from './srs.js';

const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const key = (s) => String(s || '').trim() || '';

/**
 * A quiz result as it is kept: the grade of quiz.js gradeQuiz plus when and what.
 * @param {object} grade  gradeQuiz result
 * @param {{ topic?: string, banca?: string, subject?: string, at?: number }} o
 */
export function resultRecord(grade, o = {}) {
  const bySubject = {};
  for (const [s, v] of Object.entries(grade.bySubject || {})) bySubject[key(s) || key(o.subject) || key(o.topic)] = { total: v.total, right: v.right };
  if (!Object.keys(bySubject).length) bySubject[key(o.subject) || key(o.topic)] = { total: grade.total, right: grade.right };
  return {
    at: o.at || Date.now(), topic: key(o.topic), banca: o.banca || 'generic', total: grade.total, right: grade.right,
    percent: grade.percent, tri: grade.tri?.score ?? null, bySubject
  };
}

/**
 * Progress per subject and overall.
 * @param {{ results?: object[], cards?: object[], reviews?: Array<{ at: number, subject?: string }>, sessions?: Array<{ at: number, subject?: string, minutes: number }>, now?: number }} o
 * @returns {{ subjects: Array<{ subject: string, questions: number, right: number, accuracy: number|null, quizzes: number, tri: number|null, trend: number|null, cards: number, due: number, mature: number, minutes: number, last: number|null }>, streak: number, today: { reviews: number, questions: number, minutes: number }, total: { questions: number, right: number, cards: number, due: number } }}
 */
export function studyProgress(o = {}) {
  const now = o.now ?? Date.now();
  const map = new Map();
  const get = (s) => {
    const k = key(s);
    if (!map.has(k)) map.set(k, { subject: k, questions: 0, right: 0, quizzes: 0, tris: [], cards: [], minutes: 0, last: null });
    return map.get(k);
  };
  const seen = (row, t) => { if (t && (row.last == null || t > row.last)) row.last = t; };
  const days = new Set();
  const today = { reviews: 0, questions: 0, minutes: 0 };
  const todayKey = dayOf(now);
  const results = [...(o.results || [])].sort((a, b) => a.at - b.at);
  for (const r of results) {
    days.add(dayOf(r.at));
    if (dayOf(r.at) === todayKey) today.questions += r.total || 0;
    const subjects = Object.entries(r.bySubject || {});
    for (const [s, v] of subjects) {
      const row = get(s);
      row.questions += v.total || 0;
      row.right += v.right || 0;
      row.quizzes++;
      if (r.tri != null && subjects.length === 1) row.tris.push(r.tri);
      seen(row, r.at);
    }
  }
  for (const c of o.cards || []) {
    const row = get(c.subject);
    row.cards.push(c);
    if (c.last) { days.add(dayOf(c.last)); seen(row, c.last); }
  }
  for (const l of o.reviews || []) {
    days.add(dayOf(l.at));
    if (dayOf(l.at) === todayKey) today.reviews++;
    seen(get(l.subject), l.at);
  }
  for (const s of o.sessions || []) {
    const row = get(s.subject);
    row.minutes += s.minutes || 0;
    days.add(dayOf(s.at));
    if (dayOf(s.at) === todayKey) today.minutes += s.minutes || 0;
    seen(row, s.at);
  }
  let streak = 0;
  for (let t = now; days.has(dayOf(t)); t -= DAY) streak++;
  if (!streak && days.has(dayOf(now - DAY))) for (let t = now - DAY; days.has(dayOf(t)); t -= DAY) streak++;
  const subjects = [...map.values()].map((r) => {
    const st = deckStats(r.cards, now);
    const tri = r.tris.length ? r.tris[r.tris.length - 1] : null;
    const trend = r.tris.length > 1 ? Math.round((r.tris[r.tris.length - 1] - r.tris[0]) * 10) / 10 : null;
    return {
      subject: r.subject, questions: r.questions, right: r.right, accuracy: r.questions ? Math.round((r.right / r.questions) * 100) : null,
      quizzes: r.quizzes, tri, trend, cards: st.total, due: st.dueToday + Math.min(st.new, 20), mature: st.mature, minutes: r.minutes, last: r.last
    };
  }).sort((a, b) => (a.accuracy ?? 101) - (b.accuracy ?? 101) || (b.last || 0) - (a.last || 0));
  const total = subjects.reduce((a, s) => ({ questions: a.questions + s.questions, right: a.right + s.right, cards: a.cards + s.cards, due: a.due + s.due }), { questions: 0, right: 0, cards: 0, due: 0 });
  return { subjects, streak, today, total };
}

/** The weakest subjects to study next (accuracy under the bar with enough questions, or many cards due). */
export function weakest(progress, o = {}) {
  const bar = o.bar ?? 70;
  return progress.subjects.filter((s) => s.subject && ((s.accuracy != null && s.questions >= (o.min ?? 5) && s.accuracy < bar) || s.due >= 20)).slice(0, o.n ?? 3).map((s) => s.subject);
}
