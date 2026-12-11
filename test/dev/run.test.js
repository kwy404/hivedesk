// The developer terminal: real tools in the project folder, && chains, cd inside the folder only, what
// reaches outside is flagged, servers go to the background, and a failure keeps the end of its output.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { planDevCommand, runDevCommand, splitChain, isServerCommand, isInstallCommand, serverUrl, keepEnds, ProcessTable, planCommand } from '../../src/tools/run.js';
import { formatRun } from '../../src/tools/index.js';
import { tmpDir, waitFor } from '../helpers.js';

describe('planning a developer command', () => {
  it('reproduces the 1.1 limit: installs, npx and chains were refused, so the crew never used the terminal', () => {
    for (const cmd of ['npm install', 'npx vite build', 'npm install && npm run build', 'python3 app.py', 'git init']) {
      expect(() => planCommand(cmd, process.cwd()), cmd).toThrow();
    }
  });

  it('allows package managers, build tools, python and git, with && chains', () => {
    const root = tmpDir();
    for (const cmd of ['npm install', 'npm run build', 'npx vite build', 'node app.js', 'npm install && npm run build', 'git init', 'git status']) {
      expect(() => planDevCommand(cmd, root), cmd).not.toThrow();
    }
    expect(planDevCommand('npm install && npm run build', root).steps).toHaveLength(2);
    expect(planDevCommand('npm install', root).install).toBe(true);
  });

  it('refuses other shell operators, unknown programs and cd outside the folder', () => {
    const root = tmpDir();
    fs.mkdirSync(path.join(root, 'app'));
    expect(() => splitChain('node a.js; rm -rf /')).toThrow(/shell operator/);
    expect(() => planDevCommand('cat a | sh', root)).toThrow();
    expect(() => planDevCommand('curl http://example.com', root)).toThrow(/not allowed/);
    expect(() => planDevCommand('rm -rf build', root)).toThrow(/not allowed/);
    expect(() => planDevCommand('cd .. && node a.js', root)).toThrow(/inside the project/);
    expect(() => planDevCommand('git config user.name x', root)).toThrow();
    expect(() => planDevCommand('git -c core.hooksPath=/tmp status', root)).toThrow();
    const cd = planDevCommand('cd app && node -v', root);
    expect(cd.steps[0].cwd).toBe(path.join(root, 'app'));
  });

  it('flags what reaches outside the project folder', () => {
    const root = tmpDir();
    expect(planDevCommand('npm run build', root).outside).toEqual([]);
    expect(planDevCommand('node ../other/script.js', root).outside[0]).toMatch(/outside the project/);
    expect(planDevCommand('npm install -g serve', root).outside[0]).toMatch(/whole computer/);
    expect(planDevCommand('git push origin main', root).outside[0]).toMatch(/outside this computer/);
    expect(planDevCommand('npm publish', root).outside[0]).toMatch(/publishes/);
    expect(planDevCommand('node /etc/passwd', root).outside).toHaveLength(1);
  });

  it('knows servers and installs', () => {
    expect(isServerCommand(['npm', 'run', 'dev'])).toBe(true);
    expect(isServerCommand(['npx', 'vite'])).toBe(true);
    expect(isServerCommand(['npx', 'vite', 'build'])).toBe(false);
    expect(isServerCommand(['python3', '-m', 'http.server'])).toBe(true);
    expect(isServerCommand(['npm', 'run', 'build'])).toBe(false);
    expect(isInstallCommand(['npm', 'ci'])).toBe(true);
    expect(isInstallCommand(['pip', 'install', 'flask'])).toBe(true);
    expect(serverUrl('\u001b[32m  Local:   http://localhost:5173/\u001b[0m')).toBe('http://localhost:5173/');
  });
});

describe('running a developer command', () => {
  it('runs a chain step by step and streams the output', async () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'a.js'), 'console.log("first")');
    fs.mkdirSync(path.join(root, 'sub'));
    fs.writeFileSync(path.join(root, 'sub', 'b.js'), 'console.log("second in " + require("path").basename(process.cwd()))');
    const seen = [];
    const r = await runDevCommand('node a.js && cd sub && node b.js', { cwd: root, onOutput: (s, t) => seen.push(t) });
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('first');
    expect(r.stdout).toContain('second in sub');
    expect(seen.join('')).toContain('second in sub');
  });

  it('stops a chain at the first failure and keeps the end of a long error output', async () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'bad.js'), 'for (let i = 0; i < 3000; i++) console.error("noise " + i); console.error("THE REAL ERROR: missing module"); process.exitCode = 2');
    fs.writeFileSync(path.join(root, 'never.js'), 'console.log("should not run")');
    const r = await runDevCommand('node bad.js && node never.js', { cwd: root });
    expect(r.exitCode).toBe(2);
    expect(r.stdout).not.toContain('should not run');
    expect(r.stderr).toContain('THE REAL ERROR');
    const text = formatRun(r);
    expect(text).toMatch(/^exit code 2: the command FAILED/);
    expect(text).toContain('THE REAL ERROR: missing module');
    expect(keepEnds('x'.repeat(50000) + 'END', 1000)).toMatch(/END$/);
  });

  it('finds a colored address printed in two pieces, as dev servers do', async () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'split.js'), [
      'const s = require("http").createServer((q, r) => r.end("ok")).listen(0, "127.0.0.1", () => {',
      '  process.stdout.write("  Local:   \\u001b[36mhttp://localhost:");',
      '  setTimeout(() => process.stdout.write("\\u001b[1m" + s.address().port + "\\u001b[22m/\\u001b[39m\\n"), 150);',
      '});'
    ].join('\n'));
    const table = new ProcessTable();
    const r = await runDevCommand('node split.js', { cwd: root, processes: table, background: true });
    expect(r.url).toMatch(/^http:\/\/localhost:\d+\/$/);
    table.stop(r.id);
  });

  it('leaves a server running in the background with its URL, and stops it', async () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'server.js'), 'const s = require("http").createServer((q, r) => r.end("ok")).listen(0, "127.0.0.1", () => console.log("ready at http://127.0.0.1:" + s.address().port + "/"));');
    const table = new ProcessTable();
    const ended = [];
    const r = await runDevCommand('node server.js', { cwd: root, processes: table, background: true, onExit: (e) => ended.push(e) });
    expect(r.background).toBe(true);
    expect(r.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(table.list()).toHaveLength(1);
    expect(table.server().url).toBe(r.url);
    expect(formatRun(r)).toContain(`stop_server {"id": "${r.id}"}`);
    expect(table.stop(r.id)).toBe(true);
    await waitFor(() => ended.length === 1);
    expect(ended[0]).toMatchObject({ background: true, stopped: true });
    expect(table.list()).toHaveLength(0);
  });

  it('times out a command that never ends', async () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'loop.js'), 'setInterval(() => {}, 1000)');
    const r = await runDevCommand('node loop.js', { cwd: root, timeout: 1000 });
    expect(r.timedOut).toBe(true);
    expect(formatRun(r)).toMatch(/timed out/);
  });
});
