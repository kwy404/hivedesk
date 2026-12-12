// The live preview: a page with its styles, a module script and an image, linked both relative and root
// relative, must load with the right status codes and content types. The old /preview/ route on the
// engine's origin could not do that (root relative links hit the app and its token, module scripts and
// localStorage fail in the sandbox's opaque origin, .jsx and .avif had no content type).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { startHive } from '../../src/index.js';
import { createFakeBrain } from '../../src/brain/fake.js';
import { createPreviewServer, previewRoot, needsBuild, previewType } from '../../src/tools/preview.js';
import { tmpDir } from '../helpers.js';

function get(port, p, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

function writeSite(root) {
  const w = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  w('index.html', [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Site</title>',
    '<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="/css/root.css"></head>',
    '<body><img src="img/logo.png" alt="logo"><img src="/img/logo.png" alt="logo again">',
    '<script type="module" src="script.js"></script><script type="module" src="/js/app.mjs"></script></body></html>'
  ].join('\n'));
  w('style.css', 'body { color: #222; }');
  w('css/root.css', 'h1 { font-weight: 700; }');
  w('script.js', 'import { n } from "./js/app.mjs"; localStorage.setItem("n", String(n));');
  w('js/app.mjs', 'export const n = 1;');
  w('img/logo.png', PNG);
  w('img/photo.avif', Buffer.from('0000'));
}

describe('the preview server (its own origin)', () => {
  let dir;
  let preview;
  beforeAll(async () => {
    dir = tmpDir();
    writeSite(dir);
    preview = createPreviewServer({ workspace: () => dir });
    await preview.listen(0);
  });
  afterAll(async () => { await preview.close(); });

  it('serves the page, relative and root relative styles, module scripts and images with their types', async () => {
    const want = [
      ['/', 200, 'text/html'],
      ['/style.css', 200, 'text/css'],
      ['/css/root.css', 200, 'text/css'],
      ['/script.js', 200, 'text/javascript'],
      ['/js/app.mjs', 200, 'text/javascript'],
      ['/img/logo.png', 200, 'image/png'],
      ['/img/photo.avif', 200, 'image/avif']
    ];
    for (const [p, status, type] of want) {
      const r = await get(preview.port, p);
      expect([p, r.status]).toEqual([p, status]);
      expect(r.headers['content-type'], p).toContain(type);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
    }
    const page = await get(preview.port, '/');
    expect(page.body.toString()).toContain('href="/css/root.css"');
    // Not sandboxed into an opaque origin: module scripts, fetch of its own files and localStorage work.
    expect(page.headers['content-security-policy']).not.toMatch(/sandbox/);
    expect(page.headers['content-security-policy']).toContain("connect-src 'self' https:");
    expect((await get(preview.port, '/img/logo.png')).body.equals(PNG)).toBe(true);
  });

  it('refuses other hosts, escapes and writes, and answers 404 for missing files', async () => {
    expect((await get(preview.port, '/', { host: 'evil.example' })).status).toBe(403);
    expect((await get(preview.port, '/..%2f..%2fetc%2fpasswd')).status).toBe(404);
    expect((await get(preview.port, '/missing.css')).status).toBe(404);
    const post = await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: preview.port, path: '/', method: 'POST', headers: { host: `127.0.0.1:${preview.port}` } }, (res) => { res.resume(); resolve(res.statusCode); });
      req.end('x');
    });
    expect(post).toBe(405);
  });

  it('ignores cache busting queries, decodes file names with spaces and sends a folder to its final slash', async () => {
    fs.writeFileSync(path.join(dir, 'img', 'my photo.png'), PNG);
    fs.mkdirSync(path.join(dir, 'blog'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'blog', 'index.html'), '<link rel="stylesheet" href="blog.css"><p>blog</p>');
    fs.writeFileSync(path.join(dir, 'blog', 'blog.css'), 'p { margin: 0; }');
    const css = await get(preview.port, '/style.css?v=1734000000');
    expect([css.status, css.headers['content-type']]).toEqual([200, 'text/css; charset=utf-8']);
    expect((await get(preview.port, '/img/my%20photo.png')).headers['content-type']).toBe('image/png');
    // Before: /blog answered the folder's page at once, so its blog.css resolved to /blog.css (404).
    const bare = await get(preview.port, '/blog?x=1');
    expect([bare.status, bare.headers.location]).toEqual([301, '/blog/?x=1']);
    expect((await get(preview.port, '/blog/')).body.toString()).toContain('blog.css');
    expect((await get(preview.port, '/blog/blog.css')).status).toBe(200);
    // A route of a single page app is not a folder: it gets the page, without a redirect.
    expect((await get(preview.port, '/about')).status).toBe(200);
  });

  it('knows the content types a generated project uses', () => {
    expect(previewType('a.jsx')).toContain('javascript');
    expect(previewType('a.mjs')).toContain('javascript');
    expect(previewType('a.wasm')).toBe('application/wasm');
    expect(previewType('a.avif')).toBe('image/avif');
    expect(previewType('a.webmanifest')).toContain('manifest');
  });
});

describe('the preview root', () => {
  it('serves a Vite project from its build, and says when the build is missing', async () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"build":"vite build"}}');
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><div id="root"></div><script type="module" src="/src/main.jsx"></script>');
    expect(needsBuild(fs.readFileSync(path.join(root, 'index.html'), 'utf8'))).toBe(true);
    expect(previewRoot(root)).toMatchObject({ rel: '', needsBuild: true });
    const p = createPreviewServer({ workspace: () => root });
    await p.listen(0);
    try {
      expect(p.info()).toMatchObject({ needsBuild: true, hasPage: true });
      const missing = await get(p.port, '/');
      expect(missing.status).toBe(200);
      expect(missing.body.toString()).toContain('needs a build');
      fs.mkdirSync(path.join(root, 'dist', 'assets'), { recursive: true });
      fs.writeFileSync(path.join(root, 'dist', 'index.html'), '<!doctype html><script type="module" src="/assets/index-1.js"></script>');
      fs.writeFileSync(path.join(root, 'dist', 'assets', 'index-1.js'), 'console.log(1)');
      expect(previewRoot(root)).toMatchObject({ rel: 'dist', needsBuild: false });
      expect((await get(p.port, '/')).body.toString()).toContain('/assets/index-1.js');
      const js = await get(p.port, '/assets/index-1.js');
      expect(js.status).toBe(200);
      expect(js.headers['content-type']).toContain('text/javascript');
      // A single page app route answers with its index.
      expect((await get(p.port, '/settings')).body.toString()).toContain('/assets/index-1.js');
      expect(p.info()).toMatchObject({ root: 'dist', needsBuild: false, hasPage: true });
    } finally {
      await p.close();
    }
  });

  it('serves a Vite project with plain .js modules (which import the CSS) from its build', () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'vite.config.js'), "import tailwindcss from '@tailwindcss/vite';\nexport default { plugins: [tailwindcss()] };\n");
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><h1 class="text-4xl">x</h1><script type="module" src="/src/main.js"></script>');
    expect(needsBuild(fs.readFileSync(path.join(root, 'index.html'), 'utf8'))).toBe(false);
    expect(previewRoot(root)).toMatchObject({ rel: '', needsBuild: true });
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(path.join(root, 'dist', 'index.html'), '<!doctype html><link rel="stylesheet" href="/assets/index-1.css">');
    expect(previewRoot(root)).toMatchObject({ rel: 'dist', needsBuild: false });
  });

  it('finds a project in a subfolder', () => {
    const root = tmpDir();
    fs.mkdirSync(path.join(root, 'site'));
    fs.writeFileSync(path.join(root, 'site', 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(root, 'README.md'), '# x');
    expect(previewRoot(root)).toMatchObject({ rel: 'site', project: 'site' });
  });
});

describe('the engine and its preview', () => {
  let app;
  let dir;
  beforeAll(async () => {
    dir = tmpDir();
    app = await startHive({ dir, uiDir: tmpDir(), brain: createFakeBrain({ respond: () => ({ tool: 'done', args: { summary: 'x' } }) }), home: tmpDir(), memoryHome: null });
    writeSite(app.toolbox.ws.root);
  });
  afterAll(async () => { await app.close(); });

  it('reproduces the old route: a root relative link resolves to the app (token, 401) and .jsx had no type', async () => {
    const port = app.server.port;
    // What a page under /preview/ asks for when it links "/css/root.css": the engine's own root.
    expect((await get(port, '/css/root.css')).status).toBe(401);
    // The old route runs the page in an opaque origin (sandbox without allow-same-origin): module scripts
    // need CORS there, which the route never sends, and localStorage throws.
    const old = await get(port, '/preview/');
    expect(old.headers['content-security-policy']).toMatch(/sandbox allow-scripts/);
    expect(old.headers['content-security-policy']).not.toMatch(/allow-same-origin/);
    expect(old.headers['access-control-allow-origin']).toBeUndefined();
    app.toolbox.ws.write('App.jsx', 'export default 1;');
    expect((await get(port, '/preview/App.jsx')).headers['content-type']).toContain('javascript');
  });

  it('starts the preview on its own origin next to the engine and points every link there', async () => {
    const origin = app.server.preview.origin();
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(app.server.preview.port).not.toBe(app.server.port);
    expect(app.server.previewUrl()).toBe(`${origin}/`);
    const info = await app.server.runCommand('preview.info', {}, null);
    expect(info).toMatchObject({ origin, root: '' });
    const r = await get(app.server.preview.port, '/css/root.css');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/css');
    // No token, no API: the preview origin serves files only.
    const api = await get(app.server.preview.port, '/api/state');
    expect(api.headers['content-type']).toContain('text/html');
    expect(api.body.toString()).not.toContain('"jobs"');
  });
});
