// End to end with the fake brain (src/brain/fake.js): a multi file project is written, commands run in the
// project folder with their output streamed, a failing command's error goes back to the model and the next
// turn fixes it, nothing asks for permission in Full autonomy, the brief and the question card do not wait,
// a reply cut by the token limit is continued, and a failed model is reported in plain words instead of a
// skeleton.
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { Hive } from '../../src/crew/engine.js';
import { ToolBox, Workspace } from '../../src/tools/index.js';
import { Approvals } from '../../src/tools/approvals.js';
import { PlaybookStore } from '../../src/playbooks/index.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import devPlugin from '../../src/crew/dev/index.js';
import { tmpDir, waitFor } from '../helpers.js';

function setup(respond, { permissions = 'auto', refine = false } = {}) {
  const dir = tmpDir('hivedesk-dev-');
  const bus = new EventBus();
  if (!refine) bus.emit('settings.changed', { refine: false });
  const scheduler = new Scheduler(bus);
  const approvals = new Approvals(bus);
  const ws = new Workspace(path.join(dir, 'ws'));
  const toolbox = new ToolBox({ workspace: ws, bus, approvals });
  const playbooks = new PlaybookStore(null);
  const hive = new Hive({ bus, scheduler, toolbox, approvals, playbooks, maxTurns: 14 });
  hive.init();
  const commands = new Map();
  let plugin = null;
  if (permissions === 'auto') plugin = devPlugin({ bus, hive, toolbox, server: { command: (t, fn) => commands.set(t, fn) } });
  else if (permissions) hive.setSettings({ permissions });
  const live = [];
  bus.onLive((type, data) => live.push({ type, data }));
  const brain = createFakeBrain({ respond });
  scheduler.addBrain(brain);
  return { bus, scheduler, approvals, ws, toolbox, hive, brain, live, commands, close: () => plugin?.close() };
}

const userText = (messages) => messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
const lastUser = (messages) => [...messages].reverse().find((m) => m.role === 'user')?.content || '';
const steps = (messages) => messages.filter((m) => m.role === 'assistant').length;
const taskOf = (messages) => (userText(messages).match(/Your task: ([^\n]+)/) || [])[1];
const chatText = (bus) => (bus.state.chat.general || []).map((m) => m.text).join('\n');

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Crumb Bakery</title>
<script src="https://cdn.tailwindcss.com"></script>
<link rel="stylesheet" href="styles.css">
</head>
<body class="bg-stone-50 text-stone-900">
<header class="px-6 py-4"><h1 class="text-3xl font-bold">Crumb Bakery</h1></header>
<main class="px-6"><p class="text-lg">Fresh sourdough every morning.</p></main>
<script src="script.js"></script>
</body>
</html>
`;

/** Plan: one build task for Dev and the QA check. */
function plan(title = 'Build the site') {
  return { summary: 'Dev builds it, QA checks it.', tasks: [{ title, detail: 'index.html, styles.css, script.js, package.json, build.js', assignee: 'dev', dependsOn: [] }, { title: 'Check the work', detail: 'Run the checks.', assignee: 'qa', dependsOn: [1] }] };
}

function common(messages, options) {
  const props = options.schema?.properties || {};
  if (props.tasks) return plan();
  if (props.improvedPrompt) return { improvedPrompt: 'Build the bakery site with Tailwind CSS in index.html.', nextPrompts: ['Add a menu section.', 'Add a dark mode.'] };
  if (props.goal) return { goal: 'A bakery site', build: ['index.html: hero and menu'], constraints: ['Tailwind CSS from the Play CDN'], acceptance: ['index.html has a title', 'npm run build passes'], questions: [{ question: 'Which style?', options: ['warm', 'minimal'], answer: 'warm' }] };
  if (props.domain) return { domain: 'web', confidence: 'low' };
  if (props.intent) return { intent: 'request', confidence: 'high' };
  if (props.questions) return { questions: [] };
  if (/You are QA/.test(messages[0]?.content || '')) return { thought: 'fine', tool: 'report', args: { passed: true, findings: [] } };
  return null;
}

describe('a multi file project with the terminal, in Full autonomy', () => {
  it('writes the files, runs the build with streamed output, feeds the failure back and fixes it, and never asks', async () => {
    const seen = { failureShown: false, i: 0 };
    const respond = (messages, options) => {
      const c = common(messages, options);
      if (c) return c;
      if (taskOf(messages) !== 'Build the site') return { tool: 'done', args: { summary: 'ok' } };
      const last = lastUser(messages);
      if (/FAILED/.test(last) && /Unexpected end of input in script\.js/.test(last)) {
        seen.failureShown = true;
        return { thought: 'the build says script.js is broken; fix it', tool: 'write_file', args: { path: 'script.js', content: 'document.querySelector("h1").classList.add("tracking-tight");\n' } };
      }
      if (/^Result: (created|wrote) script\.js/.test(last) && seen.failureShown) return { tool: 'run', args: { command: 'npm run build' } };
      if (/^Result: exit code 0/.test(last)) return { thought: 'the build passes', tool: 'done', args: { summary: 'index.html, styles.css, script.js and the build are done' } };
      return [
        { tool: 'write_file', args: { path: 'index.html', content: PAGE } },
        { tool: 'read_file', args: { path: 'styles.css' } },
        { tool: 'edit_file', args: { path: 'styles.css', search: 'body {}', replace: 'html { scroll-behavior: smooth; }' } },
        { tool: 'write_file', args: { path: 'script.js', content: 'document.querySelector("h1").classList.add(\n' } },
        { tool: 'write_file', args: { path: 'build.js', content: 'const fs = require("fs");\nconsole.log("checking 3 files");\nconst src = fs.readFileSync("script.js", "utf8");\ntry { new Function(src); } catch (e) { console.error("Unexpected end of input in script.js"); process.exitCode = 1; return; }\nconsole.log("build ok");\n' } },
        { tool: 'write_file', args: { path: 'package.json', content: '{\n  "name": "crumb",\n  "private": true,\n  "scripts": { "build": "node build.js" }\n}\n' } },
        { tool: 'run', args: { command: 'npm run build' } }
      ][seen.i++] || { tool: 'done', args: { summary: 'done' } };
    };
    const t = setup(respond);
    try {
      expect(t.bus.state.settings.permissions).toBe('auto');
      // A file that existed before the job: in 1.1 changing it asked for approval.
      t.ws.write('styles.css', 'body {}\n');
      const { jobId, done } = t.hive.createJob({ request: 'A landing page for Crumb, a bakery, with Tailwind' });
      await done;
      const job = t.bus.state.jobs.find((j) => j.id === jobId);
      expect(job.status).toBe('done');
      expect(t.ws.list().map((f) => f.path).sort()).toEqual(['build.js', 'index.html', 'package.json', 'script.js', 'styles.css']);
      expect(t.ws.read('index.html')).toContain('cdn.tailwindcss.com');
      // The command ran in the project folder and its output was streamed live.
      const runs = t.bus.state.runs;
      expect(runs.map((r) => r.exitCode)).toEqual([1, 0]);
      expect(t.live.some((l) => l.type === 'run.output' && /checking 3 files/.test(l.data.text))).toBe(true);
      // The failure went back to the model, which fixed the file and ran the build again.
      expect(seen.failureShown).toBe(true);
      expect(runs[1].stdout).toContain('build ok');
      // Full autonomy: no approval at all, even for the file that existed before.
      expect(t.bus.events.filter((e) => e.type === 'approval.requested')).toEqual([]);
    } finally { t.close(); }
  });

  it('reproduces the 1.1 behavior: without a permission mode every command waits for approval', async () => {
    const respond = (messages, options) => common(messages, options) || [
      { tool: 'write_file', args: { path: 'a.js', content: 'console.log(1)\n' } },
      { tool: 'run', args: { command: 'node a.js' } },
      { tool: 'done', args: { summary: 'ran' } }
    ][steps(messages)];
    const t = setup(respond, { permissions: null });
    const { done } = t.hive.createJob({ request: 'run a script' });
    await waitFor(() => t.bus.state.approvals?.length || t.bus.events.some((e) => e.type === 'approval.requested'));
    const req = t.bus.events.find((e) => e.type === 'approval.requested').data.approval;
    expect(req.tool).toBe('run');
    t.approvals.resolve(req.id, true);
    await done;
  });

  it('asks before commands in that mode, and for a command that reaches outside the folder even in Full autonomy', async () => {
    const t = setup(null, { permissions: 'commands' });
    expect(t.toolbox.needsApproval('run', { command: 'npm run build' })).toBe(true);
    expect(t.toolbox.needsApproval('write_file', { path: 'a.txt', content: 'x' })).toBe(false);
    t.hive.setSettings({ permissions: 'auto' });
    expect(t.toolbox.needsApproval('run', { command: 'npm run build' })).toBe(false);
    expect(t.toolbox.needsApproval('delete_file', { path: 'a.txt' })).toBe(false);
    expect(t.toolbox.needsApproval('run', { command: 'git push origin main' })).toBe(true);
    expect(t.toolbox.needsApproval('run', { command: 'node ../../outside.js' })).toBe(true);
    // A guest's or a friend's call always asks.
    expect(t.toolbox.needsApproval('write_file', { path: 'a.txt', content: 'x' }, { origin: { kind: 'guest', label: 'Rita' } })).toBe(true);
    t.hive.setSettings({ permissions: 'all' });
    expect(t.toolbox.needsApproval('write_file', { path: 'new.txt', content: 'x' })).toBe(true);
    expect(t.bus.state.settings.approvalMode).toBe(true);
  });
});

describe('no questions that block the job', () => {
  it('goes on with the brief and the question card without waiting, and says the assumptions', async () => {
    const respond = (messages, options) => common(messages, options) || (steps(messages) === 0
      ? { tool: 'write_file', args: { path: 'index.html', content: PAGE } }
      : { tool: 'done', args: { summary: 'page written' } });
    const t = setup(respond, { refine: true });
    try {
      const { jobId, done } = t.hive.createJob({ request: 'a notes app where I save my notes and recipes' });
      await done;
      const job = t.bus.state.jobs.find((j) => j.id === jobId);
      expect(job.status).toBe('done');
      expect(t.bus.events.some((e) => e.type === 'crew.question')).toBe(false);
      const approved = t.bus.events.find((e) => e.type === 'brief.approved');
      expect(approved.data.by).toBe('auto');
      expect(chatText(t.bus)).toMatch(/assum/i);
    } finally { t.close(); }
  });
});

describe('a reply cut by the token limit', () => {
  it('saves the part of the file that was written and lets the model continue it with append_file', async () => {
    const head = PAGE.slice(0, PAGE.indexOf('<main'));
    const tail = PAGE.slice(PAGE.indexOf('<main'));
    let cut = false;
    const respond = (messages, options) => {
      const c = common(messages, options);
      if (c) return c;
      const last = lastUser(messages);
      if (!cut) {
        cut = true;
        // What a grammar bound model leaves when maxTokens ends the answer in the middle of the content.
        const text = JSON.stringify({ thought: 'write the page', tool: 'write_file', args: { path: 'index.html', content: `${head}<main class="px-6"><p` } }).slice(0, -4);
        throw Object.assign(new Error('the model answer did not match the schema: the answer was cut off at the reply limit of 1500 tokens'), { code: 'invalid_json', truncated: true, text });
      }
      if (/Continue index\.html with append_file/.test(last)) return { tool: 'append_file', args: { path: 'index.html', content: tail } };
      return { tool: 'done', args: { summary: 'index.html is complete' } };
    };
    const t = setup(respond);
    try {
      const { jobId, done } = t.hive.createJob({ request: 'A landing page for Crumb' });
      await done;
      expect(t.bus.state.jobs.find((j) => j.id === jobId).status).toBe('done');
      expect(t.ws.read('index.html')).toBe(PAGE);
    } finally { t.close(); }
  });
});

describe('an answer that is not JSON', () => {
  it('tells the model what was wrong and goes on when the next answer is a valid action', async () => {
    const seen = { prose: 0, hinted: false };
    const respond = (messages, options) => {
      const c = common(messages, options);
      if (c) return c;
      if (taskOf(messages) !== 'Build the site') return { tool: 'done', args: { summary: 'ok' } };
      const last = lastUser(messages);
      if (!seen.prose) {
        seen.prose++;
        // What a model without a grammar often says instead of an action.
        return 'Sure! I will build a beautiful landing page with Tailwind for the bakery.';
      }
      if (/not one valid JSON action/.test(last)) {
        seen.hinted = true;
        return { thought: 'write the page', tool: 'write_file', args: { path: 'index.html', content: PAGE } };
      }
      return { tool: 'done', args: { summary: 'index.html written' } };
    };
    const t = setup(respond);
    try {
      const { jobId, done } = t.hive.createJob({ request: 'A landing page for Crumb' });
      await done;
      expect(seen.hinted).toBe(true);
      expect(t.bus.state.jobs.find((j) => j.id === jobId).status).toBe('done');
      expect(t.ws.read('index.html')).toBe(PAGE);
    } finally { t.close(); }
  });
});

describe('a failed model is said in plain words, never replaced by a skeleton', () => {
  const failing = (messages, options) => {
    const c = common(messages, options);
    if (c) return c;
    throw Object.assign(new Error('the model answer did not match the schema: $.tool must be "done"'), { code: 'invalid_json', text: 'I think we should build' });
  };

  it('a site whose model fails gets the starter page with the person\'s words, and the chat says so plainly', async () => {
    const t = setup(failing);
    try {
      const { jobId, done } = t.hive.createJob({ request: 'A landing page for a bakery called Crumb, with the menu and the opening hours' });
      await done;
      const job = t.bus.state.jobs.find((j) => j.id === jobId);
      expect(job.status).toBe('done');
      expect(t.ws.list().map((f) => f.path).sort()).toEqual(['index.html', 'script.js', 'style.css']);
      const html = t.ws.read('index.html');
      expect(html).toContain('<h1>Crumb</h1>');
      expect(html).toContain('href="style.css"');
      expect(html).toMatch(/The menu|Opening hours/i);
      const said = chatText(t.bus);
      expect(said).toContain('from the starter page, with your words');
      expect(said).toContain('its answers were not in the format the crew can read');
      expect(said).not.toMatch(/schema|\$\.tool/);
    } finally { t.close(); }
  });

  it('reproduces the old fallback: a game request got the offline game skeleton, and now says it is only the template', async () => {
    const t = setup(failing);
    try {
      const { jobId, done } = t.hive.createJob({ request: 'make a snake game for the browser' });
      await done;
      // The skeleton is still written (it is the starting point), but the job is not done with it.
      expect(t.ws.list().map((f) => f.path)).toContain('src/game.js');
      const job = t.bus.state.jobs.find((j) => j.id === jobId);
      expect(job.status).toBe('failed');
      expect(chatText(t.bus)).toContain('only the starting template, not what you asked for');
    } finally { t.close(); }
  });

  it('a crew that answers done without touching the skeleton fails the job too', async () => {
    const lazy = (messages, options) => common(messages, options) || { thought: 'the skeleton already does it', tool: 'done', args: { summary: 'kept the skeleton' } };
    const t = setup(lazy);
    try {
      const { jobId, done } = t.hive.createJob({ request: 'make a snake game for the browser' });
      await done;
      expect(t.bus.state.jobs.find((j) => j.id === jobId).status).toBe('failed');
      expect(chatText(t.bus)).toContain('did not change the starting template');
    } finally { t.close(); }
  });
});

describe('a job whose tasks fail says why, not only how many', () => {
  it('names the first failed task and its reason', async () => {
    // A model that keeps listing files and never writes or finishes: the task ends with no result.
    const respond = (messages, options) => common(messages, options) || { thought: 'look around', tool: 'list_files', args: {} };
    const t = setup(respond);
    try {
      const { jobId, done } = t.hive.createJob({ request: 'A command line tool that counts the words of a text file' });
      await done;
      const job = t.bus.state.jobs.find((j) => j.id === jobId);
      expect(job.status).toBe('failed');
      expect(job.error).toMatch(/^\d+ tasks failed \(.+: no result after \d+ turns\)$/);
    } finally { t.close(); }
  });
});
