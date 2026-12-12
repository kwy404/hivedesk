// Smoke stage "devpro": the commands the Dev mode code project window (ui/devpro) uses, against the coding engine of
// the packaged app, on a temporary project made by this driver. It checks:
//   1. code.open indexes the folder and code.tree lists its files; code.read gives a file's text;
//   2. code.write saves an edit (with a checkpoint), and code.exec runs `node main.js` in the project: exit code 0,
//      the edited text in its output, and the same output as live code.event frames;
//   3. a change kept for review (code.write review) leaves the disk alone, code.changes shows it as a diff in two
//      parts, one accepted and one rejected with code.decide, and code.apply writes only the accepted part;
//   4. code.undo puts the file back as it was before the apply;
//   5. a command that writes outside the project asks first (code.confirm), and a no means it does not run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default async function stage(ctx) {
  const { client, log } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : Object.assign(new Error(msg), { detail }); };
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  const detail = { os: `${process.platform}-${process.arch}` };
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-devpro-')));
  const outside = path.join(os.tmpdir(), `hd-smoke-devpro-outside-${process.pid}.txt`);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8').replace(/\r\n/g, '\n');
  write('main.js', "const name = require('./name.js');\nconsole.log('hello from ' + name);\n");
  write('name.js', "module.exports = 'the project';\n");
  write('src/util.js', 'module.exports = { one: 1 };\n');
  write('package.json', JSON.stringify({ name: 'smoke-devpro', version: '1.0.0', private: true, scripts: { start: 'node main.js' } }, null, 2));

  const ws = await client.connect();
  const frames = [];
  const off = client.on((type, data) => { if (type === 'code.event' || type === 'code.confirm') frames.push({ type, data }); });
  try {
    // 1. open, tree, read
    const o = await cmd('code.open', { root: dir });
    detail.open = { root: o.root, files: o.stats?.files, checks: o.checks };
    // Windows temp folders can come back in their short 8.3 form (RUNNER~1) on one side and long on the other
    const same = (a, b) => { const n = (x) => { let r = path.resolve(x); try { r = fs.realpathSync.native(r); } catch { /* keep */ } return process.platform === 'win32' ? r.toLowerCase() : r; }; return n(a) === n(b); };
    if (!same(o.root, dir)) fail('code.open opened another folder', o);
    if (o.stats?.files !== 4) fail(`code.open counted ${o.stats?.files} files, expected 4`, o.stats);
    const tree = await cmd('code.tree', { root: dir, depth: 4 });
    const names = (tree.children || []).map((c) => c.name).sort();
    if (names.join(',') !== 'main.js,name.js,package.json,src') fail('code.tree does not list the project files', names);
    const r0 = await cmd('code.read', { root: dir, path: 'main.js' });
    if (!r0.text.includes('hello from')) fail('code.read did not give the file text', r0);

    // 2. edit and run
    const saved = await cmd('code.write', { root: dir, path: 'name.js', text: "module.exports = 'HiveDesk';\n" });
    if (!saved.checkpoint || read('name.js') !== "module.exports = 'HiveDesk';\n") fail('code.write did not save the edit with a checkpoint', saved);
    const ran = await cmd('code.exec', { root: dir, command: 'node main.js' }, 180000);
    detail.run = { exitCode: ran.exitCode, stdout: String(ran.stdout || '').slice(0, 200), stderr: String(ran.stderr || '').slice(0, 300), ms: ran.ms, refused: ran.refused };
    if (ran.refused) fail('running node main.js inside the project was refused', detail.run);
    if (ran.exitCode !== 0 || !String(ran.stdout).includes('hello from HiveDesk')) fail('node main.js did not print the edited text', detail.run);
    if (ws === 'open') {
      const t = Date.now() + 5000;
      while (Date.now() < t && !frames.some((f) => f.data?.type === 'output' && String(f.data.text).includes('hello from HiveDesk'))) await new Promise((r) => setTimeout(r, 100));
      if (!frames.some((f) => f.data?.type === 'output' && String(f.data.text).includes('hello from HiveDesk'))) fail('the run output did not arrive as live code.event frames');
    } else detail.liveFrames = `not checked (socket ${ws})`;

    // 3. a change for review: diff, accept one part, reject the other, apply
    const before = read('main.js');
    const proposed = `// says hello\n${before}console.log('bye');\n`;
    await cmd('code.write', { root: dir, path: 'main.js', text: proposed, review: true });
    if (read('main.js') !== before) fail('a change kept for review reached the disk before it was accepted');
    const view = await cmd('code.changes', { root: dir });
    const f = (view.files || []).find((x) => x.path === 'main.js');
    detail.diff = f ? { kind: f.kind, added: f.added, removed: f.removed, hunks: f.hunks.length } : null;
    if (!f || f.hunks.length !== 2 || !String(f.patch).includes("+console.log('bye');")) fail('code.changes does not show the change as a diff in two parts', detail.diff);
    await cmd('code.decide', { root: dir, file: 'main.js', hunk: f.hunks[0].id, decision: 'accept' });
    await cmd('code.decide', { root: dir, file: 'main.js', hunk: f.hunks[1].id, decision: 'reject' });
    const applied = await cmd('code.apply', { root: dir });
    if (read('main.js') !== `// says hello\n${before}`) fail('code.apply did not write exactly the accepted part', { applied, now: read('main.js') });

    // 4. undo
    await cmd('code.undo', { root: dir, id: applied.checkpoint });
    if (read('main.js') !== before) fail('code.undo did not put the file back');

    // 5. outside the project: a question, and a no
    if (ws === 'open') {
      const asked = client.waitFor({ label: 'code.confirm', ms: 60000, test: (type, d) => (type === 'code.confirm' ? d : null) });
      const p = cmd('code.exec', { root: dir, command: `node -e "require('fs').writeFileSync(process.argv[1], 'x')" ${JSON.stringify(outside)}` }, 180000);
      const q = await asked;
      await cmd('code.answer', { id: q.id, yes: false });
      const r = await p;
      detail.outside = { kind: q.kind, refused: r.refused };
      if (!r.refused || fs.existsSync(outside)) fail('a command writing outside the project ran without a yes', detail.outside);
    } else detail.outside = `not checked (socket ${ws})`;

    log(`devpro: run ${detail.run.ms} ms, diff ${detail.diff.hunks} parts, outside ${detail.outside?.refused ? 'refused' : detail.outside}`);
    return { ok: true, detail };
  } finally {
    off();
    await cmd('code.close', { root: dir }).catch(() => {});
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp folder */ }
    try { fs.rmSync(outside, { force: true }); } catch { /* never made */ }
  }
}
