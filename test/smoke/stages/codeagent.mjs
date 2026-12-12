// Smoke stage "codeagent": the coding agent of Dev mode (src/code) on an existing git project, at the level of the
// best coding agents. A second engine of the PACKAGED app runs on a scripted model (the point is what the engine
// does with the answers, not the answers), on a project made here:
//   1. plan mode: a request shows a plan and changes nothing on disk; the person edits the plan; /act runs the
//      edited plan (its steps are in the agent's prompt), the tests run, and with commit automatico on the
//      change is committed with a message from the model;
//   2. hooks: a hook written in the project folder does not run until the person trusts it; once trusted it runs
//      before and after the tool; a hook of the person that fails before a tool stops that tool (the file stays)
//      and the agent reads why;
//   3. watching a CI-like command: /watch node ci.js runs it, the failure output reaches the agent, the fix is
//      written, the command runs again and passes, and only then the fix is committed;
//   4. with the real model of this run (when the main engine has one): code.plan answers with a plan of steps
//      and changes nothing (plan mode never writes).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tools, collect } from '../lib/stage.mjs';
import { startScriptedModel, startSecondEngine, systemOf, act } from '../lib/scripted.mjs';

const git = (dir, ...args) => spawnSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@hivedesk.local', ...args], { cwd: dir, encoding: 'utf8' });

function project(dir) {
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  w('package.json', JSON.stringify({ name: 'agent-sample', private: true, type: 'module', scripts: { test: 'node test.js' } }, null, 2));
  w('src/sum.js', 'export function sum(a, b) {\n  return a - b;\n}\n');
  w('src/greet.js', "export const greet = (name) => 'Hello ' + name;\n");
  w('test.js', "import { sum } from './src/sum.js';\nif (sum(2, 3) !== 5) { console.error('sum(2, 3) should be 5, got ' + sum(2, 3)); process.exit(1); }\nconsole.log('tests ok');\n");
  w('ci.js', "import { greet } from './src/greet.js';\nconst got = greet('Ana');\nif (got !== 'Hello, Ana!') { console.error('CI: greet gave ' + JSON.stringify(got) + ', expected \"Hello, Ana!\"'); process.exit(1); }\nconsole.log('CI green');\n");
  w('.hivedesk/hook.js', "import fs from 'node:fs';\nfs.appendFileSync('hook.log', process.argv[2] + '\\n');\n");
  w('.hivedesk/hooks.json', JSON.stringify({ hooks: [{ when: 'before', tools: ['write'], command: 'node .hivedesk/hook.js before-write' }, { when: 'after', tools: ['write'], command: 'node .hivedesk/hook.js after-write' }] }, null, 2));
  w('deny.js', "console.error('deleting files is not allowed in this project');\nprocess.exit(1);\n");
  // The engine keeps its own state of the project folder in .hivedesk/ (city, events): not project files.
  w('.gitignore', 'hook.log\n.hivedesk/*\n!.hivedesk/hook.js\n!.hivedesk/hooks.json\n');
  git(dir, 'init', '-q', '-b', 'work');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'Start the sample');
}

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-codeagent-')));
  const home = path.join(base, 'home');
  const dir = path.join(base, 'project');
  fs.mkdirSync(dir, { recursive: true });
  project(dir);
  const seen = { planPrompt: '', blockedText: '', ciOutput: '' };
  const model = await startScriptedModel(({ messages }) => {
    const sys = systemOf(messages);
    const task = String(messages[1]?.content || '');
    const turn = messages.filter((m) => m.role === 'assistant').length;
    if (/You plan changes/.test(sys)) return { summary: 'Make sum add its numbers.', steps: [{ title: 'Change the minus to a plus in sum', files: ['src/sum.js'], detail: 'a + b' }, { title: 'Run the tests', files: [], detail: 'npm test' }] };
    if (/git commit message/.test(sys)) return /greet/.test(String(messages[1]?.content)) ? 'Greet people with a comma and an exclamation mark' : 'Make sum add its two numbers';
    if (!/senior software engineer/.test(sys)) return 'ok';
    if (/approved plan/.test(task)) {
      seen.planPrompt = task;
      return turn === 0 ? act('edit', { path: 'src/sum.js', search: 'a - b', replace: 'a + b' }) : act('done', { summary: 'sum adds now.' });
    }
    if (/Write src\/(bye|hi)\.js/.test(task)) {
      const f = /Write (src\/\w+\.js)/.exec(task)[1];
      return turn === 0 ? act('write', { path: f, content: `export default '${f}';\n` }) : act('done', { summary: `Wrote ${f}.` });
    }
    if (/Delete src\/hi\.js/.test(task)) {
      if (turn === 0) return act('delete', { path: 'src/hi.js' });
      seen.blockedText = String(messages[messages.length - 1]?.content || '');
      return act('done', { summary: 'A hook does not allow deleting files.' });
    }
    if (/node ci\.js/.test(task)) {
      seen.ciOutput = task;
      return turn === 0 ? act('edit', { path: 'src/greet.js', search: "'Hello ' + name", replace: "'Hello, ' + name + '!'" }) : act('done', { summary: 'greet puts the comma and the exclamation mark.' });
    }
    return act('done', { summary: 'Nothing to do.' });
  });
  let eng = null;
  const count = () => Number(git(dir, 'rev-list', '--count', 'HEAD').stdout.trim());
  const clean = () => git(dir, 'status', '--porcelain').stdout.trim() === '';
  try {
    eng = await startSecondEngine(ctx, { modelUrl: model.url, home, dir, name: 'codeagent' });
    const cmd = (type, data, ms = 180000) => eng.client.command(type, { root: dir, ...data }, { timeoutMs: ms });
    const events = collect(eng.client, (type, d) => (type === 'code.event' && ['hook', 'plan', 'git', 'checks'].includes(d.type) ? d : null));
    const opened = await cmd('code.open', {});
    if (opened.settings?.mode !== 'plan') fail('a project does not open in plan mode', opened.settings);

    /* 1. plan mode, an edited plan, /act, commit automatico */
    const c0 = count();
    const planned = await cmd('code.run', { line: 'Make sum add its two numbers instead of subtracting.' });
    detail.plan = { kind: planned.kind, steps: planned.data?.steps?.length, state: planned.data?.state, clean: clean(), status: git(dir, 'status', '--porcelain').stdout.trim() };
    if (planned.kind !== 'plan' || planned.data?.state !== 'proposed' || !(planned.data?.steps?.length >= 2)) fail('plan mode did not answer with a plan', detail.plan);
    if (!detail.plan.clean || fs.readFileSync(path.join(dir, 'src/sum.js'), 'utf8').includes('a + b')) fail('plan mode changed files before the plan was approved', detail.plan);
    const edited = await cmd('code.plan.edit', { steps: [...planned.data.steps, { title: 'Check sum with node test.js once more', files: ['test.js'] }] });
    if (edited.state !== 'edited' || edited.steps.length !== 3) fail('the plan could not be edited', edited);
    await cmd('code.settings', { patch: { autoCommit: true } });
    const done = await cmd('code.run', { line: '/act' });
    detail.act = { kind: done.kind, changed: done.data?.changed, checks: done.data?.checks?.ok, git: done.data?.git?.committed?.message || done.data?.git?.skipped || null, commits: count() - c0 };
    if (!seen.planPrompt.includes('Check sum with node test.js once more')) fail('the edited plan was not in the prompt of the act', { prompt: seen.planPrompt.slice(-400) });
    if (!fs.readFileSync(path.join(dir, 'src/sum.js'), 'utf8').includes('a + b') || done.data?.checks?.ok !== true) fail('the approved plan did not change the code with the tests passing', detail.act);
    if (detail.act.commits !== 1 || !/sum/i.test(git(dir, 'log', '-1', '--format=%s').stdout)) fail('commit automatico did not commit the finished step with a generated message', { ...detail.act, last: git(dir, 'log', '-1', '--format=%s').stdout.trim() });
    await cmd('code.settings', { patch: { mode: 'act' } });

    /* 2. hooks: untrusted, trusted, and one that blocks */
    const log = () => { try { return fs.readFileSync(path.join(dir, 'hook.log'), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };
    await cmd('code.act', { task: 'Write src/bye.js with a goodbye export.' });
    const untrusted = log();
    const st = await cmd('code.run', { line: '/settings trust-hooks=on' });
    await cmd('code.act', { task: 'Write src/hi.js with a hello export.' });
    const trusted = log();
    await cmd('code.settings', { patch: { hooks: [{ when: 'before', tools: ['delete'], command: 'node deny.js' }] } });
    await cmd('code.act', { task: 'Delete src/hi.js, it is not used.' });
    const blockedEvent = events.list.find((e) => e.type === 'hook' && e.blocked);
    detail.hooks = { untrusted, trusted, settings: String(st.text || '').split('\n').find((l) => l.startsWith('hooks:')), blockedEvent: !!blockedEvent, hiKept: fs.existsSync(path.join(dir, 'src/hi.js')), agentRead: /deleting files is not allowed/.test(seen.blockedText) };
    if (untrusted.length) fail('a hook from the project folder ran before the person trusted it', detail.hooks);
    if (trusted.join(',') !== 'before-write,after-write') fail('the trusted project hooks did not run before and after the tool', detail.hooks);
    if (!detail.hooks.hiKept) fail('a failing hook before delete did not stop the delete', detail.hooks);
    if (!detail.hooks.agentRead) fail('the agent was not told why the hook stopped the tool', { seen: seen.blockedText.slice(0, 300) });
    if (!blockedEvent && eng.client.wsState === 'open') fail('no code.event hook frame said the tool was blocked', detail.hooks);
    await cmd('code.settings', { patch: { hooks: [] } });

    /* 3. watch a CI-like command */
    if (!clean()) git(dir, 'add', '-A'), git(dir, 'commit', '-qm', 'Hello and goodbye exports');
    const c1 = count();
    const w = await cmd('code.run', { line: '/watch node ci.js' }, 300000);
    detail.watch = { kind: w.kind, ok: w.data?.ok, rounds: (w.data?.rounds || []).map((r) => r.exitCode), changed: w.data?.changed, commits: count() - c1, message: git(dir, 'log', '-1', '--format=%s').stdout.trim() };
    if (!/CI: greet gave "Hello Ana"/.test(seen.ciOutput)) fail('the failing output of the watched command did not reach the agent', { prompt: seen.ciOutput.slice(0, 400) });
    if (w.data?.ok !== true || detail.watch.rounds.join(',') !== '1,0') fail('the watched command did not fail once and then pass after the fix', detail.watch);
    if (detail.watch.commits !== 1 || !/greet/i.test(detail.watch.message)) fail('the fix was not committed once the watched command passed', detail.watch);
    events.off();

    /* 4. plan mode with the real model of this run */
    const st0 = await ctx.client.getJson('/api/state').catch(() => null);
    if (st0?.brain?.state === 'ready' && !st0?.demo) {
      const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-codeagent-real-')));
      try {
        fs.writeFileSync(path.join(real, 'sum.js'), 'export function sum(a, b) {\n  return a - b;\n}\n');
        const t0 = Date.now();
        const p = await ctx.client.command('code.plan', { root: real, task: 'Make sum add its two numbers.' }, { timeoutMs: 600000 });
        const same = fs.readFileSync(path.join(real, 'sum.js'), 'utf8').includes('a - b') && fs.readdirSync(real).filter((f) => f !== '.hivedesk').join() === 'sum.js';
        detail.realPlan = { steps: p.steps?.length, state: p.state, seconds: Math.round((Date.now() - t0) / 1000), unchanged: same };
        if (p.state !== 'proposed' || !(p.steps?.length >= 1) || !same) fail('with the real model, plan mode did not answer with a plan or it changed files', detail.realPlan);
        await ctx.client.command('code.close', { root: real }).catch(() => {});
      } finally { fs.rmSync(real, { recursive: true, force: true }); }
    } else detail.realPlan = { skipped: 'the main engine has no real model in this run' };

    ctx.log(`codeagent: plan (${detail.plan.steps} steps) edited and run with 1 automatic commit, hooks untrusted/trusted/blocking ok, /watch ${detail.watch.rounds.join('->')} and committed, real plan ${detail.realPlan.steps ? `${detail.realPlan.steps} steps in ${detail.realPlan.seconds} s` : 'skipped'}`);
    return { ok: true, detail };
  } finally {
    await eng?.stop().catch(() => {});
    await model.close().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
  }
}
