// The chat's power features on the engine side: reminders (when a sentence asks for, the next run, firing with
// the model's answer), deep research (plan, sources from the files, cited report) and the assistant and project
// context a chat turn gets.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseWhen, nextRun, stripWhen, wantsAnswer, createReminders } from '../../src/chat/reminders.js';
import { parsePlan, collect, runResearch, filesSource, sourcesList } from '../../src/chat/research.js';
import chatPowerPlugin, { recentNotes } from '../../src/chat/power.js';
import { createChat, joinExtra } from '../../src/chat/index.js';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { createFakeBrain } from '../../src/brain/fake.js';

const NOW = new Date(2026, 11, 12, 10, 0, 0).getTime();
const at = (d) => new Date(d);

describe('reminders: when', () => {
  it('reads every day at a time in several languages', () => {
    expect(parseWhen('todo dia às 8h me manda um resumo das minhas anotações', NOW)).toEqual({ kind: 'daily', hour: 8, minute: 0 });
    expect(parseWhen('todos os dias as 7:30 lembrar do remedio', NOW)).toEqual({ kind: 'daily', hour: 7, minute: 30 });
    expect(parseWhen('every day at 9 pm send me a plan', NOW)).toEqual({ kind: 'daily', hour: 21, minute: 0 });
    expect(parseWhen('cada dia a las 6h', NOW)).toEqual({ kind: 'daily', hour: 6, minute: 0 });
  });
  it('reads a delay and a time today or tomorrow', () => {
    expect(parseWhen('me lembra em 10 minutos de beber água', NOW)).toEqual({ kind: 'once', at: NOW + 600_000 });
    expect(parseWhen('remind me in 30 seconds', NOW)).toEqual({ kind: 'once', at: NOW + 30_000 });
    const t = parseWhen('amanhã às 9h prova', NOW);
    expect(at(t.at).getDate()).toBe(13);
    expect(at(t.at).getHours()).toBe(9);
    const past = parseWhen('at 8:15 call mom', NOW);
    expect(at(past.at).getDate()).toBe(13);
    const later = parseWhen('às 15h30 reunião', NOW);
    expect([at(later.at).getDate(), at(later.at).getHours(), at(later.at).getMinutes()]).toEqual([12, 15, 30]);
    expect(parseWhen('quanto é 2 mais 2', NOW)).toBeNull();
  });
  it('gives the next run and the words without the time', () => {
    expect(nextRun({ kind: 'daily', hour: 8, minute: 0 }, NOW)).toBe(new Date(2026, 11, 13, 8, 0).getTime());
    expect(nextRun({ kind: 'daily', hour: 11, minute: 0 }, NOW)).toBe(new Date(2026, 11, 12, 11, 0).getTime());
    expect(nextRun({ kind: 'once', at: 5 }, NOW, 1)).toBeNull();
    expect(stripWhen('todo dia às 8h me manda um resumo das minhas anotações')).toBe('me manda um resumo das minhas anotações');
    expect(stripWhen('me lembra em 10 minutos de beber água')).toBe('beber água');
    expect(wantsAnswer('me manda um resumo das minhas anotações')).toBe(true);
    expect(wantsAnswer('beber água')).toBe(false);
  });
});

describe('reminders: engine', () => {
  it('fires a due reminder with the model answer, once, and keeps a daily one for the next day', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-rem-'));
    let clock = NOW;
    const frames = [];
    const r = createReminders({ home, now: () => clock, tickMs: 3_600_000, live: (t, d) => frames.push({ t, d }), run: async (rem) => `RESUMO de ${rem.prompt}` });
    const once = r.add({ text: 'me lembra em 1 minuto de beber água' });
    const daily = r.add({ text: 'todo dia às 8h me manda um resumo das minhas anotações', convId: 'c1' });
    expect(once.ask).toBe(false);
    expect(daily.ask).toBe(true);
    await r.tick();
    expect(frames.filter((f) => f.t === 'reminder.fired')).toHaveLength(0);
    clock = NOW + 61_000;
    await r.tick();
    let fired = frames.filter((f) => f.t === 'reminder.fired');
    expect(fired).toHaveLength(1);
    expect(fired[0].d.text).toBe('beber água');
    await r.tick();
    expect(frames.filter((f) => f.t === 'reminder.fired')).toHaveLength(1);
    clock = new Date(2026, 11, 13, 8, 0, 5).getTime();
    await r.tick();
    fired = frames.filter((f) => f.t === 'reminder.fired');
    expect(fired[1].d).toMatchObject({ convId: 'c1', ask: true });
    expect(fired[1].d.text).toMatch(/^RESUMO de/);
    const d2 = r.list().find((x) => x.id === daily.id);
    expect(d2.next).toBe(new Date(2026, 11, 14, 8, 0).getTime());
    expect(r.list().find((x) => x.id === once.id).enabled).toBe(false);
    // saved: a new engine reads the same list
    r.close();
    const again = createReminders({ home, now: () => clock, tickMs: 3_600_000 });
    expect(again.list()).toHaveLength(2);
    expect(again.remove(once.id)).toBe(true);
    again.close();
    expect(() => r.add({ text: 'sem horario nenhum' })).toThrow(/When/);
  });

  it('plug-in commands: parse, add, run now, list and the notes a reminder reads', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-pow-'));
    fs.mkdirSync(path.join(home, 'notes', 'n1'), { recursive: true });
    fs.writeFileSync(path.join(home, 'notes', 'n1', 'note.json'), JSON.stringify({ title: 'Aula de biologia', created: 1, notes: { summary: 'Fotossintese usa luz.' } }));
    expect(recentNotes(home)).toContain('Fotossintese usa luz.');
    const cmds = new Map();
    const frames = [];
    const sent = [];
    const plug = chatPowerPlugin({
      bus: { live: (t, d) => frames.push({ t, d }) }, scheduler: { hasBrain: true }, server: { command: (t, fn) => cmds.set(t, fn) }, config: { home },
      chat: { send: async (d) => { sent.push(d); return { text: 'Seu resumo: fotossintese.' }; } }
    });
    const run = (t, d, kind = 'user') => cmds.get(t)(d, null, { origin: { kind } });
    expect((await run('reminders.parse', { text: 'todo dia às 8h me manda um resumo das minhas anotações' })).when).toEqual({ kind: 'daily', hour: 8, minute: 0 });
    const { reminder } = await run('reminders.add', { text: 'todo dia às 8h me manda um resumo das minhas anotações' });
    const { fired } = await run('reminders.run', { id: reminder.id });
    expect(fired.text).toBe('Seu resumo: fotossintese.');
    expect(sent[0].messages[0].content).toContain('Fotossintese usa luz.');
    expect(frames.some((f) => f.t === 'reminder.fired')).toBe(true);
    expect((await run('reminders.list', {})).reminders[0].enabled).toBe(true);
    await expect(run('reminders.list', {}, 'peer')).rejects.toMatchObject({ code: 'forbidden' });
    plug.close();
  });
});

describe('deep research', () => {
  it('parses the plan lines', () => {
    expect(parsePlan('1. O que é fotossíntese?\n2. Onde ocorre a fotossíntese?\n- O que é fotossíntese?', 'q')).toEqual(['O que é fotossíntese?', 'Onde ocorre a fotossíntese?']);
    expect(parsePlan('', 'Pergunta original')).toEqual(['Pergunta original']);
  });
  it('numbers sources once and lists them', () => {
    const s = collect([{ title: 'a', text: 'x' }, { title: 'a', text: 'x' }, { title: 'b', text: 'y', url: 'https://b' }]);
    expect(s.map((x) => x.n)).toEqual([1, 2]);
    expect(sourcesList(s, 'Fontes')).toContain('2. b - https://b');
  });
  it('plans, searches the files and the encyclopedia, reports each step and writes a cited report', async () => {
    const steps = [];
    const asks = [];
    const ask = async ({ messages, onToken }) => {
      asks.push(messages);
      if (asks.length === 1) return { text: 'Onde ocorre a fotossíntese?\nQual o papel da clorofila?' };
      const text = 'A fotossíntese ocorre nos cloroplastos [1]. A clorofila absorve luz [2].';
      onToken?.(text);
      return { text };
    };
    const files = filesSource([{ name: 'aula.txt', text: 'A fotossíntese ocorre nos cloroplastos das folhas.' }]);
    const wiki = { id: 'wiki', search: async () => [{ title: 'Clorofila (Wikipedia)', text: 'A clorofila é o pigmento que absorve luz.' }] };
    let streamed = '';
    const r = await runResearch({ question: 'Como funciona a fotossíntese?', lang: 'pt-BR', ask, sources: [files, wiki, null], onStep: (s) => steps.push(s), onToken: (t) => { streamed += t; }, heading: 'Fontes' });
    expect(r.questions[0]).toBe('Como funciona a fotossíntese?');
    expect(r.questions).toContain('Qual o papel da clorofila?');
    expect(r.sources.map((s) => s.title)).toEqual(expect.arrayContaining(['aula.txt', 'Clorofila (Wikipedia)']));
    expect(r.text).toContain('## Fontes');
    expect(r.text).toContain('[1]');
    expect(streamed).toBe(r.text);
    expect(steps.map((s) => s.phase)).toEqual(expect.arrayContaining(['plan', 'search', 'found', 'read', 'write', 'done']));
    expect(asks[1][1].content).toContain('cloroplastos');
    await expect(runResearch({ question: ' ', ask })).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('assistant and project context in a chat turn', () => {
  it('joins the extra system text and caps the project part', () => {
    expect(joinExtra(undefined, undefined, '')).toBeUndefined();
    const s = joinExtra('KIT', 'AGENT', 'x'.repeat(50_000), 2048);
    expect(s.startsWith('KIT\n\nAGENT\n\nContext of the project')).toBe(true);
    expect(s.length).toBeLessThan(4000);
  });
  it('sends the assistant instructions and knowledge to the model and returns the cited files', async () => {
    const bus = new EventBus();
    const scheduler = new Scheduler(bus);
    const brain = createFakeBrain({ respond: () => 'O código é ZEBRA-7731 [manual.txt].' });
    scheduler.addBrain(brain);
    const agents = (id, q) => (id === 'ag_test1' ? { id, name: 'Cofre', extra: `INSTR ${q.text}`, cites: [{ n: 1, file: 'manual.txt', quote: 'ZEBRA' }], tools: ['files'] } : null);
    const chat = createChat({ bus, scheduler, ctxSize: () => 4096, agents });
    const r = await chat.send({ messages: [{ role: 'user', content: 'qual o código?' }], agent: 'ag_test1', instructions: 'PROJETO: TCC de biologia' });
    expect(brain.calls[0].messages[0].content).toContain('INSTR qual o código?');
    expect(brain.calls[0].messages[0].content).toContain('PROJETO: TCC de biologia');
    expect(r.cites).toEqual([{ n: 1, file: 'manual.txt', quote: 'ZEBRA' }]);
    expect(r.agent).toEqual({ id: 'ag_test1', name: 'Cofre' });
  });
});
