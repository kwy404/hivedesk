// `hivedesk .` and `hivedesk <folder or file>`: the command line takes paths (and file:// links from the Linux
// file managers), hands them to a running HiveDesk (folder.open through <home>/engine.json), and a running desktop
// window gets them with its focus request ("Open with HiveDesk", a second start of the app).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { parseArgs, splitCommand } from '../../src/cli.js';
import { focusRunning } from '../../desktop/instance.js';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');
const tmps = [];
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-dc-cli-'))); tmps.push(d); return d; };
afterAll(() => { for (const d of tmps) fs.rmSync(d, { recursive: true, force: true }); });

describe('paths on the command line', () => {
  it('takes folders, files and file links, and still refuses unknown words', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
    expect(parseArgs([dir]).paths).toEqual([dir]);
    expect(parseArgs([pathToFileURL(path.join(dir, 'a.txt')).href, '--no-open']).paths).toEqual([path.join(dir, 'a.txt')]);
    expect(splitCommand([dir])).toEqual({ command: 'start', rest: [dir] });
    expect(splitCommand(['.'])).toEqual({ command: 'start', rest: ['.'] });
    expect(() => splitCommand(['nope-not-a-folder'])).toThrow(/unknown command/);
    expect(() => parseArgs(['nope-not-a-folder'])).toThrow(/unexpected argument/);
  });

  it('hands the folder to the HiveDesk that already runs, then exits', async () => {
    const home = tmp();
    const dir = tmp();
    const token = 'ab'.repeat(16);
    const got = [];
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        const ok = req.headers.authorization === `Bearer ${token}`;
        const b = body ? JSON.parse(body) : {};
        if (b.type) got.push(b);
        res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
        res.end(JSON.stringify(ok ? { ok: true, result: b.type === 'folder.open' ? { root: b.data.path } : { pong: true } } : { ok: false }));
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    fs.writeFileSync(path.join(home, 'token'), token);
    fs.writeFileSync(path.join(home, 'engine.json'), JSON.stringify({ v: 1, pid: process.pid, port: srv.address().port, dir: home }));
    const r = await new Promise((resolve) => execFile(process.execPath, [CLI, dir, '--no-open'], { env: { ...process.env, HIVEDESK_HOME: home }, timeout: 60000 }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })));
    srv.close();
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('opened');
    expect(got.map((g) => g.type)).toEqual(['ping', 'folder.open']);
    expect(got[1].data).toEqual({ path: dir, from: 'cli' });
  }, 90000);

  it('a running desktop window gets the paths with its focus request', async () => {
    const home = tmp();
    const file = path.join(home, 'desktop', 'instance.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ pid: 999999, port: 1, token: 't' }));
    const sent = [];
    const r = await focusRunning(file, { alive: () => true, open: ['/x/site'], fetchImpl: async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; } });
    expect(r.port).toBe(1);
    expect(sent).toEqual([{ start: null, open: ['/x/site'] }]);
  });
});
