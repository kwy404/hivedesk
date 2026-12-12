import http from 'node:http';
// The canvas fed by a real crew run with the fake brain: steps come from the bus as the agents work
// (thoughts, pops, frames, style targets, the QA review), the timeline lists the agents with their
// colors and the files, the frame server serves the page with the bridge and replays every version,
// and a click on the canvas becomes a change request for the right agent.
import { describe, it, expect, afterEach } from 'vitest';
import path from 'node:path';
import { EventBus } from '../../src/bus.js';
import { Scheduler } from '../../src/crew/scheduler.js';
import { Hive } from '../../src/crew/engine.js';
import { ToolBox, Workspace } from '../../src/tools/index.js';
import { Approvals } from '../../src/tools/approvals.js';
import { PlaybookStore } from '../../src/playbooks/index.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import devPlugin from '../../src/crew/dev/index.js';
import canvasPlugin, { askText, suggestWorker } from '../../src/canvas/index.js';
import { tmpDir } from '../helpers.js';

const PAGE1 = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Crumb</title><link rel="stylesheet" href="/styles.css"></head>
<body><header class="site-header"><h1>Crumb</h1></header>
<section id="hero"><h2>Fresh bread</h2><button class="btn">Order</button></section>
<script src="script.js"></script></body></html>`;
const PAGE2 = PAGE1.replace('</section>', '</section>\n<section id="menu"><div class="card"><h3>Sourdough</h3></div></section>');

const lastUser = (messages) => [...messages].reverse().find((m) => m.role === 'user')?.content || '';
const taskOf = (messages) => (messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n').match(/Your task: ([^\n]+)/) || [])[1];

function respond() {
  const n = { design: 0, code: 0 };
  return (messages, options) => {
    const props = options.schema?.properties || {};
    if (props.tasks) {
      return { summary: 'Designer lays out the page, Dev adds the script and the API, QA checks.', tasks: [
        { title: 'Lay out the page', detail: 'index.html and styles.css', assignee: 'designer', dependsOn: [] },
        { title: 'Add the script and the API', detail: 'script.js and server.js', assignee: 'dev', dependsOn: [1] },
        { title: 'Check the work', detail: 'Run the checks.', assignee: 'qa', dependsOn: [2] }
      ] };
    }
    if (props.improvedPrompt) return { improvedPrompt: 'A bakery page.', nextPrompts: [] };
    if (props.domain) return { domain: 'web', confidence: 'low' };
    if (props.intent) return { intent: 'request', confidence: 'high' };
    if (props.questions) return { questions: [] };
    if (/You are QA/.test(messages[0]?.content || '')) return { thought: 'the hero button has no focus style', tool: 'report', args: { passed: true, findings: [] } };
    const task = taskOf(messages);
    if (task === 'Lay out the page') {
      return [
        { thought: 'montando o hero e o cabecalho', tool: 'write_file', args: { path: 'index.html', content: PAGE1 } },
        { thought: 'read the old stylesheet first', tool: 'read_file', args: { path: 'styles.css' } },
        { thought: 'ajustando o grid do hero', tool: 'edit_file', args: { path: 'styles.css', search: 'body { margin: 0 }', replace: 'body { margin: 0 }\n#hero { display: grid; gap: 1rem }\n.btn:hover { opacity: .9 }' } },
        { thought: 'adding the menu section', tool: 'write_file', args: { path: 'index.html', content: PAGE2 } },
        { tool: 'done', args: { summary: 'page laid out' } }
      ][n.design++] || { tool: 'done', args: { summary: 'ok' } };
    }
    if (task === 'Add the script and the API') {
      if (/^Result/.test(lastUser(messages)) || n.code > 0) {
        return [
          null,
          { thought: 'a tiny API for orders', tool: 'write_file', args: { path: 'server.js', content: 'import http from "node:http";\nhttp.createServer((q, s) => s.end("ok")).listen(3000);\n' } },
          { tool: 'done', args: { summary: 'script and API' } }
        ][n.code++] || { tool: 'done', args: { summary: 'ok' } };
      }
      n.code++;
      return { thought: 'wiring the order button', tool: 'write_file', args: { path: 'script.js', content: 'document.querySelector(".btn").addEventListener("click", () => alert("ok"));\n' } };
    }
    return { tool: 'done', args: { summary: 'ok' } };
  };
}

let cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0)) await fn(); });

function setup() {
  const dir = tmpDir('hivedesk-canvas-');
  const bus = new EventBus();
  bus.emit('settings.changed', { refine: false });
  const scheduler = new Scheduler(bus);
  const approvals = new Approvals(bus);
  const ws = new Workspace(path.join(dir, 'ws'));
  const toolbox = new ToolBox({ workspace: ws, bus, approvals });
  const hive = new Hive({ bus, scheduler, toolbox, approvals, playbooks: new PlaybookStore(null), maxTurns: 12 });
  hive.init();
  const commands = new Map();
  const routes = new Map();
  const server = { command: (t, fn) => commands.set(t, fn), route: (m, p, fn) => routes.set(`${m} ${p}`, fn) };
  const dev = devPlugin({ bus, hive, toolbox, server });
  const canvas = canvasPlugin({ bus, hive, toolbox, server });
  const live = [];
  bus.onLive((type, data) => live.push({ type, data }));
  scheduler.addBrain(createFakeBrain({ respond: respond() }));
  cleanup.push(async () => { dev.close(); await canvas.close(); await scheduler.close?.(); });
  return { bus, ws, hive, commands, routes, canvas, live };
}

// fetch() drops a custom Host header, so the request goes through node:http
const get = (origin, p, host) => new Promise((resolve, reject) => {
  const u = new URL(origin);
  const req = http.request({ host: u.hostname, port: u.port, path: p, headers: host ? { host } : {} }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || null, text }));
  });
  req.on('error', reject);
  req.end();
});

describe('the live build canvas fed by the crew', () => {
  it('streams real steps, lists agents and files, and serves and replays the real page', async () => {
    const t = setup();
    t.ws.write('styles.css', 'body { margin: 0 }\n');
    const { jobId, done } = t.hive.createJob({ request: 'A page for Crumb bakery' });
    await done;
    expect(t.bus.state.jobs.find((j) => j.id === jobId).status).toBe('done');

    const steps = t.live.filter((l) => l.type === 'canvas.step').map((l) => l.data.step);
    // the thoughts are the agents' own, from the action they took
    const thoughts = steps.filter((s) => s.kind === 'think').map((s) => s.text);
    expect(thoughts).toContain('ajustando o grid do hero');
    expect(thoughts).toContain('montando o hero e o cabecalho');
    const writes = steps.filter((s) => s.kind === 'write');
    const firstPage = writes.find((s) => s.path === 'index.html');
    expect(firstPage.workerId).toBe('designer');
    expect(firstPage.frames.map((f) => f.css)).toEqual(['header.site-header', '#hero']);
    const style = writes.find((s) => s.path === 'styles.css');
    expect(style.targets.map((x) => x.css)).toEqual(['#hero', '.btn']);
    const second = writes.filter((s) => s.path === 'index.html')[1];
    expect(second.pops.map((p) => p.css)).toEqual(['#menu']);
    const server = writes.find((s) => s.path === 'server.js');
    expect(server.zone).toBe('files');
    expect(server.workerId).toBe('dev');
    const script = writes.find((s) => s.path === 'script.js');
    expect(script.targets).toEqual([{ css: '.btn' }]);
    expect(steps.some((s) => s.kind === 'read' && s.path === 'styles.css')).toBe(true);
    expect(steps.some((s) => s.kind === 'review' && s.workerId === 'qa')).toBe(true);
    // the job's end comes after every write (the lead's closing message may follow it)
    const end = steps.findIndex((s) => s.kind === 'end');
    expect(end).toBeGreaterThan(steps.findLastIndex((s) => s.kind === 'write'));
    const live = t.live.find((l) => l.type === 'canvas.step' && l.data.step.workerId === 'designer');
    expect(live.data.agent).toMatchObject({ id: 'designer', name: 'Designer' });
    expect(live.data.agent.color).toMatch(/^#/);

    const tl = await t.commands.get('canvas.timeline')({});
    expect(tl.job.id).toBe(jobId);
    expect(tl.entry).toBe('index.html');
    expect(tl.agents.map((a) => a.id)).toEqual(expect.arrayContaining(['mel', 'designer', 'dev', 'qa']));
    expect(tl.files.map((f) => f.path).sort()).toEqual(['index.html', 'script.js', 'server.js', 'styles.css']);
    expect(tl.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    // the live page has the bridge, and every version can be replayed
    const live1 = await get(tl.origin, '/');
    expect(live1.status).toBe(200);
    expect(live1.text).toContain('<script src="/__canvas/bridge.js"></script>');
    expect(live1.text).toContain('id="menu"');
    const v1 = await get(tl.origin, `/__v/${firstPage.seq}/index.html`);
    expect(v1.text).not.toContain('id="menu"');
    expect(v1.text).toContain(`href="/__v/${firstPage.seq}/styles.css"`);
    expect(v1.text).toContain('/__canvas/bridge.js');
    // styles.css before the designer touched it: the content seeded from the disk
    const oldCss = await get(tl.origin, `/__v/${firstPage.seq}/styles.css`);
    expect(oldCss.text).toBe('body { margin: 0 }\n');
    expect(oldCss.type).toMatch(/text\/css/);
    const newCss = await get(tl.origin, `/__v/${style.seq}/styles.css`);
    expect(newCss.text).toContain('#hero');
    // server.js did not exist at the first step
    expect((await get(tl.origin, `/__v/${firstPage.seq}/server.js`)).status).toBe(404);
    expect((await get(tl.origin, '/__canvas/bridge.js')).text).toContain('__hdCanvas');
    // a path that tries to leave the workspace never reaches the disk outside it (an extensionless path
    // falls back to the page, like a single page app)
    for (const p of ['/../../etc/passwd', '/..%2f..%2fetc%2fpasswd', '/__workspace/..%2f..%2fetc%2fpasswd']) {
      expect((await get(tl.origin, p)).text).not.toMatch(/root:/);
    }
    expect((await get(tl.origin, '/__workspace/..%2f..%2fetc%2fhosts.txt')).status).toBe(404);
    expect((await get(tl.origin, '/x', 'evil.example:80')).status).toBe(403);
    expect((await get(tl.origin, '/__v/1/.hivedesk/x')).status).toBe(404);

    // a click on the button after the job: a new job led by the agent who wrote it
    const ask = await t.commands.get('canvas.ask')({ text: 'make it bigger', path: 'index.html', target: { css: '.btn', n: 0, label: 'Order', text: 'Order' } });
    expect(ask.mode).toBe('job');
    expect(ask.workerId).toBe('designer');
    const job = t.bus.state.jobs.find((j) => j.id === ask.jobId);
    expect(job.request).toContain('.btn');
    expect(job.request).toContain('make it bigger');
    expect(t.live.some((l) => l.type === 'canvas.asked' && l.data.jobId === ask.jobId)).toBe(true);
    await expect(t.commands.get('canvas.ask')({ text: '  ' })).rejects.toMatchObject({ code: 'bad_request' });
    t.hive.cancelJob(ask.jobId);
  });

  it('serves its strings and rebuilds the canvas from the log after a restart', async () => {
    const t = setup();
    const { done } = t.hive.createJob({ request: 'A page' });
    await done;
    const res = { head: null, body: '', writeHead(s, h) { this.head = [s, h]; }, end(b) { this.body = b; } };
    t.routes.get('GET /api/canvas/strings')({}, res, new URL('http://x/api/canvas/strings?lang=pt-BR'));
    expect(JSON.parse(res.body)['canvas.title']).toBeTruthy();
    const again = canvasPlugin({ bus: t.bus, hive: t.hive, toolbox: { ws: t.ws }, server: { command: () => {} }, config: { listen: false } });
    const tl = again.model.timeline();
    expect(tl.steps.some((s) => s.kind === 'write' && s.path === 'index.html')).toBe(true);
    await again.close();
  });
});

describe('asking an agent from the canvas', () => {
  it('writes a precise request and picks the agent who last wrote the element', () => {
    const text = askText({ text: 'trocar a cor', path: 'index.html', target: { css: '#hero', n: 0, label: 'hero', text: 'Fresh bread' } });
    expect(text).toContain('#hero');
    expect(text).toContain('Fresh bread');
    expect(text).toContain('trocar a cor');
    const area = askText({ text: 'more space', targets: [{ css: '.card', label: 'card' }] });
    expect(area).toContain('area the user marked');
    const steps = [{ kind: 'write', workerId: 'dev', targets: [{ css: '#hero', n: 0 }] }, { kind: 'write', workerId: 'writer', pops: [{ css: '.card', n: 1 }] }];
    expect(suggestWorker(steps, { css: '#hero', n: 0 }, ['mel', 'dev', 'designer', 'writer'])).toBe('dev');
    expect(suggestWorker(steps, { css: '.card', n: 1 }, ['mel', 'dev', 'designer', 'writer'])).toBe('writer');
    expect(suggestWorker(steps, { css: 'footer' }, ['mel', 'dev', 'designer'])).toBe('designer');
  });

  it('sends a note to the running job instead of starting another', async () => {
    const notes = [];
    const bus = new EventBus();
    bus.emit('crew.hired', { worker: { id: 'designer', name: 'Designer', role: 'UI', color: '#FF7AB6' } });
    bus.emit('job.created', { job: { id: 'j_1', request: 'x', status: 'planning', taskIds: [] } }, { jobId: 'j_1' });
    const commands = new Map();
    const hive = { addNote: (jobId, w, text) => { notes.push({ jobId, w, text }); return true; }, createJob: () => { throw new Error('no'); } };
    const c = canvasPlugin({ bus, hive, toolbox: { ws: { root: tmpDir('hivedesk-canvas-') } }, server: { command: (n, fn) => commands.set(n, fn) }, config: { listen: false } });
    const r = await commands.get('canvas.ask')({ text: 'menos espaco', target: { css: 'section.menu', n: 0 } });
    expect(r).toMatchObject({ mode: 'note', jobId: 'j_1', workerId: 'designer' });
    expect(notes[0].text).toContain('section.menu');
    await c.close();
  });
});
