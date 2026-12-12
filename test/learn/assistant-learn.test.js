// The assisted answer (memories, style, brief, feedback guidance, documents up front), the learn store behind the
// "What I learned about you" page (state, export, erase), the plug-in commands, and office text extraction.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLearn, cleanSettings } from '../../src/learn/index.js';
import learnPlugin from '../../src/learn/index.js';
import { officeText, extractFile } from '../../src/learn/kb.js';
import { runAssisted } from '../../src/assist/run.js';
import { zip } from '../../src/files/zip.js';

const enc = (s) => new TextEncoder().encode(s);

function scripted(answers) {
  const seen = [];
  const turn = async (messages, o = {}) => {
    seen.push(messages);
    const a = answers.shift();
    const text = typeof a === 'function' ? a(messages) : String(a ?? '');
    o.onToken?.(text);
    return { text };
  };
  turn.seen = seen;
  return turn;
}

describe('assistant', () => {
  it('stores a memory request and uses memories in the next answers', async () => {
    const learn = createLearn({ dir: null });
    const events = [];
    const turn = scripted(['Anotado.', 'Uma receita sem carne: ...']);
    await learn.assistant.answer({ turn, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'lembre que eu sou vegetariano' }], onEvent: (e) => events.push(e) });
    expect(learn.profile.list().map((m) => m.text)).toEqual(['eu sou vegetariano']);
    expect(events[0]).toMatchObject({ type: 'memory', op: 'add', text: 'eu sou vegetariano' });
    await learn.assistant.answer({ turn, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Qual uma boa receita para o jantar de hoje com o que eu tenho em casa?' }] });
    expect(turn.seen[1][0].content).toContain('eu sou vegetariano');
  });

  it('expands a sloppy request into a brief, or returns the one question', async () => {
    const learn = createLearn({ dir: null });
    const brief = JSON.stringify({ request: 'faça um trabalho de biologia sobre a célula para amanhã', goal: 'trabalho escolar', audience: 'professor', format: 'texto com introdução', length: '2 páginas', style: 'formal', constraints: ['entregar amanhã'], question: null });
    const turn = scripted([brief, 'A célula é...']);
    const events = [];
    const r = await learn.assistant.answer({ turn, messages: [{ role: 'user', content: 'faz um trab de bio sobre celula pra amanha' }], onEvent: (e) => events.push(e) });
    expect(r.brief).toMatchObject({ goal: 'trabalho escolar', length: '2 páginas' });
    expect(r.text).toBe('A célula é...');
    expect(turn.seen[1][0].content).toContain('Goal: trabalho escolar');
    expect(events.filter((e) => e.type === 'brief').map((e) => e.phase)).toEqual(['start', 'done']);

    const ask = scripted([JSON.stringify({ request: 'traduza isto', goal: 'tradução', question: 'Qual texto devo traduzir' })]);
    const q = await learn.assistant.answer({ turn: ask, messages: [{ role: 'user', content: 'traduz pra mim pfv' }] });
    expect(q).toMatchObject({ clarify: true, text: 'Qual texto devo traduzir?' });
    expect(ask.seen).toHaveLength(1);
  });

  it('gives similar feedback and matching documents to the answer, and the brief can be turned off', async () => {
    const learn = createLearn({ dir: null });
    learn.setSettings({ brief: false });
    learn.feedback.record({ prompt: 'email para o professor pedindo prazo', answer: 'Prezado...', edited: 'Oi professor, posso entregar sexta?' });
    learn.kb.addText({ name: 'Contrato.txt', text: 'O aluguel do apartamento vence todo dia 5 de cada mes, com multa de 2 por cento.' });
    const turn = scripted(['Vence no dia 5 [1].']);
    const r = await learn.assistant.answer({ turn, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'quando vence o aluguel do apartamento?' }] });
    expect(r.sources[0]).toMatchObject({ kind: 'doc', doc: 'Contrato.txt' });
    expect(turn.seen[0][0].content).toContain('Contrato.txt');
    const turn2 = scripted(['Oi professor...']);
    const r2 = await learn.assistant.answer({ turn: turn2, messages: [{ role: 'user', content: 'escreve um email pro professor pedindo prazo' }] });
    expect(r2.brief).toBeNull();
    expect(r2.examples).toHaveLength(1);
    expect(turn2.seen[0][0].content).toContain('Oi professor, posso entregar sexta?');
  });
});

describe('writing style in answers', () => {
  it('cleans the stream and the final text, adds the rule, and follows the emoji and style settings', async () => {
    const learn = createLearn({ dir: null });
    learn.setSettings({ brief: false });
    let shown = '';
    const turn = scripted(['Claro! A mitocondria \u2014 a usina da celula \u2014 produz energia \u{1f389}.']);
    const r = await learn.assistant.answer({ turn, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'o que a mitocondria faz' }], onToken: (t) => { shown += t; } });
    expect(r.text).toBe('A mitocondria, a usina da celula, produz energia.');
    expect(shown).toBe(r.text);
    expect(turn.seen[0][0].content).toMatch(/Never use the em dash/);
    learn.setSettings({ emoji: true });
    const r2 = await learn.assistant.answer({ turn: scripted(['Pronto \u{1f389}']), messages: [{ role: 'user', content: 'ok' }] });
    expect(r2.text).toBe('Pronto \u{1f389}');
    learn.setSettings({ humanize: false });
    const raw = 'Claro! A \u2014 B';
    const t3 = scripted([raw]);
    const r3 = await learn.assistant.answer({ turn: t3, messages: [{ role: 'user', content: 'x' }] });
    expect(r3.text).toBe(raw);
    expect(t3.seen[0][0]?.content || '').not.toMatch(/em dash/);
  });
});

describe('runAssisted with sources found up front', () => {
  it('numbers them first and puts them in the system prompt', async () => {
    const turn = scripted(['Resposta [1].']);
    const r = await runAssisted({ turn, plan: {}, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'q' }], sources: [{ kind: 'doc', doc: 'A.pdf', page: 2, text: 'trecho' }] });
    expect(turn.seen[0][0].content).toContain('[1] A.pdf, page 2');
    expect(r.sources[0]).toMatchObject({ doc: 'A.pdf', page: 2 });
  });
});

describe('learn store', () => {
  it('shows, exports and erases everything it learned, and persists settings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-learn-'));
    const learn = createLearn({ dir });
    learn.profile.add({ text: 'Moro em Recife' });
    learn.profile.setStyle({ length: 'short' });
    learn.feedback.record({ prompt: 'p', answer: 'a', rating: 1 });
    learn.kb.addText({ name: 'Notas', text: 'Fotossintese acontece nos cloroplastos.', kind: 'note' });
    learn.setSettings({ web: 'off', searxUrl: 'https://searx.example' });
    const s = learn.state();
    expect(s.memories).toHaveLength(1);
    expect(s.style.length).toBe('short');
    expect(s.feedback).toHaveLength(1);
    expect(s.kb[0]).toMatchObject({ name: 'Notas' });
    const ex = learn.exportAll();
    expect(ex).toMatchObject({ app: 'hivedesk', kind: 'learned', memories: [expect.objectContaining({ text: 'Moro em Recife' })] });
    expect(ex.knowledge[0].chunks[0].text).toContain('cloroplastos');
    expect(createLearn({ dir }).settings()).toMatchObject({ web: 'off', searxUrl: 'https://searx.example' });
    learn.erase('memory');
    expect(learn.state().memories).toHaveLength(0);
    expect(learn.state().feedback).toHaveLength(1);
    learn.erase();
    const e = learn.state();
    expect([e.feedback.length, e.kb.length, e.style.length]).toEqual([0, 0, 'auto']);
    expect(() => learn.erase('nope')).toThrow();
    expect(() => cleanSettings({ web: 'sometimes' })).toThrow();
    expect(() => cleanSettings({ searxUrl: 'ftp://x' })).toThrow();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('registers commands for the person at this computer only', async () => {
    const cmds = new Map();
    const routes = [];
    const live = [];
    const learn = learnPlugin({ bus: { live: (t, d) => live.push(t) }, server: { command: (t, fn) => cmds.set(t, fn), route: (m, p) => routes.push(`${m} ${p}`) }, config: {} });
    expect(learn.assistant).toBeTruthy();
    for (const c of ['learn.state', 'learn.settings', 'learn.memory.add', 'learn.memory.update', 'learn.memory.remove', 'learn.style.set', 'learn.feedback', 'learn.kb.add', 'learn.kb.chat', 'learn.export', 'learn.erase', 'learn.lora', 'learn.adapter.rollback']) expect(cmds.has(c)).toBe(true);
    expect(routes).toEqual(['POST /api/learn/kb/file', 'POST /api/chat/extract']);
    const m = await cmds.get('learn.memory.add')({ text: 'Prefiro respostas curtas' }, null, { origin: { kind: 'user' } });
    expect(m.text).toBe('Prefiro respostas curtas');
    expect(live).toContain('learn.changed');
    await expect(cmds.get('learn.state')({}, null, { origin: { kind: 'peer' } })).rejects.toMatchObject({ code: 'forbidden' });
    const chat = await cmds.get('learn.kb.chat')({ chatId: 'c1', title: 'Bio', messages: [{ role: 'user', content: 'mitocondria produz energia' }] }, null, {});
    expect(chat.on).toBe(true);
    expect((await cmds.get('learn.kb.chats')({}, null, {})).chats).toEqual(['c1']);
  });
});

describe('office text', () => {
  it('reads slides with notes and sheets with shared strings as pages', async () => {
    const pptx = zip([
      { name: 'ppt/slides/slide2.xml', data: enc('<p:sld><a:p><a:r><a:t>Segundo</a:t></a:r></a:p></p:sld>') },
      { name: 'ppt/slides/slide1.xml', data: enc('<p:sld><a:p><a:r><a:t>Titulo &amp; tema</a:t></a:r></a:p><a:p><a:r><a:t>Linha</a:t></a:r></a:p></p:sld>') },
      { name: 'ppt/notesSlides/notesSlide1.xml', data: enc('<a:t>Falar devagar</a:t>') }
    ]);
    const p = officeText('.pptx', Buffer.from(pptx));
    expect(p.pages).toBe(2);
    expect(p.text).toBe('[page 1]\nTitulo & tema\nLinha\nNotes: Falar devagar\n[page 2]\nSegundo');
    const xlsx = zip([
      { name: 'xl/sharedStrings.xml', data: enc('<sst><si><t>Nome</t></si><si><t>Nota</t></si></sst>') },
      { name: 'xl/worksheets/sheet1.xml', data: enc('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Ana</t></is></c><c r="B2"><v>9.5</v></c></row></sheetData></worksheet>') }
    ]);
    expect(officeText('.xlsx', Buffer.from(xlsx)).text).toBe('[page 1]\nNome\tNota\nAna\t9.5');
    const odt = zip([{ name: 'content.xml', data: enc('<office:text><text:h>Capa</text:h><text:p>Um<text:s/>dois</text:p></office:text>') }]);
    expect((await extractFile('a.odt', Buffer.from(odt))).text).toBe('Capa\nUm dois');
    expect((await extractFile('bad.pptx', Buffer.from('not a zip'))).error).toBeTruthy();
  });
});
