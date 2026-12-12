// Helpers shared by the smoke stages in test/smoke/stages (each stage stays one readable file):
//   tools(ctx)            -> { fail, cmd, sleep }   fail throws the driver's error with a detail object
//   openPage(ctx)         -> the app page in Chrome, or null with the reason (ctx.page may be a function or a page)
//   appFile(ctx, rel)     -> a file:// URL of a module inside the PACKAGED app (ctx.app), for child scripts
//   runChild(ctx, o)      -> runs a small ES module with the app's bundled Node.js (ctx.node), JSON on its last line
//   collect(client, test) -> { list, off } every live frame or event that test() keeps, in order
//   waitUntil(fn, ms)     -> polls fn() until it returns something truthy
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function tools(ctx) {
  const fail = (msg, detail) => {
    const e = ctx.fail ? ctx.fail(msg, detail) : Object.assign(new Error(msg), detail ? { detail } : {});
    throw e instanceof Error ? e : Object.assign(new Error(msg), { detail });
  };
  const cmd = (type, data = {}, ms = 120000) => ctx.client.command(type, data, { timeoutMs: ms });
  return { fail, cmd, sleep };
}

/** The page of the app in Chrome. { page, why }: page is null when the driver has no browser. */
export async function openPage(ctx) {
  try {
    const p = typeof ctx.page === 'function' ? await ctx.page() : ctx.page;
    if (p) await closeSheets(p);
    return p ? { page: p, why: null } : { page: null, why: 'the driver started no browser' };
  } catch (err) {
    return { page: null, why: `the browser page did not open: ${String(err?.message || err).split('\n')[0]}` };
  }
}

/**
 * Closes the large panels (mission control, the game player, the MCP store) an earlier stage left open on the
 * shared page: they sit over the chat box and took every click on it. Escape does not reach the page while the
 * game's sandboxed frame has the focus, so the stage presses each panel's close button, as a person does.
 */
export async function closeSheets(page) {
  return page.evaluate(() => {
    const open = [...document.querySelectorAll('section.mxs')];
    for (const el of open) el.querySelector('.mxs-h button.ibtn')?.click();
    return open.length;
  }).catch(() => 0);
}

export const appFile = (ctx, rel) => pathToFileURL(path.join(ctx.app, ...rel.split('/'))).href;

/**
 * Runs `code` (an ES module) with the app's bundled Node.js. The child prints one JSON line last; that line is
 * returned as json. Args are passed as process.argv.slice(2).
 * @returns {Promise<{ code: number|null, stdout: string, stderr: string, json: any, timedOut: boolean }>}
 */
export function runChild(ctx, { name, code, args = [], env = {}, timeoutMs = 300000, onLine }) {
  const dir = path.join(ctx.out, 'child');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.mjs`);
  fs.writeFileSync(file, code);
  return new Promise((resolve) => {
    const child = spawn(ctx.node || process.execPath, [file, ...args.map(String)], { cwd: ctx.app || process.cwd(), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let buf = '';
    let timedOut = false;
    child.stdout.on('data', (d) => {
      stdout += d;
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { onLine?.(line); } catch { /* a listener must not stop the child */ } }
    });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* gone */ } }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.writeFileSync(path.join(dir, `${name}.log`), `${stdout}\n--- stderr ---\n${stderr}`);
      const last = stdout.trim().split('\n').pop() || '';
      let json = null;
      try { json = JSON.parse(last); } catch { json = null; }
      resolve({ code, stdout, stderr, json, timedOut });
    });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(err.message), json: null, timedOut }); });
  });
}

/** Keeps the frames test(type, data, kind) returns a value for. */
export function collect(client, test) {
  const list = [];
  const off = client.on((type, data, kind) => {
    let v;
    try { v = test(type, data, kind); } catch { v = null; }
    if (v !== undefined && v !== null && v !== false) list.push(v === true ? { type, data, kind, at: Date.now() } : v);
  });
  return { list, off };
}

export async function waitUntil(fn, ms, every = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(every);
  }
  return null;
}

/** The text of a GET as JSON (for /api/state and friends). */
export async function state(ctx) { return ctx.client.getJson('/api/state'); }

/**
 * Closes the voice conversation panel when an earlier stage left it open (the read aloud and voice note checks
 * of chatpower can open it): it sits over the chat box and took every click on it for a minute. A person sees
 * the panel and closes it with its X; the stage does the same.
 */
/**
 * Makes the chat box usable before a stage types: the page is shared by the stages, so an earlier one may have
 * left Dev mode, a dialog or the voice panel over it. Back to Chat mode, Escape for dialogs, the voice panel closed.
 * Returns true when the chat box is visible.
 */
export async function ensureChat(page) {
  const visible = () => page.locator('textarea.cx-input').first().isVisible().catch(() => false);
  await closeSheets(page);
  if (await visible()) { await closeVoicePanel(page); return true; }
  await page.evaluate(() => { try { window.hivedeskChat?.setMode?.('chat'); } catch { /* older shell */ } }).catch(() => {});
  for (let i = 0; i < 3 && !(await visible()); i++) { await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(300); }
  await closeVoicePanel(page);
  if (await visible()) return true;
  // last resort: reload in Chat mode
  await page.evaluate(() => localStorage.setItem('hivedesk.mode', 'chat')).catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForFunction(() => window.__hiveBooted === true, null, { timeout: 90000 }).catch(() => {});
  await closeVoicePanel(page);
  return visible();
}

export async function closeVoicePanel(page) {
  const open = await page.evaluate(() => !!document.querySelector('.vo.on:not([hidden])')).catch(() => false);
  if (!open) return false;
  await page.locator('.vo.on .vo-x').click({ timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector('.vo.on:not([hidden])'), null, { timeout: 5000 }).catch(() => {});
  return true;
}
