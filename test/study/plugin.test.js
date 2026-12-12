import { describe as group, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerStudy, projectMarkdown } from '../../src/study/plugin.js';
import { createStudyStore } from '../../src/study/store.js';
import { unzip } from '../../src/files/zip.js';
import { checkPdf } from './pdfcheck.js';

/** A fake server that records commands and routes, and a scripted model. */
function setup(answer) {
  const cmds = new Map();
  const routes = new Map();
  const server = { command: (n, fn) => cmds.set(n, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-study-'));
  const frames = [];
  const calls = [];
  const ask = answer ? async (req) => { calls.push(req); return answer(req, calls.length); } : null;
  let clock = Date.parse('2026-12-11T12:00:00Z');
  registerStudy({ server, store: createStudyStore(home), ask, live: (type, data) => frames.push({ type, data }), now: () => clock });
  const run = async (n, d = {}) => {
    const fn = cmds.get(n);
    if (!fn) throw new Error(`no command ${n}`);
    return fn(d);
  };
  const download = (url) => {
    const res = { status: 0, headers: {}, body: null, writeHead(s, h) { this.status = s; this.headers = h; }, end(b) { this.body = b; } };
    routes.get('GET /api/study/file')({}, res, new URL(url, 'http://x'));
    return res;
  };
  return { run, home, frames, calls, download, tick: (ms) => { clock += ms; } };
}

let env;
afterEach(() => { if (env) fs.rmSync(env.home, { recursive: true, force: true }); env = null; });

group('study plug-in: projects', () => {
  beforeEach(() => {
    env = setup((req) => {
      const sys = req.messages[0].content;
      if (/plan one chapter/.test(sys)) return { text: '{"sections":["Contexto","Problema"]}' };
      if (/Summarize this chapter/.test(sys)) return { text: 'Resumo do capitulo.' };
      if (/literature review matrix/.test(sys)) return { text: '', json: { authors: 'Lima', year: '2021', title: 'Ensino', objective: { text: 'Avaliar o ensino', page: 1 }, method: { text: 'Survey', page: 2 }, findings: { text: 'Melhora', page: 2 } } };
      if (/documents|excerpts|passages/i.test(sys)) return { text: 'O estudo usou survey [1, p. 2].' };
      return { text: `Paragrafo escrito ${req.messages[1].content.includes('Problema') ? 'dois' : 'um'} [@gil2017elaborar].` };
    });
  });

  it('creates, lists, edits, outlines, drafts and exports a project', async () => {
    const { project } = await env.run('study.project.create', { title: 'Ensino remoto', kind: 'tcc', authors: ['Maria Silva'], city: 'Recife' });
    expect(project.chapters.length).toBeGreaterThan(3);
    const list = await env.run('study.projects');
    expect(list.projects).toHaveLength(1);
    expect(list.projects[0].title).toBe('Ensino remoto');

    const imp = await env.run('study.refs.import', { id: project.id, text: '@book{gil, author={Gil, Antonio Carlos}, title={Como elaborar projetos de pesquisa}, publisher={Atlas}, address={S\\~ao Paulo}, year={2017}}' });
    expect(imp.added).toBe(1);
    expect(imp.formatted[0]).toMatch(/GIL, Antonio Carlos/);
    const key = imp.references[0].key;

    const ch = project.chapters[1];
    const o = await env.run('study.project.outline', { id: project.id, chapterId: ch.id });
    expect(o.sections).toEqual(['Contexto', 'Problema']);

    const dr = await env.run('study.project.draft', { id: project.id, chapterId: ch.id, words: 400 });
    const c = dr.project.chapters.find((x) => x.id === ch.id);
    expect(c.markdown).toContain('## Contexto');
    expect(c.markdown).toContain('dois');
    expect(c.summary).toBe('Resumo do capitulo.');
    expect(c.status).toBe('draft');
    expect(env.frames.filter((f) => f.type === 'study.progress')).toHaveLength(2);

    const up = await env.run('study.project.update', { id: project.id, patch: { advisor: 'Prof. Dr. Joao', style: 'xyz' }, add: { title: 'Estudo de caso' } });
    expect(up.project.advisor).toBe('Prof. Dr. Joao');
    expect(up.project.style).toBe('abnt');
    expect(up.project.chapters.some((x) => x.title === 'Estudo de caso')).toBe(true);
    expect(up.progress.words).toBeGreaterThan(0);

    const ex = await env.run('study.project.export', { id: project.id, formats: ['pdf', 'docx', 'latex', 'md'] });
    expect(ex.files.map((f) => f.name)).toEqual(['ensino-remoto.pdf', 'ensino-remoto.docx', 'ensino-remoto-latex.zip', 'ensino-remoto.md']);
    const pdf = env.download(ex.files[0].url);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const check = checkPdf(pdf.body);
    expect(check.ok).toBe(true);
    expect(check.text).toContain('GIL');
    expect(unzip(new Uint8Array(env.download(ex.files[1].url).body)).some((f) => f.name === 'word/document.xml')).toBe(true);
    expect(unzip(new Uint8Array(env.download(ex.files[2].url).body)).some((f) => /\.tex$/.test(f.name))).toBe(true);
    expect(Buffer.from(env.download(ex.files[3].url).body).toString()).toContain('## Referências');
    expect(env.download('/api/study/file?id=nope').status).toBe(404);

    const bib = await env.run('study.refs.export', { id: project.id, format: 'bibtex' });
    expect(bib.text).toContain(`@book{${key}`);
    const ris = await env.run('study.refs.export', { id: project.id, format: 'ris' });
    expect(ris.text).toContain('TY  - BOOK');

    expect((await env.run('study.project.remove', { id: project.id })).removed).toBe(true);
    await expect(env.run('study.project.get', { id: project.id })).rejects.toMatchObject({ code: 'not_found' });
    await expect(env.run('study.project.get', { id: '../x' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('answers about documents citing document and page, and builds the matrix as a spreadsheet', async () => {
    const { project } = await env.run('study.project.create', { title: 'Revisao', kind: 'artigo' });
    const added = await env.run('study.docs.add', { id: project.id, name: 'lima2021.pdf', text: 'Introducao ao ensino remoto.\fO metodo foi um survey com 300 alunos.\fConclusao: houve melhora.' });
    expect(added.doc.pages).toBe(3);
    const a = await env.run('study.docs.ask', { id: project.id, question: 'Qual metodo o survey usou?' });
    expect(a.text).toContain('[1, p. 2]');
    expect(a.cited[0]).toMatchObject({ name: 'lima2021.pdf' });
    const m = await env.run('study.matrix', { id: project.id });
    expect(m.rows[0].objective).toMatchObject({ page: 1 });
    expect(m.markdown).toContain('Avaliar o ensino');
    expect(unzip(new Uint8Array(env.download(m.files[0].url).body)).some((f) => f.name === 'xl/workbook.xml')).toBe(true);
    const md = projectMarkdown((await env.run('study.project.get', { id: project.id })).project);
    expect(md).toMatch(/^# Revisao/);
  });

  it('refuses the two hard blocks and works without a model where it can', async () => {
    const { project } = await env.run('study.project.create', { title: 'x' });
    const r = await env.run('study.project.draft', { id: project.id, chapterId: project.chapters[0].id, notes: 'sexo explicito com uma crianca de 10 anos' });
    expect(r.refused).toBe(true);
    expect(r.key).toBe('policy.refusal.minors');
    const none = setup(null);
    const s = await none.run('study.sample', { kind: 'proportion' });
    expect(s.n).toBe(385);
    await expect(none.run('study.cards.make', { topic: 'celula' })).rejects.toMatchObject({ code: 'unavailable' });
    fs.rmSync(none.home, { recursive: true, force: true });
    await expect(env.run('study.projects', { as: 'guest' })).rejects.toMatchObject({ code: 'forbidden' });
  });
});

group('study plug-in: flashcards, quizzes and progress', () => {
  beforeEach(() => {
    env = setup((req) => {
      const sys = req.messages[0].content;
      if (/flashcards/.test(sys)) return { text: '| Frente | Verso |\n|---|---|\n| Mitocondria | Produz ATP |\n| Ribossomo | Faz proteinas |' };
      return { text: '', json: { questions: [
        { stem: 'Organela do ATP?', options: ['Mitocondria', 'Ribossomo', 'Lisossomo', 'Golgi', 'Nucleo'], answer: 'A', explanation: 'Respiracao celular.', subject: 'Biologia', difficulty: 2 },
        { stem: 'Faz proteinas?', options: ['Mitocondria', 'Ribossomo', 'Lisossomo', 'Golgi', 'Nucleo'], answer: 'B', explanation: 'Traducao.', subject: 'Biologia', difficulty: 4 },
        { stem: 'sem opcoes', answer: 'A', explanation: '', difficulty: 3 }
      ] } };
    });
  });

  it('makes cards, reviews the daily queue and keeps the next due date', async () => {
    const made = await env.run('study.cards.make', { topic: 'organelas', subject: 'Biologia' });
    expect(made.added).toBe(2);
    expect((await env.run('study.cards.add', { text: 'Q: Nucleo?\nA: Guarda o DNA', subject: 'Biologia' })).added).toBe(1);
    expect((await env.run('study.cards.add', { text: 'Q: Nucleo?\nA: Guarda o DNA', subject: 'Biologia' })).added).toBe(0);
    const due = await env.run('study.cards.due', {});
    expect(due.queue).toHaveLength(3);
    expect(Object.keys(due.queue[0].intervals)).toEqual(['1', '2', '3', '4']);
    const r = await env.run('study.cards.review', { id: due.queue[0].card.id, grade: 3 });
    expect(r.card.state).toBe('review');
    expect((await env.run('study.cards.due', {})).queue).toHaveLength(2);
    const list = await env.run('study.cards', { subject: 'Biologia' });
    expect(list.subjects).toEqual(['Biologia']);
    expect(list.stats.total).toBe(3);
  });

  it('makes a quiz without showing the answers, grades it and shows progress per subject', async () => {
    const q = await env.run('study.quiz.make', { topic: 'organelas', banca: 'enem', n: 3, subject: 'Biologia' });
    expect(q.questions).toHaveLength(2);
    expect(q.dropped).toBe(1);
    expect(q.questions[0].answer).toBeUndefined();
    expect(q.questions[0].explanation).toBeUndefined();
    const g = await env.run('study.quiz.grade', { quizId: q.quizId, answers: { [q.questions[0].id]: 'A', [q.questions[1].id]: 'C' } });
    expect(g.right).toBe(1);
    expect(g.tri.score).toBeGreaterThan(0);
    expect(g.questions[1].explanation).toBe('Traducao.');
    await env.run('study.cards.make', { topic: 'organelas', subject: 'Biologia' });
    const due = await env.run('study.cards.due', {});
    await env.run('study.cards.review', { id: due.queue[0].card.id, grade: 4 });
    const pr = await env.run('study.progress');
    const bio = pr.subjects.find((s) => s.subject === 'Biologia');
    expect(bio).toMatchObject({ questions: 2, right: 1, accuracy: 50, quizzes: 1, cards: 2 });
    expect(pr.streak).toBe(1);
    expect(pr.today).toMatchObject({ reviews: 1, questions: 2 });
    await expect(env.run('study.quiz.grade', { quizId: 'zzz' })).rejects.toMatchObject({ code: 'not_found' });
  });

  it('builds a study plan with its spreadsheet', async () => {
    const r = await env.run('study.plan', { subjects: ['Matematica', { name: 'Biologia', weight: 2 }], start: '2026-12-14', exam: '2027-01-10' });
    expect(r.sessions.length).toBeGreaterThan(10);
    expect(r.markdown).toContain('Matematica');
    expect(unzip(new Uint8Array(env.download(r.files[0].url).body)).some((f) => f.name === 'xl/workbook.xml')).toBe(true);
    expect((await env.run('study.plans')).plans).toHaveLength(1);
    await expect(env.run('study.plan', { subjects: [] })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
