// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { itemStore } from '../../src/wow/common.js';
import { createCourses, parts, rulesModule, rulesReview, cleanModule, cleanReview, courseMarkdown } from '../../src/wow/course.js';
import { parseSketch, buildApp, createSketch, crewRequest } from '../../src/wow/sketch.js';
import { cleanExplain, createCamera } from '../../src/wow/camera.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wow-'));
const LESSON = [
  'Hoje vamos estudar a fotossíntese nas plantas verdes.',
  'A fotossíntese acontece nos cloroplastos das folhas.',
  'A clorofila captura a energia da luz do sol.',
  'A planta usa água e gás carbônico para produzir glicose.',
  'O oxigênio é liberado para o ambiente durante a fotossíntese.',
  'A glicose é usada pela planta como fonte de energia na respiração celular.'
];

describe('video lesson to course', () => {
  it('cuts a transcript, builds modules and review by rules from real sentences', () => {
    const ps = parts(LESSON.map((text) => ({ text })), 150);
    expect(ps.length).toBeGreaterThan(1);
    const m = rulesModule(ps.join(' '), 0);
    expect(m.points.length).toBeGreaterThan(0);
    for (const p of m.points) expect(LESSON.join(' ')).toContain(p);
    const r = rulesReview(LESSON.join(' '));
    expect(r.flashcards.length).toBeGreaterThan(1);
    for (const f of r.flashcards) expect(f.front).toContain('_____');
    for (const q of r.quiz) { expect(q.options.length).toBe(4); expect(q.question).toContain('_____'); expect(LESSON.join(' ')).toContain(q.question.replace('_____', q.options[q.answer])); }
  });
  it('keeps a model module only when it talks about the lesson; fixes quiz answers', () => {
    expect(cleanModule({ title: 'x', summary: 'Dragons and castles in the old kingdom of the north.', points: [], exercises: [] }, LESSON.join(' '))).toBeNull();
    const m = cleanModule({ title: 'Fotossíntese', summary: 'A fotossíntese acontece nos cloroplastos e produz glicose e oxigênio.', points: ['Clorofila'], exercises: [{ question: 'Onde?', answer: 'Cloroplastos' }] }, LESSON.join(' '));
    expect(m.by).toBe('model');
    const r = cleanReview({ flashcards: [{ front: 'a', back: 'b' }], quiz: [{ question: 'q', options: ['x', 'y'], answer: 'y' }, { question: 'bad', options: ['x'], answer: 0 }] });
    expect(r.quiz).toEqual([{ question: 'q', options: ['x', 'y'], answer: 1, why: '' }]);
    expect(courseMarkdown({ title: 'T', modules: [m], flashcards: r.flashcards, quiz: r.quiz })).toMatch(/## Final quiz[\s\S]*b\) y/);
  });
  it('runs the notes pipeline, then writes the course with the model', async () => {
    const home = tmp();
    const noteId = 'nt_abc1234';
    const nf = path.join(home, 'notes', noteId, 'note.json');
    fs.mkdirSync(path.dirname(nf), { recursive: true });
    fs.writeFileSync(nf, JSON.stringify({ id: noteId, title: 'Aula', state: 'new', lang: 'pt-BR', source: { kind: 'file' }, transcript: [] }));
    const calls = [];
    const run = async (type, d) => {
      calls.push(type);
      if (type === 'notes.process') setTimeout(() => fs.writeFileSync(nf, JSON.stringify({ id: noteId, title: 'Aula de biologia', state: 'done', lang: 'pt-BR', duration: 60, transcript: LESSON.map((text, i) => ({ t0: i * 5, t1: i * 5 + 4, text })) })), 20);
      return { started: true };
    };
    const ask = async ({ messages }) => (/course module/.test(messages[0].content)
      ? { text: JSON.stringify({ title: 'Fotossíntese', summary: 'A fotossíntese acontece nos cloroplastos, usa luz, água e gás carbônico e produz glicose e oxigênio.', points: ['Cloroplastos', 'Clorofila'], exercises: [{ question: 'O que a clorofila captura?', answer: 'A energia da luz' }] }) }
      : { text: JSON.stringify({ flashcards: [{ front: 'Onde acontece a fotossíntese?', back: 'Nos cloroplastos' }, { front: 'O que é liberado?', back: 'Oxigênio' }, { front: 'Que açúcar é feito?', back: 'Glicose' }], quiz: [{ question: 'O que a planta libera?', options: ['Oxigênio', 'Ferro', 'Sal', 'Areia'], answer: 0, why: 'Durante a fotossíntese' }, { question: 'Onde?', options: ['Raiz', 'Cloroplasto'], answer: 1 }, { question: 'Fonte de energia?', options: ['Glicose', 'Pedra'], answer: 0 }] }) });
    const store = itemStore(home, 'courses', 'co');
    const c = createCourses({ store, home, run, ask, pollMs: 5 });
    const { id } = await c.make({ noteId, lang: 'pt-BR' });
    while (!['done', 'error'].includes(store.get(id).state)) await new Promise((r) => setTimeout(r, 5));
    const course = store.get(id);
    expect(course.error).toBeNull();
    expect(calls).toContain('notes.process');
    expect(course.title).toBe('Aula de biologia');
    expect(course.modules[0].by).toBe('model');
    expect(course.quiz.length).toBe(3);
    expect(course.flashcards.length).toBe(3);
    expect(course.by).toEqual({ modules: 'model', review: 'model' });
  });
  it('refuses a link to a web page and non http links', async () => {
    const home = tmp();
    const store = itemStore(home, 'courses', 'co');
    const run = async (type) => { if (type === 'notes.create') { const id = 'nt_link1234'; fs.mkdirSync(path.join(home, 'notes', id), { recursive: true }); fs.writeFileSync(path.join(home, 'notes', id, 'note.json'), JSON.stringify({ id, state: 'new', transcript: [] })); return { id }; } return {}; };
    const fetchImpl = async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    const c = createCourses({ store, home, run, ask: null, fetchImpl, pollMs: 5 });
    await expect(c.make({ url: 'file:///etc/passwd' })).rejects.toThrow(/http/);
    const { id } = await c.make({ url: 'https://example.org/aula' });
    while (store.get(id).state !== 'error') await new Promise((r) => setTimeout(r, 5));
    expect(store.get(id).error.code).toBe('not_media');
  });
});

describe('sketch to app', () => {
  it('reads parts from JSON or from plain words', () => {
    expect(parseSketch('{"title":"Lista","parts":[{"kind":"input","text":"Tarefa"},{"kind":"button","text":"Adicionar"},{"kind":"list","text":"Tarefas","items":["Pão"]}]}').parts.length).toBe(3);
    const w = parseSketch('The sketch shows a title "Shopping".\n- A text field for the item\n- A button "Add"\n- A list of items');
    expect(w.parts.map((p) => p.kind)).toEqual(['heading', 'input', 'button', 'list']);
    expect(parseSketch('I see a cat sleeping on a sofa.')).toBeNull();
  });
  it('builds a working app: the field adds to the list, entries are kept', async () => {
    const app = buildApp({ title: 'Compras', parts: [{ kind: 'heading', text: 'Compras', items: [] }, { kind: 'input', text: 'Item', items: [] }, { kind: 'button', text: 'Adicionar', items: [] }, { kind: 'list', text: 'Lista', items: ['Pão'] }, { kind: 'checkbox', text: 'Feito', items: [] }] }, { lang: 'pt-BR', labels: { remove: 'Remover' } });
    document.documentElement.innerHTML = app.files['index.html'].replace(/<script[\s\S]*<\/script>/, '').replace(/<link[^>]*>/, '').replace(/<!doctype html>/i, '');
    localStorage.clear();
    new Function(app.files['app.js'])();
    const ul = document.querySelector('[data-list]');
    expect(ul.querySelectorAll('li').length).toBe(1);
    document.querySelector('[data-field]').value = 'Leite';
    document.querySelector('[data-action]').click();
    expect([...ul.querySelectorAll('li span')].map((s) => s.textContent)).toEqual(['Pão', 'Leite']);
    expect(JSON.parse(localStorage.getItem('sketch-app:compras'))[ul.id].length).toBe(2);
    expect(crewRequest('sketch-apps/compras', { parts: [{ kind: 'button', text: 'Add', items: [] }] })).toMatch(/sketch-apps\/compras/);
  });
  it('asks the vision model, writes the files and starts the crew', async () => {
    const ws = tmp();
    const vision = { status: () => ({ ready: true, model: { id: 'tiny' } }), ask: async () => ({ text: '{"title":"Todo","parts":[{"kind":"input","text":"Task"},{"kind":"button","text":"Add"},{"kind":"list","text":"Tasks"}]}' }) };
    const jobs = [];
    const s = createSketch({ vision, workspace: ws, run: async (t, d) => { jobs.push([t, d]); return { jobId: 'job1' }; }, check: () => ({ blocked: false }) });
    const r = await s.read({ image: 'data:image/png;base64,AAAA' });
    const b = await s.build({ spec: r.spec });
    expect(b.files).toEqual(['sketch-apps/todo/index.html', 'sketch-apps/todo/style.css', 'sketch-apps/todo/app.js']);
    expect(fs.readFileSync(path.join(ws, b.entry), 'utf8')).toContain('data-list');
    expect(jobs[0][0]).toBe('job.create');
    expect(b.jobId).toBe('job1');
    await expect(createSketch({ vision: { status: () => ({ ready: false, download: { size: '280 MB' } }) } }).read({ image: 'data:image/png;base64,AA' })).rejects.toMatchObject({ code: 'needs_install' });
    await expect(createSketch({ vision: { ...vision, ask: async () => ({ text: 'A photo of a dog.' }) } }).read({ image: 'data:image/png;base64,AA' })).rejects.toMatchObject({ code: 'unreadable' });
  });
});

describe('camera that explains', () => {
  it('keeps labels inside the picture and plain words when there is no JSON', () => {
    const e = cleanExplain('{"title":"Stop sign","summary":"A red sign that tells drivers to stop.","labels":[{"x":1200,"y":-5,"text":"Sign"},{"x":"a","y":1,"text":"bad"}],"steps":["Stop fully"]}');
    expect(e.labels).toEqual([{ x: 1000, y: 0, text: 'Sign' }]);
    expect(cleanExplain('This is a plant with green leaves.').summary).toMatch(/plant/);
    expect(cleanExplain('')).toBeNull();
  });
  it('sends the frame to the vision model', async () => {
    let asked = null;
    const cam = createCamera({ vision: { status: () => ({ ready: true, model: { id: 'm' } }), ask: async (q) => { asked = q; return { text: '{"title":"Leaf","summary":"A green leaf.","labels":[{"x":500,"y":500,"text":"Vein"}],"steps":[]}' }; } }, check: () => ({ blocked: false }) });
    const r = await cam.explain({ image: 'data:image/jpeg;base64,AAAA', question: 'What plant?', lang: 'en' });
    expect(r.summary).toBe('A green leaf.');
    expect(asked.images).toEqual(['data:image/jpeg;base64,AAAA']);
    expect(asked.prompt).toContain('What plant?');
    await expect(cam.explain({ image: 'nope' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
