// Where the live preview loads the page from. Pure, no DOM: the preview widget (ui/js/widgets/preview.js)
// and the tests use it.
//
// The engine runs a second small server for the preview on its own 127.0.0.1 port (src/tools/preview.js,
// hello.previewOrigin). The page lives at the root of that origin, so root relative links (href="/style.css",
// the /assets/ of a Vite build), module scripts with crossorigin, images and localStorage all work. Because
// that origin is another port, the frame may keep its own origin (allow-same-origin) and still never reach
// the engine's API. When that origin cannot be used (a guest's desktop, the page opened from another host,
// an older engine), the old /preview/ route on the engine is the fallback, in an opaque sandbox.

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The sandbox of the frame on the preview's own origin, and on the engine's /preview/ route. */
export const SANDBOX_OWN_ORIGIN = 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads';
export const SANDBOX_FALLBACK = 'allow-scripts allow-forms allow-modals allow-popups';

/** Whether a URL string is http(s) on this machine. */
export function isLoopbackUrl(url) {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK.has(u.hostname);
  } catch { return false; }
}

/**
 * @param {{ path?: string, root?: string, nonce?: number, origin?: string | null, devServer?: string | null, useDevServer?: boolean,
 *   pageHost?: string, remote?: boolean }} o
 *   path: a workspace file ('' for the page at the root); root: the preview root folder (preview.info().root);
 *   origin: hello.previewOrigin; devServer: the URL of
 *   a running dev server (npm run dev); pageHost: location.hostname of the desktop; remote: a guest's desktop.
 * @returns {{ src: string, shown: string, sandbox: string, kind: 'origin' | 'dev' | 'route' }}
 *   src: the frame's URL (with a fresh v= so nothing stale loads); shown: the address for the new tab link.
 */
export function previewSource(o = {}) {
  const enc = (p) => p.split('/').map((s) => encodeURIComponent(s)).join('/');
  const path = String(o.path || '').replace(/^\/+/, '');
  const rel = enc(path);
  // On the preview's own origin the root is the project folder (a subfolder, or its dist/): a workspace path
  // under it is served at the root, any other workspace file under /__workspace/.
  const root = String(o.root || '').replace(/^\/+|\/+$/g, '');
  let own = rel;
  if (root && path) own = path === root || path.startsWith(`${root}/`) ? enc(path.slice(root.length + 1)) : `__workspace/${rel}`;
  const nonce = Number(o.nonce) || 0;
  const local = !o.remote && LOOPBACK.has(String(o.pageHost || '').toLowerCase());
  const bust = (u) => `${u}${u.includes('?') ? '&' : '?'}v=${nonce}`;
  if (local && o.useDevServer !== false && o.devServer && isLoopbackUrl(o.devServer)) {
    // A dev server serves its own project from its root: the preview shows its start page.
    const shown = o.devServer.endsWith('/') ? o.devServer : `${o.devServer}/`;
    return { src: shown, shown, sandbox: SANDBOX_OWN_ORIGIN, kind: 'dev' };
  }
  if (local && o.origin && isLoopbackUrl(o.origin)) {
    const shown = `${o.origin.replace(/\/+$/, '')}/${own}`;
    return { src: bust(shown), shown, sandbox: SANDBOX_OWN_ORIGIN, kind: 'origin' };
  }
  const shown = `/preview/${rel}`;
  return { src: bust(shown), shown, sandbox: SANDBOX_FALLBACK, kind: 'route' };
}

/**
 * Whether the preview opens by itself when a job ends: only when there is something to show (a running dev
 * server on this machine, or a page that needs no build) and the user did not turn the automatic preview off.
 * @param {{ info?: { hasPage?: boolean, needsBuild?: boolean, devServer?: string | null } | null, devServer?: string | null,
 *   auto?: boolean, remote?: boolean }} o
 */
export function showAfterJob(o) {
  if (!o || o.auto === false || o.remote) return false;
  const dev = o.devServer || o.info?.devServer;
  if (dev && isLoopbackUrl(dev)) return true;
  return !!(o.info?.hasPage && !o.info.needsBuild);
}
