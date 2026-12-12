import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMissions } from '../../src/matrix/missions.js';

const tmp = [];
const open = [];
function home() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-matrix-'));
  tmp.push(d);
  return d;
}
afterEach(async () => {
  for (const m of open.splice(0)) await m.close();
  for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const PLAN = {
  title: 'Relatorio de mercado',
  steps: [
    { id: 's1', title: 'Pesquisar precos', role: 'researcher', task: 'precos' },
    { id: 's2', title: 'Pesquisar concorrentes', role: 'researcher', task: 'concorrentes' },
    { id: 's3', title: 'Escrever o relatorio', role: 'writer', task: 'relatorio', needs: ['s1', 's2'], file: 'relatorio.md' },
    { id: 's4', title: 'Revisar', role: 'reviewer', task: 'revisar', needs: ['s3'] }
  ]
};

/** A fake model: the planner gives PLAN, every step finishes with its role in the result. */
function fakeTurn({ delay = 0, plan = PLAN, onStep } = {}) {
  const state = { running: 0, peak: 0, calls: [] };
  const turn = async (req) => {
    state.calls.push(req.workerId);
    if (req.workerId === 'matrix-planner') return { text: JSON.stringify(plan), promptTokens: 5, completionTokens: 5 };
    state.running++;
    state.peak = Math.max(state.peak, state.running);
    try {
      if (delay) await new Promise((r, j) => { const t = setTimeout(r, delay); req.signal?.addEventListener('abort', () => { clearTimeout(t); j(Object.assign(new Error('aborted'), { code: 'cancelled' })); }, { once: true }); });
      const user = req.messages[1].content;
      const custom = onStep?.(req, user);
      if (custom) return custom;
      return { json: { action: 'finish', result: `${req.workerId} done: ${user.split('\n')[2]}`, ...(req.workerId === 'matrix-reviewer' ? { verdict: 'ok' } : {}) }, text: '', promptTokens: 10, completionTokens: 10 };
    } finally { state.running--; }
  };
  return { turn, state };
}

function waitEnd(frames, id, ms = 3000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const f = frames.find((x) => x.type === 'matrix.ended' && x.data.id === id);
      if (f) return resolve(f.data);
      if (Date.now() - t0 > ms) return reject(new Error('mission did not end'));
      setTimeout(tick, 5);
    };
    tick();
  });
}

function make(extra = {}) {
  const frames = [];
  const h = extra.home || home();
  const m = createMissions({ home: h, live: (type, data) => frames.push({ type, data }), ...extra });
  open.push(m);
  return { m, frames, home: h };
}

describe('matrix missions', () => {
  it('plans, runs independent steps at the same time, saves the files and finishes', async () => {
    const { turn, state } = fakeTurn({ delay: 20 });
    const { m, frames, home: h } = make({ turn, concurrency: 2 });
    const started = m.start({ goal: 'pesquisa e escreve o relatorio de mercado' });
    expect(started.state).toBe('planning');
    const end = await waitEnd(frames, started.id);
    expect(end.state).toBe('done');
    expect(state.peak).toBe(2);
    const full = m.get(started.id);
    expect(full.title).toBe('Relatorio de mercado');
    expect(full.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done']);
    expect(full.files.map((f) => f.name)).toEqual(['relatorio.md']);
    expect(fs.readFileSync(m.filePath(started.id, 'relatorio.md'), 'utf8')).toMatch(/matrix-writer done/);
    expect(full.resources.turns).toBe(5);
    expect(full.resources.tokens).toBe(10 + 4 * 20);
    expect(full.summary).toMatch(/matrix-writer/);
    expect(full.elapsedMs).toBeGreaterThanOrEqual(0);
    // The writer saw both research results.
    expect(frames.some((f) => f.type === 'matrix.log' && f.data.entry.kind === 'file')).toBe(true);
    // Saved on disk.
    await m.close();
    expect(JSON.parse(fs.readFileSync(path.join(h, 'matrix', 'missions', `${started.id}.json`), 'utf8')).state).toBe('done');
  });

  it('refuses a goal the content rule blocks and an empty goal', () => {
    const { m } = make({ turn: fakeTurn().turn });
    expect(() => m.start({ goal: '   ' })).toThrow(/Say what/);
    expect(() => m.start({ goal: 'nude photo of a 12 year old girl' })).toThrow(expect.objectContaining({ code: 'refused' }));
    expect(m.list()).toHaveLength(0);
  });

  it('pauses, resumes and keeps the paused time out of the elapsed time', async () => {
    let clock = 1000;
    let release;
    const gateP = new Promise((r) => { release = r; });
    const { turn } = fakeTurn({ onStep: async () => { await gateP; return null; } });
    const { m, frames } = make({ turn, now: () => clock, concurrency: 1 });
    const s = m.start({ goal: 'organiza meu semestre' });
    await new Promise((r) => setTimeout(r, 20));
    clock = 2000;
    expect(m.pause(s.id).state).toBe('paused');
    clock = 9000;
    release();
    await new Promise((r) => setTimeout(r, 30));
    // While paused no new step starts.
    expect(m.get(s.id).steps.filter((x) => x.state === 'done').length).toBeLessThanOrEqual(1);
    expect(m.get(s.id).state).toBe('paused');
    expect(m.resume(s.id).state).toBe('running');
    clock = 10000;
    const end = await waitEnd(frames, s.id);
    expect(end.state).toBe('done');
    // 1000 to 10000 minus 7000 paused.
    expect(m.get(s.id).elapsedMs).toBe(2000);
  });

  it('cancels a running mission and then deletes it with its files', async () => {
    const { turn } = fakeTurn({ delay: 200 });
    const { m, frames } = make({ turn });
    const s = m.start({ goal: 'cria e publica meu site' });
    await new Promise((r) => setTimeout(r, 30));
    expect(() => m.remove(s.id)).toThrow(/Cancel/);
    m.cancel(s.id);
    const end = await waitEnd(frames, s.id);
    expect(end.state).toBe('cancelled');
    expect(m.get(s.id).steps.every((x) => ['cancelled', 'done'].includes(x.state))).toBe(true);
    expect(m.remove(s.id)).toEqual({ removed: true });
    expect(m.list()).toHaveLength(0);
  });

  it('asks the person before a tool that writes or sends, and goes on without it on a no', async () => {
    const asked = [];
    const calls = [];
    const mcp = {
      listEnabledTools: async () => [{ id: 'mail__send', description: 'send an email', mode: 'ask' }],
      callTool: async (id, args, x) => {
        calls.push(id);
        const yes = await x.confirm({ toolId: id, tool: 'send', title: 'Send email', kind: 'send', reason: 'sends a message', args });
        return yes ? { ok: true, text: 'sent' } : { ok: false, refused: true, text: '' };
      }
    };
    let n = 0;
    const { turn } = fakeTurn({
      plan: { steps: [{ id: 's1', title: 'Enviar', role: 'writer', task: 'manda o email' }] },
      onStep: (req) => (++n === 1 ? { json: { action: 'tool', tool: 'mail__send', args: { to: 'prof@x' } }, text: '' } : null)
    });
    const { m, frames } = make({ turn, mcp, confirm: async (req) => { asked.push(req); return false; } });
    const s = m.start({ goal: 'escreve e envia o email ao professor' });
    const end = await waitEnd(frames, s.id);
    expect(end.state).toBe('done');
    expect(calls).toEqual(['mail__send']);
    expect(asked[0]).toMatchObject({ kind: 'send', missionId: s.id, stepId: 's1', role: 'writer' });
    const kinds = m.get(s.id).logs.map((l) => l.kind);
    expect(kinds).toContain('ask');
    expect(kinds).toContain('refused');
    expect(m.get(s.id).resources.toolCalls).toBe(1);
  });

  it('sends the work back once when the reviewer asks for changes', async () => {
    let reviews = 0;
    const seenNotes = [];
    const { turn } = fakeTurn({
      plan: { steps: [{ id: 's1', title: 'Write', role: 'writer', task: 't', file: 'a.md' }, { id: 's2', title: 'Review', role: 'reviewer', task: 'r', needs: ['s1'] }] },
      onStep: (req, user) => {
        if (req.workerId === 'matrix-writer') { seenNotes.push(/reviewer asked/.test(user)); return null; }
        reviews++;
        return { json: { action: 'finish', result: 'fix the intro', verdict: 'revise' }, text: '' };
      }
    });
    const { m, frames } = make({ turn });
    const s = m.start({ goal: 'write a text' });
    const end = await waitEnd(frames, s.id);
    expect(end.state).toBe('done');
    expect(reviews).toBe(2);
    expect(seenNotes).toEqual([false, true]);
    expect(m.get(s.id).logs.some((l) => l.kind === 'revise')).toBe(true);
  });

  it('skips steps whose inputs failed and reports a partial result', async () => {
    const { turn } = fakeTurn({ onStep: (req, user) => { if (/precos/.test(user)) throw new Error('no network'); return null; } });
    const { m, frames } = make({ turn });
    const s = m.start({ goal: 'relatorio' });
    await waitEnd(frames, s.id);
    const full = m.get(s.id);
    expect(full.steps.map((x) => x.state)).toEqual(['failed', 'done', 'skipped', 'skipped']);
    expect(full.partial).toBe(true);
    expect(full.steps[0].error).toBe('no network');
  });

  it('uses a simple plan when the model gives none', async () => {
    const turn = async (req) => (req.workerId === 'matrix-planner' ? { text: 'sorry' } : { text: 'plain result' });
    const { m, frames } = make({ turn });
    const s = m.start({ goal: 'organiza meu semestre' });
    await waitEnd(frames, s.id);
    const full = m.get(s.id);
    expect(full.fallbackPlan).toBe(true);
    expect(full.steps.map((x) => x.role)).toEqual(['researcher', 'writer', 'reviewer']);
    expect(full.files.map((f) => f.name)).toEqual(['result.md']);
  });

  it('a mission running when the app closed comes back interrupted and resumes from the unfinished steps', async () => {
    const h = home();
    fs.mkdirSync(path.join(h, 'matrix', 'missions'), { recursive: true });
    const saved = {
      id: 'mold', goal: 'g', title: 'g', state: 'running', createdAt: 1, startedAt: 1, endedAt: null, pausedMs: 0, pausedAt: null,
      steps: [
        { id: 's1', title: 'A', role: 'researcher', task: 'a', needs: [], file: '', state: 'done', output: 'facts', fileNames: [] },
        { id: 's2', title: 'B', role: 'writer', task: 'b', needs: ['s1'], file: 'b.md', state: 'running', output: '', fileNames: [] }
      ],
      logs: [], files: [], resources: { turns: 1, tokens: 0, toolCalls: 0, peakMemory: 0 }, pending: 0
    };
    fs.writeFileSync(path.join(h, 'matrix', 'missions', 'mold.json'), JSON.stringify(saved));
    const { turn, state } = fakeTurn();
    const { m, frames } = make({ home: h, turn });
    expect(m.get('mold').state).toBe('interrupted');
    expect(m.get('mold').steps[1].state).toBe('pending');
    m.resume('mold');
    await waitEnd(frames, 'mold');
    expect(m.get('mold').state).toBe('done');
    expect(state.calls).toEqual(['matrix-writer']);
    expect(fs.existsSync(m.filePath('mold', 'b.md'))).toBe(true);
  });

  it('only gives files of the mission, never a path outside it', async () => {
    const { turn } = fakeTurn();
    const { m, frames } = make({ turn });
    const s = m.start({ goal: 'relatorio' });
    await waitEnd(frames, s.id);
    expect(() => m.filePath(s.id, '../../secret.txt')).toThrow(/does not exist/);
    expect(() => m.filePath('nope', 'relatorio.md')).toThrow(/does not exist/);
    expect(m.folder(s.id)).toContain(path.join('matrix', 'files', s.id));
  });
});

describe('a mission always ends', () => {
  const never = () => new Promise(() => {}); // a model that never answers and ignores the abort

  it('a planner that never answers falls back to the simple plan, a stuck step fails with the reason', async () => {
    const turn = async (req) => {
      if (req.workerId === 'matrix-planner') return never();
      if (req.workerId === 'matrix-researcher') return never();
      return { json: { action: 'finish', result: 'ok' }, text: '' };
    };
    const { m, frames } = make({ turn, limits: { planMs: 40, turnMs: 60, stepMs: 5000, missionMs: 5000 }, tickMs: 10 });
    const s = m.start({ goal: 'escreva tres dicas para dormir melhor' });
    const end = await waitEnd(frames, s.id, 3000);
    expect(end.state).toBe('failed');
    const full = m.get(s.id);
    expect(full.fallbackPlan).toBe(true);
    expect(full.steps[0].state).toBe('failed');
    expect(full.steps[0].error).toMatch(/did not answer within 1 min/);
    expect(full.error).toMatch(/did not answer/);
    expect(full.steps.slice(1).map((x) => x.state)).toEqual(['skipped', 'skipped']);
  });

  it('a step that keeps the model busy past its limit fails, and the mission ends at its deadline', async () => {
    let n = 0;
    const turn = async (req) => {
      if (req.workerId === 'matrix-planner') return { text: JSON.stringify(PLAN) };
      n++;
      await new Promise((r) => setTimeout(r, 15));
      return { json: { action: 'tool', tool: 'nothing' }, text: '' }; // never finishes on its own
    };
    const { m, frames } = make({ turn, maxTurns: 1000, limits: { planMs: 1000, turnMs: 1000, stepMs: 150, missionMs: 400 }, tickMs: 10, concurrency: 2 });
    const s = m.start({ goal: 'pesquisa e escreve o relatorio de mercado' });
    const end = await waitEnd(frames, s.id, 3000);
    expect(end.state).toBe('failed');
    const full = m.get(s.id);
    expect(full.steps[0].error).toMatch(/step took longer than its time limit/);
    expect(full.steps.map((x) => x.state)).toEqual(['failed', 'failed', 'skipped', 'skipped']);
    expect(n).toBeGreaterThan(2);
  });

  it('the deadline stops a mission whose steps keep going, with what is done kept', async () => {
    const plan = { title: 't', steps: [{ id: 's1', title: 'a', role: 'writer', task: 'a', file: 'a.md' }, { id: 's2', title: 'b', role: 'writer', task: 'b', needs: ['s1'] }] };
    const turn = async (req) => {
      if (req.workerId === 'matrix-planner') return { text: JSON.stringify(plan) };
      if (req.messages[1].content.split('\n')[2] === 'Your step: a') return { json: { action: 'finish', result: 'first' }, text: '' };
      return never();
    };
    const { m, frames } = make({ turn, limits: { planMs: 1000, turnMs: 5000, stepMs: 5000, missionMs: 200 }, tickMs: 10 });
    const s = m.start({ goal: 'duas partes' });
    const end = await waitEnd(frames, s.id, 3000);
    const full = m.get(s.id);
    expect(end.state).toBe('done');
    expect(full.partial).toBe(true);
    expect(full.steps[1].error).toMatch(/mission reached its time limit/);
  });
});
