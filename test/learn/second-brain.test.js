// The second brain: off until turned on, then a timeline of what was studied (flashcards, reviews, quizzes,
// projects from the study store), read (knowledge base files, offline articles) and chatted (only opted-in chats),
// questions in plain words with a time range, the topic graph, export to Markdown and JSON, and erase.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe as group, it, expect, beforeEach, afterEach } from 'vitest';
import { parseQuestion, topicsOf, createTimeline } from '../../src/learn/timeline.js';
import { createSecondBrain } from '../../src/learn/second-brain.js';
import secondBrainPlugin from '../../src/learn/second-brain.js';
import { createStudyStore } from '../../src/study/store.js';
import { newCard } from '../../src/study/srs.js';
import { createKb } from '../../src/learn/kb.js';

const NOW = new Date(2026, 11, 12, 15, 0, 0).getTime(); // 12 Dec 2026, local time
const at = (y, m, d) => new Date(y, m - 1, d, 10, 0, 0).getTime();

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

group('questions in plain words', () => {
  it('reads the time range, the kind and the subject', () => {
    const q = parseQuestion('o que eu estudei de bioquímica mês passado?', NOW);
    expect(q.kind).toBe('study');
    expect(q.range).toBe('last_month');
    expect(new Date(q.from).getMonth()).toBe(10);
    expect(new Date(q.to).getMonth()).toBe(11);
    expect(q.words).toBe('bioquimica');
    expect(parseQuestion('what did I read about cells last week?', NOW)).toMatchObject({ kind: 'read', range: 'last_week', words: 'cells' });
    expect(parseQuestion('o que eu li hoje', NOW)).toMatchObject({ kind: 'read', range: 'today', words: '' });
    expect(parseQuestion('estudei genética nos últimos 10 dias', NOW)).toMatchObject({ kind: 'study', range: 'days:10' });
    expect(parseQuestion('o que eu estudei em março', NOW).range).toBe('month:2026-03');
    expect(parseQuestion('conversas sobre direito este ano', NOW)).toMatchObject({ kind: 'chat', range: 'this_year', words: 'direito' });
    expect(topicsOf('Ciclo de Krebs', 'O ciclo de Krebs acontece na mitocôndria. Mitocôndria produz energia.', ['Bioquímica'])).toEqual(['bioquimica', 'ciclo', 'krebs', 'mitocondria']);
  });
});

group('second brain', () => {
  it('stays off, then gathers study, reading and opted-in chats into a searchable timeline', () => {
    const study = createStudyStore(home);
    study.cards.save([
      newCard({ front: 'Enzimas do ciclo de Krebs', back: '...', subject: 'Bioquímica' }, at(2026, 11, 5)),
      newCard({ front: 'Glicólise: saldo de ATP', back: '2', subject: 'Bioquímica' }, at(2026, 11, 5)),
      newCard({ front: 'Artigo 5 da Constituição', back: '...', subject: 'Direito' }, at(2026, 12, 10))
    ]);
    study.reviews.save([{ card: 'x', subject: 'Bioquímica', grade: 3, at: at(2026, 11, 20) }]);
    study.results.save([{ at: at(2026, 10, 2), topic: 'genetica', banca: 'enem', total: 10, right: 7, percent: 70, bySubject: { genetica: { total: 10, right: 7 } } }]);
    const kb = createKb({ now: () => NOW });
    kb.addText({ name: 'Apostila de bioquímica.pdf', text: 'Metabolismo de carboidratos, glicólise e ciclo de Krebs.', kind: 'file' });
    kb.addChat({ chatId: 'c1', title: 'Dúvida sobre proteínas', messages: [{ role: 'user', content: 'O que são proteínas?' }, { role: 'assistant', content: 'Proteínas são cadeias de aminoácidos.' }] });
    const b = createSecondBrain({ home, kb, now: () => NOW });

    expect(b.state().stats.entries).toBe(0); // off by default: nothing gathered
    expect(() => b.add({ title: 'x' })).toThrow(/off/);
    expect(b.timeline.settings().enabled).toBe(false);

    b.settings({ enabled: true });
    const st = b.state();
    expect(st.stats.byKind).toMatchObject({ study: 4, read: 1, chat: 1 });
    expect(st.topics.map((x) => x.topic)).toContain('bioquimica');

    const r = b.search({ query: 'o que eu estudei de bioquímica mês passado?' });
    expect(r.question.range).toBe('last_month');
    expect(r.hits.map((e) => e.title)).toEqual(expect.arrayContaining(['Flashcards: Bioquímica (2)', 'Review: Bioquímica (1)']));
    expect(r.hits.every((e) => e.kind === 'study' && e.at >= at(2026, 11, 1) && e.at < at(2026, 12, 1))).toBe(true);
    expect(b.search({ query: 'o que eu estudei de direito este mês' }).hits[0].title).toBe('Flashcards: Direito (1)');
    expect(b.search({ query: 'proteínas' }).hits[0].kind).toBe('chat');

    // a chat stops being gathered when chats are off; a removed entry does not come back
    b.settings({ chats: false });
    const chat = b.list({ kind: 'chat' }).entries[0];
    expect(b.remove({ id: chat.id }).removed).toBe(true);
    b.settings({ chats: true });
    expect(b.list({ kind: 'chat' }).total).toBe(0);

    const g = b.graph({});
    expect(g.nodes.find((n) => n.id === 'bioquimica').count).toBeGreaterThanOrEqual(3);
    expect(g.edges.length).toBeGreaterThan(0);
  });

  it('keeps notes and offline articles, exports Markdown and JSON, erases a range or everything, and persists', () => {
    const b = createSecondBrain({ home, kb: null, study: null, now: () => NOW });
    b.settings({ enabled: true });
    const { entry } = b.add({ title: 'Resumo de fotossíntese', text: 'Fase clara e fase escura (ciclo de Calvin).', topics: ['Biologia'] });
    expect(entry.topics[0]).toBe('biologia');
    b.recordRead({ pack: 'wikipedia_pt', packTitle: 'Wikipédia', url: 'Clorofila', title: 'Clorofila', text: 'Pigmento verde das plantas.' });
    expect(b.search({ query: 'o que eu li sobre clorofila' }).hits[0].title).toBe('Clorofila (Wikipédia)');
    expect(b.search({ query: 'calvin' }).hits[0].id).toBe(entry.id);

    const md = b.export({ format: 'md' });
    expect(md.name).toBe('second-brain-2026-12-12.md');
    expect(md.text).toMatch(/^# Second brain/);
    expect(md.text).toMatch(/### Note: Resumo de fotoss.ntese/);
    const js = JSON.parse(b.export({ format: 'json' }).text);
    expect(js.entries).toHaveLength(2);
    expect(js.entries[0].at).toMatch(/^2026-12-12T/);

    // persisted on disk, and erased
    const again = createSecondBrain({ home, kb: null, study: null, now: () => NOW });
    expect(again.list().total).toBe(2);
    expect(again.erase({ kind: 'read' }).erased).toBe(1);
    expect(again.erase({ all: true }).erased).toBe(1);
    expect(again.list().total).toBe(0);
    expect(fs.existsSync(path.join(home, 'learn', 'timeline.json'))).toBe(true);
  });

  it('serves brain.* to the person at this computer and a chat tool when there is something to search', async () => {
    const cmds = new Map();
    const frames = [];
    const b = secondBrainPlugin({ bus: { live: (type) => frames.push(type) }, server: { command: (n, fn) => cmds.set(n, fn) }, config: { home } });
    const run = (n, d = {}, origin = { kind: 'user' }) => cmds.get(n)(d, null, { origin });
    expect(b.chatToolset().list()).toEqual([]);
    await run('brain.settings', { enabled: true });
    await run('brain.add', { title: 'Mitose e meiose', text: 'Divisão celular.' });
    expect(frames).toContain('brain.changed');
    const s = await run('brain.search', { query: 'meiose' });
    expect(s.hits[0].title).toBe('Mitose e meiose');
    const tool = b.chatToolset();
    expect(tool.list()[0].name).toBe('my_timeline');
    const r = await tool.run({ tool: 'my_timeline', args: { question: 'o que eu estudei sobre mitose?' } });
    expect(r.sources[0].doc).toMatch(/^Timeline 20\d\d-\d\d-\d\d: Mitose e meiose$/);
    await expect(run('brain.state', {}, { kind: 'remote' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(createTimeline().settings().enabled).toBe(false);
  });
});
