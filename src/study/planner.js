// Study planner: a day by day schedule from the subjects (weight and difficulty), the hours free per weekday
// and the exam date, with focused sessions and breaks, spaced reviews of each topic after 1, 7 and 30 days,
// a weekly review and simulados in the last weeks before the exam. Exports as a Markdown table and as an
// XLSX spec for src/files/xlsx.js. Isomorphic, no imports.

const DAYMS = 86_400_000;
export const REVIEW_GAPS = [1, 7, 30];

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const parseDay = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const toMin = (s, d) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? +m[1] * 60 + +m[2] : d; };

/**
 * Builds a plan.
 * @param {{
 *   subjects: Array<{ name: string, weight?: number, difficulty?: number, topics?: string[] }>,
 *   start: string, exam?: string, days?: number,
 *   hours?: number[]  hours free per weekday, Sunday first (default 2 on weekdays, 3 on Saturday, 0 on Sunday),
 *   startTime?: string|string[]  'HH:MM' (or one per weekday), session?: number  minutes (default 50), pause?: number (default 10),
 *   weeklyReviewDay?: number  0..6 (default 6, Saturday), simulados?: boolean
 * }} o
 * @returns {{ sessions: Array<{ date: string, time: string, minutes: number, subject: string, topic: string, kind: 'study'|'review'|'weekly'|'simulado' }>, minutesBySubject: Record<string, number>, days: number, warnings: string[] }}
 */
export function buildPlan(o = {}) {
  const warnings = [];
  const start = parseDay(o.start) ?? parseDay(new Date().toISOString());
  const exam = parseDay(o.exam);
  const days = exam ? Math.max(1, Math.round((exam - start) / DAYMS)) : Math.max(1, o.days || 28);
  if (exam && exam <= start) warnings.push('exam_past');
  const hours = Array.isArray(o.hours) && o.hours.length === 7 ? o.hours.map((x) => Math.max(0, +x || 0)) : [0, 2, 2, 2, 2, 2, 3];
  if (!hours.some((x) => x > 0)) { warnings.push('no_time'); return { sessions: [], minutesBySubject: {}, days, warnings }; }
  const session = Math.min(120, Math.max(15, o.session || 50));
  const pause = Math.max(0, o.pause ?? 10);
  const weekly = o.weeklyReviewDay ?? 6;
  const subjects = (o.subjects || []).filter((s) => s?.name).map((s) => ({
    name: String(s.name).trim(), w: Math.max(0.1, (+s.weight || 1) * (0.6 + 0.2 * Math.min(5, Math.max(1, +s.difficulty || 3)))),
    topics: (s.topics || []).map(String).filter(Boolean), next: 0, done: 0
  }));
  if (!subjects.length) { warnings.push('no_subjects'); return { sessions: [], minutesBySubject: {}, days, warnings }; }
  const totalW = subjects.reduce((a, s) => a + s.w, 0);
  const reviews = new Map();
  const addReview = (day, item) => { if (!reviews.has(day)) reviews.set(day, []); reviews.get(day).push(item); };
  const sessions = [];
  const minutesBySubject = Object.fromEntries(subjects.map((s) => [s.name, 0]));
  const simDays = new Set();
  if (exam && o.simulados !== false) {
    // One simulado per week in the last four weeks, on the day of that week with the most free time.
    for (let wk = 1; wk <= 4; wk++) {
      let best = null;
      for (let d = days - wk * 7; d < days - (wk - 1) * 7; d++) {
        if (d < 7) continue;
        const wd = new Date(start + d * DAYMS).getUTCDay();
        if (hours[wd] >= 2 && (best === null || hours[wd] > hours[new Date(start + best * DAYMS).getUTCDay()])) best = d;
      }
      if (best !== null) simDays.add(best);
    }
  }
  for (let d = 0; d < days; d++) {
    const t = start + d * DAYMS;
    const wd = new Date(t).getUTCDay();
    let left = Math.round(hours[wd] * 60);
    if (left < 15) continue;
    const st = Array.isArray(o.startTime) ? o.startTime[wd] : o.startTime;
    let clock = toMin(st, wd === 0 || wd === 6 ? 9 * 60 : 19 * 60);
    const push = (minutes, subject, topic, kind) => {
      sessions.push({ date: iso(t), time: hhmm(clock), minutes, subject, topic, kind });
      if (subject) minutesBySubject[subject] = (minutesBySubject[subject] || 0) + minutes;
      clock += minutes + pause;
      left -= minutes + pause;
    };
    if (simDays.has(d)) { push(Math.min(left, 300), '', '', 'simulado'); continue; }
    // Due reviews first (25 minutes each, the oldest first), at most half the day.
    const due = reviews.get(d) || [];
    let reviewBudget = Math.floor(left / 2);
    while (due.length && reviewBudget >= 20 && left >= 20) {
      const r = due.shift();
      const m = Math.min(25, left);
      push(m, r.subject, r.topic, 'review');
      reviewBudget -= m + pause;
    }
    // Leftover reviews move to the next day.
    if (due.length) for (const r of due) addReview(d + 1, r);
    if (wd === weekly && left >= 30) push(Math.min(session, left), '', '', 'weekly');
    // New study: the subject furthest behind its share, never the same one twice in a row.
    let prev = null;
    while (left >= Math.min(session, 25)) {
      const studied = Object.values(minutesBySubject).reduce((a, b) => a + b, 0) || 1;
      const pick = subjects.filter((s) => s.name !== prev || subjects.length === 1)
        .map((s) => ({ s, gap: s.w / totalW - (minutesBySubject[s.name] || 0) / studied }))
        .sort((a, b) => b.gap - a.gap)[0].s;
      const topic = pick.topics.length ? pick.topics[pick.next % pick.topics.length] : '';
      if (pick.topics.length && pick.next >= pick.topics.length) warnings.includes('topics_repeat') || warnings.push('topics_repeat');
      pick.next++;
      push(Math.min(session, left), pick.name, topic, 'study');
      for (const g of REVIEW_GAPS) if (d + g < days) addReview(d + g, { subject: pick.name, topic });
      prev = pick.name;
    }
  }
  const unfinished = subjects.filter((s) => s.topics.length && s.next < s.topics.length).map((s) => s.name);
  if (unfinished.length) warnings.push('not_enough_time');
  return { sessions, minutesBySubject, days, warnings };
}

const KIND_PT = { study: 'Estudo', review: 'Revisão', weekly: 'Revisão semanal', simulado: 'Simulado' };
const KIND_EN = { study: 'Study', review: 'Review', weekly: 'Weekly review', simulado: 'Practice exam' };

/** The plan as a Markdown table. */
export function planMarkdown(plan, lang = 'pt-BR') {
  const pt = /^pt/.test(lang);
  const K = pt ? KIND_PT : KIND_EN;
  const head = pt ? ['Data', 'Hora', 'Minutos', 'Atividade', 'Matéria', 'Tópico'] : ['Date', 'Time', 'Minutes', 'Activity', 'Subject', 'Topic'];
  const rows = plan.sessions.map((s) => [s.date, s.time, String(s.minutes), K[s.kind], s.subject || '-', s.topic || '-']);
  const esc = (x) => String(x).replace(/\|/g, '\\|');
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`)].join('\n') + '\n';
}

/** The plan as a spreadsheet spec (src/files/xlsx.js workbookXlsx): the schedule and the hours per subject. */
export function planSheets(plan, lang = 'pt-BR') {
  const pt = /^pt/.test(lang);
  const K = pt ? KIND_PT : KIND_EN;
  return {
    sheets: [
      { name: pt ? 'Cronograma' : 'Schedule', rows: [pt ? ['Data', 'Hora', 'Minutos', 'Atividade', 'Matéria', 'Tópico', 'Feito'] : ['Date', 'Time', 'Minutes', 'Activity', 'Subject', 'Topic', 'Done'], ...plan.sessions.map((s) => [s.date, s.time, s.minutes, K[s.kind], s.subject, s.topic, ''])] },
      { name: pt ? 'Horas por matéria' : 'Hours by subject', rows: [pt ? ['Matéria', 'Horas'] : ['Subject', 'Hours'], ...Object.entries(plan.minutesBySubject).map(([k, v]) => [k, Math.round(v / 6) / 10])] }
    ]
  };
}
