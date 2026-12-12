// Smoke stage "openfolder": opening folders like a real editor, against the packaged app (src/devchat). It checks:
//   1. `hivedesk <folder>` from the packaged CLI, while the engine runs, hands the folder to the running app:
//      the command prints that it opened it, folder.recent lists it and a folder.open live frame came;
//   2. the live file watcher: after folder.watch, a file created on disk by this driver arrives as a
//      folder.changed frame, and one removed arrives too;
//   3. a git link pasted in the chat is cloned: a local bare repository with two commits, given as a file://
//      link inside a sentence, is found by git.find and cloned shallow by git.clone (one commit, .git/shallow),
//      its files are there and the project description names its stack;
//   4. the file tree actions: newFile and rename on disk, and "show in file manager" gives the command for this
//      system without running it (dry).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tools, collect, waitUntil } from '../lib/stage.mjs';

const same = (a, b) => {
  const n = (x) => { let r = path.resolve(String(x || '')); try { r = fs.realpathSync.native(r); } catch { /* keep */ } return process.platform === 'win32' ? r.toLowerCase() : r; };
  return n(a) === n(b);
};

function run(file, args, env, ms = 60000) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    const timer = setTimeout(() => child.kill(), ms);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, out: String(err.message) }); });
  });
}

export default async function stage(ctx) {
  const { client, log } = ctx;
  const { fail, cmd } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-open-')));
  const project = path.join(tmp, 'my site');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><title>Hi</title><h1>Hi</h1>\n');
  const ws = await client.connect();
  const frames = collect(client, (type) => ['folder.open', 'folder.changed', 'git.clone'].includes(type));
  try {
    const info = await cmd('folder.info', {});
    const home = ctx.home || info.home;
    detail.info = { home, platform: info.platform, actions: info.actions, integration: info.integration };
    if (!home) fail('folder.info gave no home folder');

    // 1. hivedesk <folder> from the packaged CLI
    const cli = path.join(ctx.app, 'src', 'cli.js');
    const r = await run(ctx.node || process.execPath, [cli, project, '--no-open'], { HIVEDESK_HOME: home }, 90000);
    detail.cli = { code: r.code, out: r.out.trim().slice(-400) };
    if (r.code !== 0 || !/opened .* in the running HiveDesk/.test(r.out)) fail('`hivedesk <folder>` did not hand the folder to the running app', detail.cli);
    const recent = await cmd('folder.recent', {});
    if (!(recent.recent || []).some((x) => same(x.root, project))) fail('the folder given to the CLI is not in folder.recent', recent);
    if (ws === 'open') {
      const f = await waitUntil(() => frames.list.find((x) => x.type === 'folder.open' && same(x.data?.root, project) && x.data?.from === 'cli'), 10000);
      if (!f) fail('no folder.open live frame came for the folder given to the CLI', frames.list.slice(-5));
    } else detail.openFrame = `not checked (socket ${ws})`;

    // 2. the live watcher
    const w = await cmd('folder.watch', { root: project });
    detail.watch = { mode: w.mode };
    await new Promise((res) => setTimeout(res, 600));
    fs.writeFileSync(path.join(project, 'made-outside.txt'), 'made by another program\n');
    if (ws === 'open') {
      const f = await waitUntil(() => frames.list.find((x) => x.type === 'folder.changed' && (x.data?.changes || []).some((c) => c.path === 'made-outside.txt' && c.type === 'add')), 15000);
      if (!f) fail('a file created on disk did not arrive through the watcher', frames.list.slice(-5));
      fs.rmSync(path.join(project, 'made-outside.txt'));
      const g = await waitUntil(() => frames.list.find((x) => x.type === 'folder.changed' && (x.data?.changes || []).some((c) => c.path === 'made-outside.txt' && c.type === 'remove')), 15000);
      if (!g) fail('a file removed on disk did not arrive through the watcher');
    } else detail.watchFrames = `not checked (socket ${ws})`;
    await cmd('folder.unwatch', { root: project });

    // 3. a pasted git link is cloned, shallow
    const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
    if (git.status !== 0) detail.clone = 'skipped: git is not installed on this runner';
    else {
      const src = path.join(tmp, 'src');
      const bare = path.join(tmp, 'hello.git');
      const g = (args, cwd) => { const x = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Smoke', GIT_AUTHOR_EMAIL: 'smoke@example.com', GIT_COMMITTER_NAME: 'Smoke', GIT_COMMITTER_EMAIL: 'smoke@example.com' } }); if (x.status !== 0) fail(`git ${args[0]} failed`, x.stderr); return x.stdout; };
      fs.mkdirSync(src);
      g(['init', '-q'], src);
      fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'hello', scripts: { start: 'node index.js' } }));
      fs.writeFileSync(path.join(src, 'index.js'), "console.log('one');\n");
      g(['add', '.'], src);
      g(['commit', '-q', '-m', 'one'], src);
      fs.writeFileSync(path.join(src, 'index.js'), "console.log('two');\n");
      g(['commit', '-q', '-am', 'two'], src);
      g(['clone', '-q', '--bare', src, bare], tmp);
      const link = pathToFileURL(bare).href;
      const found = await cmd('git.find', { text: `please bring ${link} to my computer` });
      if (!(found.urls || []).includes(link)) fail('git.find did not find the pasted link', { link, found });
      const parent = path.join(tmp, 'projects');
      const c = await cmd('git.clone', { url: link, parent }, 300000);
      const count = g(['rev-list', '--count', 'HEAD'], c.root).trim();
      detail.clone = { root: c.root, commits: count, shallow: fs.existsSync(path.join(c.root, '.git', 'shallow')), stack: c.project?.stack, kind: c.kind };
      if (!fs.readFileSync(path.join(c.root, 'index.js'), 'utf8').includes('two')) fail('the clone does not have the newest files', detail.clone);
      if (count !== '1' || !detail.clone.shallow) fail('the clone is not shallow (one commit)', detail.clone);
      if (!/node/i.test(String(c.project?.stack || ''))) fail('the cloned project was not described', c.project);
      const rec = await cmd('folder.recent', {});
      if (!(rec.recent || []).some((x) => same(x.root, c.root))) fail('the cloned project is not in folder.recent');
    }

    // 4. tree actions
    const nf = await cmd('folder.fs', { root: project, op: 'newFile', path: '', name: 'notes.md' });
    if (!fs.existsSync(path.join(project, 'notes.md'))) fail('newFile did not create the file', nf);
    await cmd('folder.fs', { root: project, op: 'rename', path: 'notes.md', to: 'todo.md' });
    if (!fs.existsSync(path.join(project, 'todo.md')) || fs.existsSync(path.join(project, 'notes.md'))) fail('rename did not rename the file');
    const rv = await cmd('folder.fs', { root: project, op: 'reveal', path: 'todo.md', dry: true });
    detail.reveal = rv.command;
    const expected = { win32: /explorer/i, darwin: /^open$/, linux: /xdg-open|nautilus|dolphin|nemo|thunar|caja|dbus-send|gio/ }[process.platform];
    // a Linux runner without a desktop has no file manager at all: the action is then offered disabled
    if (!rv.command && process.platform === 'linux' && !info.actions?.reveal) detail.reveal = 'no file manager on this runner (the menu item is disabled)';
    else if (!rv.command?.cmd || (expected && !expected.test(path.basename(rv.command.cmd)))) fail('"show in file manager" does not use the system file manager', rv);

    log(`openfolder: cli ok, watcher ${detail.watch.mode}, clone ${typeof detail.clone === 'string' ? detail.clone : `${detail.clone.commits} commit`}, reveal ${detail.reveal?.cmd || detail.reveal}`);
    return { ok: true, detail };
  } finally {
    frames.off();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* a watcher still holds it on Windows */ }
  }
}
