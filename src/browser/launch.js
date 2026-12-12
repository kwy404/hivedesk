// Which browser the agent drives, and starting it with the DevTools protocol on.
//
// Order: the person's installed Chrome, Edge or Chromium (desktop/browser.js finds them), else the Chrome for
// Testing build HiveDesk downloaded on request (chromium.js, SHA-256 checked). Always a separate profile
// folder under the HiveDesk home, so the agent never sees the person's own logins and tabs.
import fs from 'node:fs';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { findAppBrowser } from '../../desktop/browser.js';
import { chromiumInstalled } from './chromium.js';

export class BrowserError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

/** The agent browser's own folder (profile and downloads). */
export function browserHome(home) {
  return path.join(home, 'browser');
}

/**
 * The browser program to drive.
 * @param {{ home: string, platform?: string, env?: object, exists?: (p: string) => boolean, override?: string }} o
 * @returns {{ exe: string, source: 'setting'|'installed'|'downloaded' } | null}
 */
export function findBrowser(o) {
  const exists = o.exists || fs.existsSync;
  // HIVEDESK_BROWSER=<path to a Chrome, Edge, Brave or Chromium program> picks the browser by hand.
  const override = o.override || (o.env || process.env).HIVEDESK_BROWSER;
  if (override && exists(override)) return { exe: override, source: 'setting' };
  const installed = findAppBrowser({ platform: o.platform, env: o.env, exists });
  if (installed) return { exe: installed, source: 'installed' };
  const dl = chromiumInstalled(o.home, { platform: o.platform, exists });
  return dl ? { exe: dl, source: 'downloaded' } : null;
}

/** The command line flags: DevTools on a free port, own profile, quiet first run, a fixed window size. */
export function browserArgs({ profileDir, headless = true, width = 1280, height = 800 }) {
  return [
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-default-apps',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--password-store=basic',
    '--use-mock-keychain',
    `--window-size=${width},${height}`,
    ...(headless ? ['--headless=new', '--hide-scrollbars', '--mute-audio'] : []),
    'about:blank'
  ];
}

/** Reads the DevTools address from a line of the browser's stderr. */
export function parseDevtoolsLine(line) {
  const m = /DevTools listening on (ws:\/\/\S+)/.exec(String(line || ''));
  return m ? m[1] : null;
}

/**
 * Starts the browser and resolves with its DevTools WebSocket address.
 * @param {{ exe: string, profileDir: string, headless?: boolean, spawn?: typeof nodeSpawn, timeoutMs?: number, width?: number, height?: number }} o
 * @returns {Promise<{ wsUrl: string, child: import('node:child_process').ChildProcess, close: () => void }>}
 */
export function launchBrowser(o) {
  fs.mkdirSync(o.profileDir, { recursive: true });
  // A stale DevToolsActivePort from a crash would point at a dead port.
  try { fs.rmSync(path.join(o.profileDir, 'DevToolsActivePort'), { force: true }); } catch { /* not there */ }
  const child = (o.spawn || nodeSpawn)(o.exe, browserArgs(o), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  const close = () => { try { child.kill(); } catch { /* gone */ } };
  return new Promise((resolve, reject) => {
    let buf = '';
    let done = false;
    const finish = (err, url) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) { close(); reject(err); } else resolve({ wsUrl: url, child, close });
    };
    const timer = setTimeout(() => finish(new BrowserError('launch_failed', 'The browser did not start in time.')), o.timeoutMs ?? 30_000);
    timer.unref?.();
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on('data', (chunk) => {
      buf = (buf + chunk).slice(-8000);
      for (const line of buf.split('\n')) {
        const url = parseDevtoolsLine(line);
        if (url) return finish(null, url);
      }
    });
    child.on('error', (err) => finish(new BrowserError('launch_failed', `The browser could not start (${err.code || err.message}).`)));
    child.on('exit', (code) => finish(new BrowserError('launch_failed', `The browser closed at once (exit code ${code}). ${buf.split('\n').filter(Boolean).slice(-2).join(' ')}`.trim())));
  });
}
