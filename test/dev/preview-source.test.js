import { describe, it, expect } from 'vitest';
import { previewSource, isLoopbackUrl, showAfterJob, SANDBOX_OWN_ORIGIN, SANDBOX_FALLBACK } from '../../ui/editor/preview-source.js';

const ORIGIN = 'http://127.0.0.1:41234';

describe('where the preview loads the page from', () => {
  it('uses the preview origin on this machine, with the frame keeping its own origin and a fresh v=', () => {
    const w = previewSource({ path: '', nonce: 3, origin: ORIGIN, pageHost: '127.0.0.1' });
    expect(w.kind).toBe('origin');
    expect(w.src).toBe(`${ORIGIN}/?v=3`);
    expect(w.shown).toBe(`${ORIGIN}/`);
    expect(w.sandbox).toBe(SANDBOX_OWN_ORIGIN);
  });

  it('serves a file under the project root at the root, and any other workspace file under /__workspace/', () => {
    const inRoot = previewSource({ path: 'site/about us.html', root: 'site', origin: ORIGIN, pageHost: 'localhost' });
    expect(inRoot.shown).toBe(`${ORIGIN}/about%20us.html`);
    const outside = previewSource({ path: 'notes/a.html', root: 'site/dist', origin: ORIGIN, pageHost: 'localhost' });
    expect(outside.shown).toBe(`${ORIGIN}/__workspace/notes/a.html`);
  });

  it('shows a running dev server first, and the built files when the user switches', () => {
    const dev = previewSource({ origin: ORIGIN, devServer: 'http://localhost:5173', pageHost: '127.0.0.1' });
    expect(dev.kind).toBe('dev');
    expect(dev.src).toBe('http://localhost:5173/');
    const build = previewSource({ origin: ORIGIN, devServer: 'http://localhost:5173', useDevServer: false, pageHost: '127.0.0.1' });
    expect(build.kind).toBe('origin');
  });

  it('never frames a dev server that is not on this machine', () => {
    const w = previewSource({ origin: ORIGIN, devServer: 'http://evil.example:5173', pageHost: '127.0.0.1' });
    expect(w.kind).toBe('origin');
  });

  it('falls back to the engine route in an opaque sandbox for a guest, another host or an older engine', () => {
    for (const o of [{ remote: true, origin: ORIGIN, pageHost: '127.0.0.1' }, { origin: ORIGIN, pageHost: '192.168.0.9' }, { origin: null, pageHost: 'localhost' }]) {
      const w = previewSource({ ...o, path: 'css/style.css', nonce: 1 });
      expect(w.kind).toBe('route');
      expect(w.src).toBe('/preview/css/style.css?v=1');
      expect(w.sandbox).toBe(SANDBOX_FALLBACK);
      expect(w.sandbox).not.toContain('allow-same-origin');
    }
  });

  it('knows which addresses are on this machine', () => {
    expect(isLoopbackUrl('http://127.0.0.1:3000')).toBe(true);
    expect(isLoopbackUrl('http://[::1]:3000/')).toBe(true);
    expect(isLoopbackUrl('file:///etc/passwd')).toBe(false);
    expect(isLoopbackUrl('not a url')).toBe(false);
  });
});

describe('the preview at the end of a job', () => {
  it('opens for a page that needs no build or a dev server on this machine, and not for a missing build', () => {
    expect(showAfterJob({ info: { hasPage: true, needsBuild: false } })).toBe(true);
    expect(showAfterJob({ info: { hasPage: true, needsBuild: true } })).toBe(false);
    expect(showAfterJob({ info: { hasPage: false, needsBuild: false } })).toBe(false);
    expect(showAfterJob({ info: { hasPage: true, needsBuild: true }, devServer: 'http://localhost:5173/' })).toBe(true);
    expect(showAfterJob({ info: null, devServer: 'http://192.168.0.9:5173/' })).toBe(false);
    // A command line tool or a backend job has no page: nothing opens.
    expect(showAfterJob({ info: null })).toBe(false);
  });

  it('stays closed when the automatic preview is off or on a guest desktop', () => {
    expect(showAfterJob({ info: { hasPage: true }, auto: false })).toBe(false);
    expect(showAfterJob({ info: { hasPage: true }, remote: true })).toBe(false);
  });
});
