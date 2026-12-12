// Smoke stage "tray": the always-on tray assistant of the PACKAGED desktop app (desktop/controller.js), with the
// real window runtime (the same one the "native" stage downloads) and a demo engine, in a child process run by
// the app's own Node.js from inside the package:
//   1. the window opens with its tray icon; the tray menu has Open, Ask, New chat, Look, Routines, Pause,
//      Pause everything and Quit
//   2. the window's close button (the same request the custom frame's X sends) hides the window: the engine,
//      the window runtime and the tray stay, and the engine still answers (with the token: every /api route,
//      /api/health included, needs it, as the tray and the floating assistant send it)
//   3. "Pause everything" in the tray pauses the crew and every routine
//   4. Quit in the tray ends everything: the child exits by itself, the window runtime and the floating
//      assistant are gone, and no process that belongs to this run is left
// Where the system has no tray (a CI runner with no status area), the controller says so (trayOk false): the
// stage checks the controller state it can (the native window, the menu it would show) and is skipped with that
// reason. No runtime for this OS: skipped too.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tools, runChild, sleep } from '../lib/stage.mjs';

const CHILD = `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startHive, cacheHome } from '../../src/index.js';
import { openDesktop } from '../controller.js';
import { ensureRuntime } from '../runtime.js';
import { platformKey } from '../platform.js';

const out = (o) => console.log(JSON.stringify(o));
const step = (name, o = {}) => console.log('STEP ' + JSON.stringify({ name, ...o }));
const key = platformKey();
if (!key) { out({ skip: 'no desktop runtime for ' + process.platform + '-' + process.arch }); process.exit(0); }
const rt = await ensureRuntime({ home: cacheHome(), key, appVersion: '0.0.0-smoke', log: () => {} });
const home = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-tray-dir-'));
const app = await startHive({ dir, home, demo: true, demoApproveMs: 300, log: () => {} });
const result = { runtime: rt.source };
let desk = null;
let finishing = false;
const never = new Promise(() => {});
async function finish(code) {
  if (finishing) return;
  finishing = true;
  setInterval(() => {}, 1000); // keeps the process up until the exit below
  try { await app.close(); } catch (err) { result.closeError = err.message; }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  result.exitedBy = code === 0 ? 'quit' : 'error';
  out(result);
  process.exit(code);
}
const timer = setTimeout(() => { result.error = 'the child did not finish in 150 s'; finish(1); }, 150000);
timer.unref?.();
try {
  desk = await openDesktop({
    app, url: app.url, args: { open: true }, dir, home, hidden: false, fallback: false,
    env: { ...process.env, HIVEDESK_RUNTIME: rt.path, HIVEDESK_READY_MS: '45000', HIVEDESK_NO_UPDATE: '1' },
    log: (l) => console.log('  ' + l), version: '0.0.0',
    quit: () => { result.quitCalled = true; step('quit', { runtimeExited: desk?.native ? desk.native.closed : true }); finish(0); }
  });
  result.mode = desk.mode;
  result.trayOk = desk.trayOk;
  result.items = desk.trayItems();
  result.nativePid = desk.native?.child?.pid || null;
  result.visibleAtStart = desk.native ? await desk.native.call('window.isVisible').catch(() => null) : null;
  step('opened', { mode: result.mode, trayOk: result.trayOk, items: result.items, pid: result.nativePid, enginePid: process.pid });
  if (desk.mode !== 'native') { result.error = 'expected the native window, got ' + desk.mode + ': ' + JSON.stringify(desk.decision); await finish(1); await never; }
  if (!desk.trayOk) {
    // no status area on this system: closing would quit (the right thing without a tray)
    result.skip = 'this system has no tray (status area) for the app icon';
    await desk.quit();
    await finish(0);
    await never;
  }
  // 2. the close button of the window
  const r = await fetch('http://127.0.0.1:' + app.server.port + '/api/desktop/window', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + app.server.token }, body: JSON.stringify({ op: 'close' }) });
  result.closeStatus = r.status;
  await new Promise((res) => setTimeout(res, 2500));
  result.afterClose = {
    visible: await desk.native.call('window.isVisible').catch((err) => 'error ' + err.message),
    mainHidden: desk.mainHidden, quitting: desk.quitting, runtimeAlive: !desk.native.closed && desk.native.child.exitCode === null,
    trayOk: desk.trayOk, health: (await fetch('http://127.0.0.1:' + app.server.port + '/api/health', { headers: { authorization: 'Bearer ' + app.server.token } }).then((x) => x.status, () => 0)),
    widget: desk.widget ? desk.widget.visible : null
  };
  step('closed', result.afterClose);
  // 3. pause everything from the tray
  const routines = app.extra?.routines;
  if (result.items.includes('pauseAll')) {
    desk.native.emit('trayMenuItemClicked', { id: 'pauseAll' });
    await new Promise((res) => setTimeout(res, 1500));
    result.pauseAll = { routinesPaused: !!routines?.engine?.settings?.().paused, crew: (app.bus.state.crew || []).map((w) => !!w.paused) };
    step('pauseAll', result.pauseAll);
  }
  // 4. quit from the tray (the runtime sends this event when the menu item is clicked)
  desk.native.emit('trayMenuItemClicked', { id: 'quit' });
} catch (err) {
  result.error = String(err && err.stack || err);
  await finish(1);
}
`;

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

/** Processes whose command line mentions this run's home folder (the window runtimes get --path=<home>/...). */
function leftovers(home) {
  const needle = path.basename(home);
  if (process.platform === 'win32') {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${needle}*' } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    return String(r.stdout || '').split(/\r?\n/).filter((l) => l.trim() && !/Get-CimInstance/.test(l));
  }
  const r = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  return String(r.stdout || '').split('\n').filter((l) => l.includes(needle) && !/\bps -eo\b/.test(l));
}

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const detail = {};
  const scriptDir = path.join(ctx.app, 'desktop', 'scripts');
  const hadDir = fs.existsSync(scriptDir);
  if (!fs.existsSync(path.join(ctx.app, 'desktop', 'controller.js'))) fail('desktop/controller.js is not in the package');
  fs.mkdirSync(scriptDir, { recursive: true });
  const script = path.join(scriptDir, 'tray-smoke.mjs');
  fs.writeFileSync(script, CHILD);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-tray-home-'));
  const steps = [];
  let r;
  try {
    // runChild writes its own copy under ctx.out; this one must sit inside the package for its imports
    // the window runtime comes from the cache home the main engine uses (CI caches it), else this run's temp home
    r = await runChild(ctx, {
      name: 'tray-launch', code: `await import(${JSON.stringify(pathToFileURL(script).href)});\n`, args: [home], env: { HIVEDESK_HOME: ctx.home || home }, timeoutMs: 240000,
      onLine: (l) => { if (l.startsWith('STEP ')) { try { steps.push(JSON.parse(l.slice(5))); } catch { /* not json */ } } }
    });
  } finally {
    try { fs.rmSync(script, { force: true }); } catch { /* left in the package folder */ }
    if (!hadDir) { try { fs.rmSync(scriptDir, { recursive: true, force: true }); } catch { /* left */ } }
  }
  const res = r.json || {};
  detail.steps = steps;
  detail.result = res;
  detail.exit = { code: r.code, timedOut: r.timedOut, stderr: String(r.stderr || '').slice(-600) };
  if (res.skip && !('trayOk' in res)) return { skipped: true, detail: { ...detail, reason: res.skip } };
  if (r.timedOut) fail('the tray child did not end by itself (quit from the tray left it running)', detail);
  if (res.error) fail(`the desktop child failed: ${String(res.error).split('\n')[0]}`, detail);
  const bad = [];
  if (res.mode !== 'native') bad.push(`the window is ${res.mode}, not the native window`);
  for (const id of ['open', 'ask', 'newChat', 'look', 'pause', 'folder', 'quit']) if (!(res.items || []).includes(id)) bad.push(`the tray menu has no "${id}"`);
  if (res.trayOk === false) {
    if (bad.length) fail(`controller state: ${bad.join(' | ')}`, detail);
    return { skipped: true, detail: { ...detail, reason: res.skip || 'no tray on this system' } };
  }
  const ac = res.afterClose || {};
  if (res.closeStatus !== 200) bad.push(`the close request answered ${res.closeStatus}`);
  if (ac.visible !== false || ac.mainHidden !== true) bad.push(`after close the window is not hidden (visible ${ac.visible}, mainHidden ${ac.mainHidden})`);
  if (!ac.runtimeAlive || ac.quitting) bad.push('closing the window ended the app instead of keeping it in the tray');
  if (ac.trayOk !== true) bad.push('the tray went away when the window closed');
  if (ac.health !== 200) bad.push(`the engine did not answer after the window closed (${ac.health})`);
  if (res.pauseAll && !res.pauseAll.routinesPaused) bad.push('"Pause everything" did not pause the routines');
  if (!res.quitCalled || r.code !== 0) bad.push(`quit from the tray did not end the app (quit ${!!res.quitCalled}, exit code ${r.code})`);
  await sleep(1500);
  if (alive(res.nativePid)) bad.push(`the window runtime (pid ${res.nativePid}) is still running after quit`);
  const left = leftovers(home);
  detail.leftovers = left.slice(0, 5);
  if (left.length) bad.push(`${left.length} processes of this run are still running after quit`);
  try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* temp */ }
  if (bad.length) fail(`${bad.length} tray checks failed: ${bad.join(' | ')}`, detail);
  ctx.log?.(`window closed to the tray (engine and runtime stayed), pause everything paused the routines, quit ended every process`);
  return { ok: true, detail };
}
