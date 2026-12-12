// Smoke stage "longrun": a long project of the coding agent (src/longrun through code.longrun.*) survives a crash
// of the engine and resumes where it stopped. A second engine of the PACKAGED app runs on a scripted model (the
// point is the engine, not the words), with its own home and project folder:
//   1. code.longrun.start plans 2 milestones with 4 tasks; the board is kept in .hivedesk/longrun/state.json with
//      ARCHITECTURE.md, BOARD.md and MEMORY.md, and code.longrun frames come live;
//   2. the first two tasks finish (each one an act of the coding agent that writes its file); the third is in
//      progress (its model call is held) when the engine is killed (SIGKILL, no clean shutdown);
//   3. a new engine on the same home and folder reads the project as interrupted: the two finished tasks stay
//      done, the one in progress is back to todo, nothing is redone by itself;
//   4. code.longrun.resume goes on from the third task (the first two are never asked again), the board ends
//      done with every file on disk, and the memory lists all four tasks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tools, collect } from '../lib/stage.mjs';
import { startScriptedModel, startSecondEngine, systemOf, act, until } from '../lib/scripted.mjs';

const PLAN = {
  name: 'Recipe box',
  summary: 'A small recipe box: a data file module, a search module, a page and the docs, built one module at a time.',
  modules: [{ name: 'data', purpose: 'the recipes', paths: ['data/'] }, { name: 'search', purpose: 'finds recipes', paths: ['src/'] }],
  decisions: ['Plain Node.js modules, no framework.', 'Every module has its own file.'],
  milestones: [
    { title: 'Base', goal: 'data and search', tasks: [{ title: 'Recipes data file', detail: 'write data/recipes.json', test: 'the file is valid JSON' }, { title: 'Search module', detail: 'write src/search.js', test: 'search finds a recipe' }] },
    { title: 'Page and docs', goal: 'what people see', tasks: [{ title: 'Recipe page', detail: 'write public/index.html', test: 'the page lists recipes' }, { title: 'Docs', detail: 'write README.md', test: 'the readme says how to run it' }] }
  ]
};
const FILES = { 'm1.t1': 'data/recipes.json', 'm1.t2': 'src/search.js', 'm2.t1': 'public/index.html', 'm2.t2': 'README.md' };
const CONTENT = {
  'm1.t1': '[{ "name": "Pao de queijo", "minutes": 40 }]\n',
  'm1.t2': "const recipes = require('../data/recipes.json');\nmodule.exports = (q) => recipes.filter((r) => r.name.toLowerCase().includes(String(q).toLowerCase()));\n",
  'm2.t1': '<!doctype html>\n<html lang="pt-BR"><head><meta charset="utf-8"><title>Receitas</title></head><body><h1>Receitas</h1></body></html>\n',
  'm2.t2': '# Recipe box\n\nRun `node -e "console.log(require(\'./src/search\')(\'pao\'))"`.\n'
};

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-longrun-')));
  const home = path.join(base, 'home');
  const dir = path.join(base, 'project');
  const asked = [];
  let hold = null; // the held call of the third task while the engine is killed
  let holding = true;
  const model = await startScriptedModel(({ messages }) => {
    const sys = systemOf(messages);
    if (/lead architect/.test(sys)) return PLAN;
    const task = /Your task now \((m\d\.t\d)\)/.exec(messages.map((m) => m.content).join('\n'))?.[1];
    if (!task) return act('done', { summary: 'Nothing to do.' });
    const first = messages.filter((m) => m.role === 'assistant').length === 0;
    if (first) asked.push(task);
    if (task === 'm2.t1' && holding) return new Promise((resolve) => { hold = resolve; });
    return first ? act('write', { path: FILES[task], content: CONTENT[task] }, `write ${FILES[task]}`) : act('done', { summary: `Wrote ${FILES[task]}.` });
  });
  let eng = null;
  try {
    /* 1 and 2: plan, two tasks, then the crash in the third */
    eng = await startSecondEngine(ctx, { modelUrl: model.url, home, dir, name: 'longrun-1' });
    const frames = collect(eng.client, (type, d) => (type === 'code.longrun' ? { status: d.status, counts: d.counts } : null));
    const started = await eng.client.command('code.longrun.start', { root: dir, request: 'Build a recipe box with search, a page and docs.' }, { timeoutMs: 120000 });
    detail.start = { status: started.status, planSource: started.planSource, counts: started.counts };
    if (started.planSource !== 'model' || started.counts?.total !== 4) fail('the long project was not planned from the model answer with 4 tasks', detail.start);
    const held = await until(() => (hold ? true : null), 120000);
    const before = await eng.client.command('code.longrun.status', { root: dir });
    detail.beforeCrash = { status: before.status, counts: before.counts, current: before.current?.id || null, frames: frames.list.length };
    frames.off();
    if (!held || before.counts?.done !== 2 || before.current?.id !== 'm2.t1') fail('the first two tasks did not finish before the third started', detail.beforeCrash);
    const stateFile = path.join(dir, '.hivedesk', 'longrun', 'state.json');
    for (const f of ['state.json', 'ARCHITECTURE.md', 'BOARD.md', 'MEMORY.md']) if (!fs.existsSync(path.join(dir, '.hivedesk', 'longrun', f))) fail(`the long project has no .hivedesk/longrun/${f}`);
    if (!frames.list.length && eng.client.wsState === 'open') fail('no code.longrun frame came live');
    await eng.kill();
    eng = null;
    const onDisk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    detail.onDisk = { status: onDisk.status };
    if (onDisk.status !== 'running') fail('the state file did not say running at the crash', detail.onDisk);

    /* 3: a new engine reads it as interrupted */
    holding = false;
    hold?.(JSON.stringify(act('done', { summary: 'late answer to a dead engine' })));
    const askedBefore = asked.length;
    eng = await startSecondEngine(ctx, { modelUrl: model.url, home, dir, name: 'longrun-2' });
    const after = await eng.client.command('code.longrun.status', { root: dir });
    const statuses = Object.fromEntries((after.milestones || []).flatMap((m) => m.tasks.map((t) => [t.id, t.status])));
    detail.afterRestart = { status: after.status, counts: after.counts, statuses, lastLog: after.log?.slice(-1)[0]?.kind };
    if (after.status !== 'interrupted') fail('after the restart the long project is not waiting as interrupted', detail.afterRestart);
    if (statuses['m1.t1'] !== 'done' || statuses['m1.t2'] !== 'done' || statuses['m2.t1'] !== 'todo') fail('the board after the restart lost the finished tasks or kept the third as in progress', detail.afterRestart);
    if (asked.length !== askedBefore) fail('the engine started work again by itself after the restart', { asked });

    /* 4: resume from the third task */
    await eng.client.command('code.longrun.resume', { root: dir });
    const end = await until(async () => { const s = await eng.client.command('code.longrun.status', { root: dir }); return ['done', 'done_with_failures'].includes(s.status) ? s : null; }, 180000, 500);
    if (!end) fail('the resumed long project did not finish in 3 minutes', { asked });
    const resumedAsked = asked.slice(askedBefore);
    detail.resumed = { status: end.status, counts: end.counts, asked: resumedAsked, memory: (JSON.parse(fs.readFileSync(stateFile, 'utf8')).memory || []).length };
    if (end.status !== 'done' || end.counts.done !== 4) fail('the resumed long project did not end with every task done', detail.resumed);
    if (resumedAsked[0] !== 'm2.t1' || resumedAsked.includes('m1.t1') || resumedAsked.includes('m1.t2')) fail('the resume did not go on from the third task', detail.resumed);
    const missing = Object.values(FILES).filter((f) => !fs.existsSync(path.join(dir, f)));
    if (missing.length) fail(`files of the board are missing: ${missing.join(', ')}`, detail.resumed);
    if (detail.resumed.memory < 4) fail('the project memory does not list the four tasks', detail.resumed);
    ctx.log(`longrun: 2 of 4 tasks done before the kill, interrupted after the restart, resumed from ${resumedAsked[0]}, done ${end.counts.done}/4, ${model.calls.length} model calls`);
    return { ok: true, detail };
  } finally {
    await eng?.stop().catch(() => {});
    await model.close().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
  }
}
