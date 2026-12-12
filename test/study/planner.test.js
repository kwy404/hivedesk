import { describe as group, it, expect } from 'vitest';
import { buildPlan, planMarkdown, planSheets } from '../../src/study/planner.js';

const subjects = [
  { name: 'Matemática', weight: 3, difficulty: 4, topics: ['funções', 'geometria', 'probabilidade'] },
  { name: 'História', weight: 1, topics: ['Brasil colônia', 'Era Vargas'] }
];

group('study planner', () => {
  it('fills the free hours with sessions and gives more time to heavier subjects', () => {
    const plan = buildPlan({ subjects, start: '2026-01-05', days: 14 });
    expect(plan.days).toBe(14);
    expect(plan.sessions.length).toBeGreaterThan(10);
    expect(plan.minutesBySubject['Matemática']).toBeGreaterThan(plan.minutesBySubject['História']);
    // Sundays are free by default.
    expect(plan.sessions.some((s) => new Date(`${s.date}T00:00:00Z`).getUTCDay() === 0)).toBe(false);
    // Weekday evenings start at 19:00.
    expect(plan.sessions.find((s) => s.date === '2026-01-05').time).toBe('19:00');
  });
  it('schedules spaced reviews and a weekly review', () => {
    const plan = buildPlan({ subjects, start: '2026-01-05', days: 21 });
    const first = plan.sessions.find((s) => s.kind === 'study');
    const reviews = plan.sessions.filter((s) => s.kind === 'review' && s.topic === first.topic && s.subject === first.subject);
    expect(reviews.length).toBeGreaterThan(0);
    expect(plan.sessions.some((s) => s.kind === 'weekly')).toBe(true);
  });
  it('adds simulados in the last weeks before the exam', () => {
    const plan = buildPlan({ subjects, start: '2026-01-05', exam: '2026-03-02' });
    const sims = plan.sessions.filter((s) => s.kind === 'simulado');
    expect(sims.length).toBe(4);
    expect(sims.every((s) => s.date >= '2026-02-02')).toBe(true);
  });
  it('warns about missing time, subjects and a past exam', () => {
    expect(buildPlan({ subjects, start: '2026-01-05', hours: [0, 0, 0, 0, 0, 0, 0] }).warnings).toContain('no_time');
    expect(buildPlan({ subjects: [], start: '2026-01-05' }).warnings).toContain('no_subjects');
    expect(buildPlan({ subjects, start: '2026-01-05', exam: '2026-01-01' }).warnings).toContain('exam_past');
    const many = [{ name: 'Direito', topics: Array.from({ length: 80 }, (_, i) => `t${i}`) }];
    expect(buildPlan({ subjects: many, start: '2026-01-05', days: 3 }).warnings).toContain('not_enough_time');
  });
  it('exports Markdown and a spreadsheet spec', () => {
    const plan = buildPlan({ subjects, start: '2026-01-05', days: 7 });
    const md = planMarkdown(plan, 'pt-BR');
    expect(md.split('\n')[0]).toBe('| Data | Hora | Minutos | Atividade | Matéria | Tópico |');
    expect(planMarkdown(plan, 'en')).toMatch(/\| Date \| Time/);
    const sheets = planSheets(plan, 'en').sheets;
    expect(sheets[0].rows.length).toBe(plan.sessions.length + 1);
    expect(sheets[1].rows[0]).toEqual(['Subject', 'Hours']);
  });
});
