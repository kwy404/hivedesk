// Tailwind for pages without a build, also offline. The crew writes simple pages with the Tailwind Play
// script (<script src="https://cdn.tailwindcss.com">). Without internet that script never loads and the page
// shows without any style, which looks exactly like "CSS does not work". The preview keeps one pinned copy
// of the script on this machine (downloaded once, on demand, SHA-256 verified) and points the page at it, so
// its classes render with or without a connection once the copy is there. The files on disk never change.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

/** The pinned Tailwind Play build (v3, the one that reads tailwind.config from the page). */
export const TAILWIND_PLAY = Object.freeze({
  version: '3.4.17',
  url: 'https://cdn.tailwindcss.com/3.4.17',
  sha256: '176e894661aa9cdc9a5cba6c720044cbbf7b8bd80d1c9a142a7c24b1b6c50d15',
  size: 407279,
  file: 'tailwind-play-3.4.17.js'
});

/** The address of the local copy on the preview's own origin. */
export const LOCAL_TAILWIND_PATH = '/__hivedesk/tailwind.js';

const PLAY_TAG = /(<script\b[^>]*?\bsrc\s*=\s*)(["'])(?:https?:)?\/\/cdn\.tailwindcss\.com(?:\/[^"'?#]*)?(?:\?[^"']*)?\2/gi;

/** Whether an HTML page loads the Tailwind Play script. */
export function usesTailwindPlay(html) {
  PLAY_TAG.lastIndex = 0;
  return PLAY_TAG.test(String(html || ''));
}

/** The page with its Tailwind Play script pointed at the local copy (plugins in the query are dropped). */
export function pointAtLocalTailwind(html) {
  return String(html || '').replace(PLAY_TAG, (_, start, q) => `${start}${q}${LOCAL_TAILWIND_PATH}${q}`);
}

function defaultDir() {
  const home = process.env.HIVEDESK_HOME ? path.resolve(process.env.HIVEDESK_HOME) : path.join(os.homedir(), '.hivedesk');
  return path.join(home, 'cache', 'preview');
}

/**
 * The local copy: where it is, and a download that runs once at a time.
 * @param {{ dir?: string, fetch?: typeof fetch, pin?: typeof TAILWIND_PLAY, timeoutMs?: number }} [opts]
 */
export function createTailwindCache(opts = {}) {
  const pin = opts.pin || TAILWIND_PLAY;
  const dir = opts.dir || defaultDir();
  const file = path.join(dir, pin.file);
  const doFetch = opts.fetch || globalThis.fetch;
  let pending = null;
  let failedAt = 0;
  return {
    file,
    /** The path of a verified copy, or null. */
    ready() {
      try { return fs.statSync(file).size === pin.size ? file : null; } catch { return null; }
    },
    /**
     * Downloads and verifies the copy when it is missing. Resolves to the path, or null when it failed
     * (offline, a changed file): a failure waits a minute before the next try.
     */
    ensure() {
      if (this.ready()) return Promise.resolve(file);
      if (pending) return pending;
      if (failedAt && Date.now() - failedAt < 60_000) return Promise.resolve(null);
      pending = (async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 30_000);
        try {
          const res = await doFetch(pin.url, { signal: ctrl.signal, redirect: 'follow' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          const sum = crypto.createHash('sha256').update(buf).digest('hex');
          if (sum !== pin.sha256) throw new Error('the downloaded file does not match its SHA-256');
          fs.mkdirSync(dir, { recursive: true });
          const tmp = `${file}.${process.pid}.part`;
          fs.writeFileSync(tmp, buf);
          fs.renameSync(tmp, file);
          return file;
        } catch {
          failedAt = Date.now();
          return null;
        } finally {
          clearTimeout(timer);
          pending = null;
        }
      })();
      return pending;
    }
  };
}
