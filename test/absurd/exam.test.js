// Thesis defense and interview simulator: three examiners take turns, a weak answer gets one follow up from the
// same examiner, spoken answers are transcribed, questions are spoken when a voice exists, and the end gives a
// rubric per examiner, a grade from 0 to 10 and the weak points.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExams, thinAnswer, modelText, PANELS } from '../../src/absurd/exam.js';
import { itemStore } from '../../src/absurd/common.js';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const store = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ex-')); homes.push(d); return itemStore(d, 'exams', 'ex'); };

const WORK = 'This thesis measures how sleep affects memory in 120 students over eight weeks, with a control group, and finds a 14 percent gain in recall.';

function fakeAsk() {
  let q = 0;
  const calls = [];
  const ask = async ({ system, user, schema }) => {
    calls.push(system);
    if (/key points/.test(system)) return { text: '- sleep and memory\n- 120 students\n- 14 percent' };
    if (schema && /Judge the candidate/.test(system)) return { text: '', json: { score: 4, weak: false, note: 'good' } };
    if (schema && /Grade the candidate/.test(system)) return { text: '', json: { scores: { content: 9, method: 9, clarity: 9, defense: 9 }, comment: 'Solid.' } };
    q++;
    return { text: /follow up/.test(user) ? `Follow up ${q}?` : `Question ${q}?` };
  };
  return { ask, calls };
}

describe('examiners', () => {
  it('spots thin answers in several languages', () => {
    expect(thinAnswer('yes')).toBe(true);
    expect(thinAnswer('Honestly I do not have the details here, sorry, no idea about that part at all')).toBe(true);
    expect(thinAnswer('Não sei explicar isso direito agora, mas acho que tem a ver com o grupo')).toBe(true);
    expect(thinAnswer('We used a control group of sixty students who kept their normal sleep schedule.')).toBe(false);
  });

  it('reads slide text from an office model', () => {
    expect(modelText({ slides: [{ shapes: [{ runs: [{ text: 'Title slide' }] }, { text: 'Results: 14%' }] }] })).toBe('Title slide\nResults: 14%');
  });

  it('runs a defense: rotation, a follow up on a weak answer, then a grade with rubric and weak points', async () => {
    const { ask } = fakeAsk();
    const s = store();
    const spoken = [];
    const voice = {
      status: async () => ({ tts: { voices: [{ id: 'v1', locale: 'en', installed: true }, { id: 'v2', locale: 'en', installed: true }] } }),
      speak: async ({ text, voice: v }) => { spoken.push([text, v]); return Buffer.from('RIFFfakewav'); },
      transcribe: async () => ({ text: 'We used a control group of sixty students who kept their usual sleep and took the same tests.' })
    };
    const ex = createExams({ store: s, ask, voice });
    const r = await ex.start({ text: WORK, mode: 'thesis', lang: 'en', questions: 3 });
    expect(r.turn).toMatchObject({ n: 1, examiner: 'method', audio: true });
    expect(fs.existsSync(s.file(r.id, 'q-1.wav'))).toBe(true);
    // weak answer: the same examiner follows up
    const a1 = await ex.answer({ id: r.id, text: "I don't know" });
    expect(a1.judged).toMatchObject({ weak: true, score: 1 });
    expect(a1.turn).toMatchObject({ examiner: 'method', followUp: true });
    // a spoken answer is transcribed; no second follow up for the same point
    const a2 = await ex.answer({ id: r.id, wav: Buffer.from('x').toString('base64') });
    expect(a2.judged.heard).toContain('control group');
    expect(a2.turn.examiner).toBe('friendly');
    const a3 = await ex.answer({ id: r.id, text: 'It helps students plan exam weeks with more sleep, which schools could teach in orientation.' });
    expect(a3.turn.examiner).toBe('skeptic');
    const a4 = await ex.answer({ id: r.id, text: 'The sample is small and from one university, so the effect may not hold everywhere else.' });
    expect(a4.done).toBe(true);
    const g = await ex.finish({ id: r.id });
    expect(g.grade.examiners.map((e) => e.id)).toEqual(PANELS.thesis.map((p) => p.id));
    expect(Object.keys(g.grade.examiners[0].rubric)).toEqual(['content', 'method', 'clarity', 'defense']);
    // the method examiner had a weak answer: its rubric is held near what was earned
    expect(g.grade.examiners[0].total).toBeLessThan(g.grade.examiners[1].total);
    expect(g.grade.overall).toBeGreaterThan(0);
    expect(g.grade.overall).toBeLessThanOrEqual(10);
    expect(g.grade.weakPoints).toHaveLength(1);
    expect(g.grade.weakPoints[0].question).toBe('Question 1?');
    expect(spoken.map((x) => x[1])).toContain('v2');
    await expect(ex.answer({ id: r.id, text: 'late' })).rejects.toThrow();
  });

  it('runs an interview by role in text when no voice is installed', async () => {
    const { ask, calls } = fakeAsk();
    const ex = createExams({ store: store(), ask, voice: { status: async () => ({ tts: { voices: [] } }), speak: async () => { throw new Error('needs_download'); } } });
    const r = await ex.start({ text: 'We need a junior data analyst who knows SQL, spreadsheets and can explain numbers to managers.', mode: 'interview', role: 'Data analyst', lang: 'en', questions: 3 });
    expect(r.turn).toMatchObject({ examiner: 'people', audio: false });
    expect(calls.some((c) => c.includes('job interview for the role "Data analyst"'))).toBe(true);
  });

  it('needs material and a model', async () => {
    await expect(createExams({ store: store(), ask: null }).start({ text: WORK })).rejects.toMatchObject({ code: 'needs_install' });
    await expect(createExams({ store: store(), ask: async () => ({ text: '' }) }).start({ text: 'short' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
