// The engine side of the chat first Dev mode (src/devchat): folders like a real editor (file actions, trash,
// reveal, watcher, clone of a local bare repository, project description, the OS menu plans, the keychain input)
// and the Dev tools (in place edits, publish folder, business kit with Pix, test personas, sketch to layout, the
// LAN share with reload and cursors), plus the plug-in's commands through a stub server.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { kindOf, findRepoUrls, repoName, hasSecret, repoHost, layoutFor, paneFor, ADVANCED } from '../../ui/devchat/logic.js';
import { fileAction, osCommand, copyName, freedesktopTrash } from '../../src/devchat/fsops.js';
import { watchFolder, diffSnapshots, ignoredNames } from '../../src/devchat/watch.js';
import { clone, describeProject, credentialInput, redact, parseProgress } from '../../src/devchat/git.js';
import { windowsPlan, linuxPlan, macPlan, integration } from '../../src/devchat/osopen.js';
import { applyEdit, parseHtml } from '../../src/devchat/html.js';
import { buildSite, pagesUrl, sitemap } from '../../src/devchat/publish.js';
import { crc16, pixPayload, applyKit, logoSvg } from '../../src/devchat/kit.js';
import { runPersonas, contrast, cssProblems } from '../../src/devchat/personas.js';
import { decodePng, findBands, wireframePng, layoutHtml } from '../../src/devchat/sketch.js';
import { createShareServer, injectLive, lanAddresses } from '../../src/devchat/lan.js';
import devchatPlugin, { findEndpoints, findTables } from '../../src/devchat/plugin.js';
import { encodeQR, qrSvg } from '../../ui/lend/core/qr.js';

const tmps = [];
const tmp = (p = 'hd-dc-') => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), p))); tmps.push(d); return d; };
afterAll(() => { for (const d of tmps) fs.rmSync(d, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasGit = spawnSync('git', ['--version']).status === 0;

describe('kinds, links and layout', () => {
  it('reads the kind of a request in several languages', () => {
    expect(kindOf('cria um site de pizzaria')).toBe('web');
    expect(kindOf('make a snake game')).toBe('game');
    expect(kindOf('um app de celular para minha academia')).toBe('mobile');
    expect(kindOf('an API with endpoints for orders')).toBe('api');
    expect(kindOf('a script that renames my photos')).toBe('script');
    expect(kindOf('analise esta planilha de vendas')).toBe('data');
    expect(kindOf('generate a PDF report every month')).toBe('doc');
    expect(kindOf('')).toBe('none');
    // the files of an opened folder win over the words
    expect(kindOf('fix this', ['server.py', 'requirements.txt'])).toBe('api');
    expect(kindOf('', ['index.html', 'style.css'])).toBe('web');
  });
  it('gives each kind its pane, and the split adapts to the width', () => {
    expect(paneFor('web')).toEqual({ main: 'canvas', tabs: ['preview', 'code', 'files'] });
    expect(paneFor('api').tabs).toContain('endpoints');
    expect(paneFor('none').tabs).toEqual(['files', 'result']);
    expect(layoutFor(1280).layout).toBe('side');
    expect(layoutFor(768).layout).toBe('stack');
    expect(ADVANCED.map((a) => a.id)).toEqual(expect.arrayContaining(['crew', 'terminal', 'git', 'diffs', 'checkpoints', 'autogit', 'prs', 'city', 'lend']));
  });
  it('finds git links in a chat message', () => {
    const urls = findRepoUrls('olha https://github.com/acme/site/tree/main e git@gitlab.com:team/app.git, e file:///tmp/x/repo.git.');
    expect(urls).toEqual(['https://github.com/acme/site', 'git@gitlab.com:team/app.git', 'file:///tmp/x/repo.git']);
    expect(findRepoUrls('https://example.com/page')).toEqual([]);
    expect(findRepoUrls('https://bitbucket.org/a/b.git')).toEqual(['https://bitbucket.org/a/b.git']);
    expect(repoName('https://github.com/acme/my-site.git')).toBe('my-site');
    expect(hasSecret('https://user:ghp_abc@github.com/a/b')).toBe(true);
    expect(hasSecret('https://github.com/a/b')).toBe(false);
    expect(repoHost('git@gitlab.com:team/app.git')).toBe('gitlab.com');
    expect(redact('https://u:t@github.com/a')).toBe('https://github.com/a');
    expect(parseProgress('Receiving objects:  42% (21/50)')).toEqual({ phase: 'receiving', pct: 42 });
  });
});

describe('file tree actions', () => {
  it('creates, renames, duplicates and moves to the trash inside the folder only', () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, 'a.txt'), 'A');
    expect(fileAction(root, { op: 'newFile', path: '', name: 'b.txt' }).path).toBe('b.txt');
    expect(fileAction(root, { op: 'newFolder', path: '', name: 'src' }).path).toBe('src');
    expect(fileAction(root, { op: 'rename', path: 'b.txt', to: 'c.txt' })).toMatchObject({ path: 'c.txt', from: 'b.txt' });
    expect(fileAction(root, { op: 'duplicate', path: 'a.txt' }).path).toBe('a copy.txt');
    expect(path.basename(copyName(path.join(root, 'a.txt')))).toBe('a copy 2.txt');
    expect(() => fileAction(root, { op: 'rename', path: '../x', to: 'y' })).toThrow();
    expect(() => fileAction(root, { op: 'newFile', path: '', name: '../evil' })).toThrow();
    const trash = tmp('hd-dc-trash-');
    const r = fileAction(root, { op: 'trash', path: 'c.txt' }, { platform: 'linux', which: () => null, trashDir: trash });
    expect(r.via).toBe('freedesktop');
    expect(fs.existsSync(path.join(root, 'c.txt'))).toBe(false);
    expect(fs.existsSync(path.join(trash, 'files', 'c.txt'))).toBe(true);
    expect(fs.readFileSync(path.join(trash, 'info', 'c.txt.trashinfo'), 'utf8')).toContain('[Trash Info]');
    // a second item with the same name gets its own place
    fs.writeFileSync(path.join(root, 'c.txt'), 'again');
    expect(path.basename(freedesktopTrash(path.join(root, 'c.txt'), { trashDir: trash }))).toBe('c.txt.2');
  });
  it('plans the reveal, terminal, open and VS Code calls of each OS with the right path', () => {
    const p = process.platform === 'win32' ? 'C:\\work\\site\\index.html' : '/work/site/index.html';
    expect(osCommand('reveal', 'C:\\work\\site\\index.html', { platform: 'win32' })).toEqual({ cmd: 'explorer.exe', args: ['/select,C:\\work\\site\\index.html'] });
    expect(osCommand('reveal', '/work/site/index.html', { platform: 'darwin' })).toEqual({ cmd: 'open', args: ['-R', '/work/site/index.html'] });
    const dbus = osCommand('reveal', '/work/site/my page.html', { platform: 'linux', which: (n) => (n === 'dbus-send' ? '/usr/bin/dbus-send' : null) });
    expect(dbus.args).toContain('array:string:file:///work/site/my%20page.html');
    expect(osCommand('terminal', '/work/site', { platform: 'linux', isDir: true, which: (n) => (n === 'konsole' ? '/usr/bin/konsole' : null) })).toEqual({ cmd: '/usr/bin/konsole', args: ['--workdir', '/work/site'] });
    expect(osCommand('vscode', p, { which: () => null })).toBeNull();
    expect(osCommand('vscode', p, { which: (n) => (n === 'code' ? '/usr/bin/code' : null) })).toEqual({ cmd: '/usr/bin/code', args: [p] });
    expect(osCommand('trash', 'C:\\a\\b.txt', { platform: 'win32' }).args.join(' ')).toContain('SendToRecycleBin');
    const root = tmp();
    fs.writeFileSync(path.join(root, 'x.md'), '#');
    const ran = [];
    const r = fileAction(root, { op: 'reveal', path: 'x.md' }, { run: (c) => ran.push(c) });
    expect(r.ran).toBe(true);
    expect(ran).toHaveLength(1);
    expect(JSON.stringify(ran[0])).toContain('x.md');
    expect(fileAction(root, { op: 'reveal', path: 'x.md', dry: true }, { run: () => { throw new Error('ran'); } }).ran).toBe(false);
  });
});

describe('watcher', () => {
  it('sees a file made outside, ignoring node_modules and .gitignore names', async () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, '.gitignore'), 'build/\n*.log\n');
    expect(ignoredNames(root).has('build')).toBe(true);
    for (const poll of [true, false]) {
      const seen = [];
      const w = watchFolder(root, (c) => seen.push(...c), { poll, pollMs: 100, debounceMs: 50 });
      await sleep(150);
      fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
      fs.writeFileSync(path.join(root, 'node_modules', 'x.js'), '1');
      fs.writeFileSync(path.join(root, `new-${poll}.txt`), 'hello');
      const t = Date.now();
      while (Date.now() - t < 4000 && !seen.some((c) => c.path === `new-${poll}.txt`)) await sleep(50);
      w.close();
      expect(seen.some((c) => c.path === `new-${poll}.txt`)).toBe(true);
      expect(seen.some((c) => c.path.startsWith('node_modules'))).toBe(false);
    }
    expect(diffSnapshots(new Map([['a', 1]]), new Map([['a', 2], ['b', 1]]))).toEqual([{ type: 'change', path: 'a' }, { type: 'add', path: 'b', dir: false }]);
  });
});

describe.skipIf(!hasGit)('clone', () => {
  it('clones a local bare repository shallow from a file link, and describes it', async () => {
    const src = tmp('hd-dc-src-');
    const g = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8' });
    g(['init', '-q'], src);
    fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'demo', scripts: { dev: 'vite' }, devDependencies: { vite: '5' } }));
    fs.writeFileSync(path.join(src, 'README.md'), '# Demo\nA small demo shop.\n');
    g(['add', '-A'], src);
    g(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one'], src);
    fs.writeFileSync(path.join(src, 'two.txt'), '2');
    g(['add', '-A'], src);
    g(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'two'], src);
    const bareParent = tmp('hd-dc-bare-');
    const bare = path.join(bareParent, 'shop.git');
    g(['clone', '-q', '--bare', src, bare]);
    const url = `file://${bare.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1:')}`;
    expect(findRepoUrls(`clona ${url} pra mim`)).toEqual([url]);
    const parent = tmp('hd-dc-dst-');
    const r = await clone({ url, parent });
    expect(r.name).toBe('shop');
    expect(fs.existsSync(path.join(r.root, 'two.txt'))).toBe(true);
    expect(g(['rev-list', '--count', 'HEAD'], r.root).stdout.trim()).toBe('1'); // shallow
    const d = describeProject(r.root);
    expect(d).toMatchObject({ stack: 'Vite', install: 'npm install', run: 'npm run dev' });
    expect(d.readme).toContain('small demo shop');
    // a second clone of the same link gets its own folder
    expect((await clone({ url, parent })).name).toBe('shop-2');
    await expect(clone({ url: 'https://user:tok@github.com/a/b.git', parent })).rejects.toMatchObject({ code: 'secret_in_link' });
    await expect(clone({ url: `file://${bareParent}/missing.git`, parent })).rejects.toBeTruthy();
  });
  it('writes the keychain input without line breaks inside values', () => {
    expect(credentialInput({ host: 'github.com', username: 'ana', password: 't0k' })).toBe('protocol=https\nhost=github.com\nusername=ana\npassword=t0k\n\n');
    expect(() => credentialInput({ host: 'github.com\nhost=evil', password: 'x' })).toThrow();
  });
});

describe('Open with HiveDesk plans', () => {
  const l = { cmd: 'C:\\Program Files\\hivedesk\\hivedesk.exe', args: [] };
  it('Windows: folder, folder background and file entries under HKCU', () => {
    const keys = windowsPlan(l);
    expect(keys.map((k) => k.key)).toEqual(['HKCU\\Software\\Classes\\Directory\\shell\\HiveDesk', 'HKCU\\Software\\Classes\\Directory\\Background\\shell\\HiveDesk', 'HKCU\\Software\\Classes\\*\\shell\\HiveDesk']);
    expect(keys[0].command).toBe('"C:\\Program Files\\hivedesk\\hivedesk.exe" "%V"');
    expect(keys[2].command).toContain('"%1"');
  });
  it('Linux: a folder handler, a Dolphin menu and a Nautilus script; macOS: a Quick Action', () => {
    const files = linuxPlan({ cmd: '/opt/hive desk/hivedesk', args: [] }, { home: '/home/ana', env: {} });
    const desk = files[path.join('/home/ana', '.local', 'share', 'applications', 'hivedesk-open.desktop')];
    expect(desk).toContain('MimeType=inode/directory;');
    expect(desk).toContain('Exec="/opt/hive desk/hivedesk" %F');
    expect(Object.keys(files).some((f) => f.includes('servicemenus'))).toBe(true);
    const mac = macPlan({ cmd: '/usr/bin/open', args: ['-a', '/Applications/HiveDesk.app', '--args'] }, { home: '/Users/ana' });
    const wf = Object.entries(mac).find(([f]) => f.endsWith('document.wflow'))[1];
    expect(wf).toContain('/Applications/HiveDesk.app');
    expect(wf).toContain('com.apple.Automator.servicesMenu');
  });
  it('turns on and off on Linux in a home folder', () => {
    const home = tmp();
    const i = integration({ platform: 'linux', home, launcher: { cmd: '/opt/hivedesk/hivedesk', args: [] } });
    expect(i.status().enabled).toBe(false);
    i.enable();
    expect(i.status().enabled).toBe(true);
    i.disable();
    expect(i.status().enabled).toBe(false);
  });
});

const PAGE = '<!doctype html>\n<html>\n<head><title>Pizza</title><style>.tiny{font-size:9px}.faint{color:#999;background:#aaa}</style></head>\n<body>\n<header><h1>Pizza Bella</h1><p>Hot</p></header>\n<section><h2>Menu</h2><img src="img/margherita.png"></section>\n<section><h2>Contact</h2><form><input name="email" placeholder="Your email"><button></button></form><a href="missing.html">More</a></section>\n</body>\n</html>\n';

describe('in place editing', () => {
  it('changes text, style, order and removes, with the rest of the file untouched', () => {
    const t = applyEdit(PAGE, { path: [0, 0], tag: 'h1', text: 'Pizza Bella' }, { text: 'Pizza Roma' });
    expect(t.html).toBe(PAGE.replace('Pizza Bella', 'Pizza Roma'));
    const s = applyEdit(PAGE, { path: [0, 0], tag: 'h1' }, { style: { color: '#1d4ed8', 'font-size': '48px', position: 'fixed' } });
    expect(s.html).toContain('<h1 style="color: #1d4ed8; font-size: 48px">');
    const m = applyEdit(PAGE, { path: [2], tag: 'section' }, { move: 'up' });
    expect(m.html.indexOf('Contact')).toBeLessThan(m.html.indexOf('Menu'));
    // a path the browser sees differently: the tag and the text find it
    expect(applyEdit(PAGE, { path: [9, 9], tag: 'h2', text: 'Menu' }, { text: 'Our menu' }).html).toContain('<h2>Our menu</h2>');
    expect(() => applyEdit(PAGE, { path: [0], tag: 'header' }, { text: 'x' })).toThrow();
    expect(applyEdit(PAGE, { path: [1, 1], tag: 'img' }, { attr: { alt: 'Margherita', onclick: 'x' } }).html).toContain('<img src="img/margherita.png" alt="Margherita">');
    expect(parseHtml('<ul><li>a<li>b</ul>').children[0].children).toHaveLength(2);
  });
});

describe('publish, kit, personas, sketch', () => {
  it('publish writes a folder a static host can serve', () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, 'index.html'), PAGE);
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.writeFileSync(path.join(root, 'node_modules', 'x.js'), '');
    const out = path.join(tmp(), 'site');
    const r = buildSite({ root, out, baseUrl: 'https://ana.github.io/pizza/' });
    expect(r.files).toEqual(expect.arrayContaining(['index.html', '404.html', '.nojekyll', 'robots.txt', 'sitemap.xml']));
    expect(r.files.some((f) => f.includes('node_modules'))).toBe(false);
    expect(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8')).toContain('<loc>https://ana.github.io/pizza/</loc>');
    expect(pagesUrl('git@github.com:ana/pizza.git')).toBe('https://ana.github.io/pizza/');
    expect(pagesUrl('https://github.com/ana/ana.github.io')).toBe('https://ana.github.io/');
    expect(sitemap(['a/index.html'], 'https://x.y')).toContain('<loc>https://x.y/a/</loc>');
  });
  it('the business kit adds logo, SEO, WhatsApp, contact form and a test Pix checkout', () => {
    expect(crc16('123456789')).toBe('29B1');
    const pix = pixPayload({ key: 'ana@pizza.com', name: 'Pizza Bella', city: 'Sao Paulo', amount: 49.9 });
    expect(pix.startsWith('000201')).toBe(true);
    expect(pix).toContain('br.gov.bcb.pix');
    expect(pix).toContain('540549.90');
    expect(pix.slice(-4)).toBe(crc16(pix.slice(0, -4)));
    expect(logoSvg('Pizza Bella', '#DC2626')).toContain('>PB<');
    const root = tmp();
    fs.writeFileSync(path.join(root, 'index.html'), PAGE);
    const words = { contact: 'Contact', name: 'Name', email: 'Email', message: 'Message', send: 'Send', checkout: 'Buy', testMode: 'TEST MODE', pixHint: 'Pix', card: 'Card', hello: 'Hi' };
    const r = applyKit(root, { name: 'Pizza Bella', description: 'Wood fired pizza', whatsapp: '+55 11 99999-0000', city: 'Sao Paulo', color: '#DC2626' }, words);
    expect(r.written).toEqual(expect.arrayContaining(['index.html', 'logo.svg', 'sitemap.xml', 'robots.txt', 'hivedesk-shop.json']));
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    for (const s of ['og:title', 'application/ld+json', 'wa.me/5511999990000', 'id="contato"', 'data-mode="test"', 'name="viewport"']) expect(html).toContain(s);
    applyKit(root, { name: 'Pizza Bella' }, words);
    expect(fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<!-- hivedesk-kit:body -->/g)).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'hivedesk-shop.json'), 'utf8')).mode).toBe('test');
  });
  it('test personas find the real problems and fix the safe ones', () => {
    expect(contrast('#000', '#fff')).toBeCloseTo(21, 0);
    expect(cssProblems('.a{font-size:9px}.b{width:1200px}').map((p) => p.kind)).toEqual(['small_text', 'too_wide']);
    const root = tmp();
    fs.writeFileSync(path.join(root, 'index.html'), PAGE);
    const r = runPersonas(root, { fix: true });
    const all = r.personas.flatMap((p) => p.findings.map((f) => f.kind));
    for (const k of ['no_viewport', 'broken_link', 'missing_file', 'button_no_words', 'field_no_label', 'no_language', 'image_no_alt', 'small_text', 'low_contrast']) expect(all).toContain(k);
    expect(r.personas.find((p) => p.id === 'ana').steps.some((s) => s.do === 'fill')).toBe(true);
    const fixed = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    expect(fixed).toContain('name="viewport"');
    expect(fixed).toContain('<html lang="en">');
    expect(fixed).toContain('alt="margherita"');
    expect(fixed).toContain('aria-label="Your email"');
    expect(fs.existsSync(r.replay)).toBe(true);
    // after the fixes, those findings are gone
    const again = runPersonas(root).personas.flatMap((p) => p.findings.map((f) => f.kind));
    for (const k of ['no_viewport', 'no_language', 'image_no_alt', 'field_no_label']) expect(again).not.toContain(k);
  });
  it('sketch to layout finds the bands and columns and builds a page with the person\'s brand', () => {
    for (const cards of [2, 3, 4]) {
      const bands = findBands(decodePng(wireframePng({ cards })));
      expect(bands.map((b) => b.role)).toEqual(['nav', 'hero', 'cards', 'footer']);
      expect(bands[2].columns).toBe(cards);
    }
    const html = layoutHtml(findBands(decodePng(wireframePng({ cards: 3 }))), { name: 'Pizza Bella', tagline: 'Wood fired', color: '#DC2626' }, { cta: 'Order', card: 'Item', cardText: 'Text', link: 'Link', cards: 'Highlights', text: 'About', textBody: 'Body', tagline: '' });
    expect(html).toContain('<h1>Pizza Bella</h1>');
    expect(html.match(/class="card"/g)).toHaveLength(3);
    expect(html).toContain('--brand: #DC2626');
  });
});

describe('LAN share', () => {
  it('serves the page with the live script, refuses other keys, reloads and relays cursors', async () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, 'index.html'), PAGE);
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, '.git', 'config'), 'secret');
    expect(injectLive('<body><p>x</p></body>', 'k')).toBe('<body><p>x</p><script src="/s/k/__hd/live.js" data-hd-live="1"></script></body>');
    expect(lanAddresses({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }], eth: [{ family: 'IPv4', address: '8.8.8.8' }, { family: 'IPv4', address: '192.168.0.7' }] })).toEqual(['192.168.0.7', '8.8.8.8']);
    const s = createShareServer({ root: () => root, host: '127.0.0.1' });
    await s.listen(0);
    const u = s.urls();
    const page = await (await fetch(u.local)).text();
    expect(page).toContain(`/s/${s.key}/__hd/live.js`);
    expect((await fetch(u.local.replace(s.key, 'f'.repeat(24)))).status).toBe(404);
    expect((await fetch(`${u.local}.git/config`)).status).toBe(404);
    expect(await (await fetch(`${u.local}__hd/live.js`)).text()).toContain(`var KEY = '${s.key}'`);
    const events = [];
    const got = new Promise((resolve) => {
      http.get(`${u.local}__hd/events`, (res) => {
        res.setEncoding('utf8');
        res.on('data', (d) => { events.push(d); if (events.join('').includes('event: reload')) { res.destroy(); resolve(); } });
      });
    });
    const seen = [];
    s.on((ev, c) => seen.push([ev, c.name]));
    await sleep(100);
    await fetch(`${u.local}__hd/cursor`, { method: 'POST', body: JSON.stringify({ id: 'p1', name: 'Bia', x: 0.5, y: 100 }) });
    s.reload();
    await got;
    expect(events.join('')).toContain('"name":"Bia"');
    expect(seen).toEqual([['cursor', 'Bia']]);
    await s.close();
  });
});

describe('plug-in commands', () => {
  function stub() {
    const cmds = new Map();
    const frames = [];
    return { cmds, frames, server: { command: (t, fn) => cmds.set(t, fn) }, bus: { live: (type, data) => frames.push({ type, data }) }, run: (t, d = {}) => cmds.get(t)(d, null, { origin: { kind: 'user' } }) };
  }
  it('opens folders and files, keeps recent and pinned, scans the project, edits and shares', async () => {
    const home = tmp();
    const ws = tmp();
    const s = stub();
    const p = devchatPlugin({ bus: s.bus, server: s.server, config: { home, host: '127.0.0.1' }, toolbox: { ws: { root: ws } } });
    const proj = tmp();
    fs.writeFileSync(path.join(proj, 'index.html'), PAGE);
    fs.writeFileSync(path.join(proj, 'server.js'), "app.get('/api/menu', h)\napp.post('/api/order', h)\n");
    fs.writeFileSync(path.join(proj, 'sales.csv'), 'month,total\njan,10\nfeb,12\n');
    const o = await s.run('folder.open', { path: path.join(proj, 'index.html'), from: 'cli' });
    expect(o).toMatchObject({ root: proj, file: 'index.html', from: 'cli' });
    expect(s.frames.find((f) => f.type === 'folder.open').data.root).toBe(proj);
    expect((await s.run('folder.pending')).open).toHaveLength(1);
    expect((await s.run('folder.pending')).open).toHaveLength(0);
    expect((await s.run('folder.recent')).recent[0].root).toBe(proj);
    expect((await s.run('folder.pin', { root: proj })).pinned).toEqual([proj]);
    await expect(s.run('folder.open', { path: path.join(proj, 'nope') })).rejects.toMatchObject({ code: 'not_found' });
    const scan = await s.run('devchat.scan', { root: proj });
    expect(scan.endpoints).toEqual([{ method: 'GET', path: '/api/menu', file: 'server.js' }, { method: 'POST', path: '/api/order', file: 'server.js' }]);
    expect(scan.tables[0]).toMatchObject({ file: 'sales.csv', header: ['month', 'total'] });
    expect(findEndpoints(proj)).toHaveLength(2);
    expect(findTables(proj)[0].rows).toHaveLength(2);
    await expect(s.run('devchat.try', { url: 'https://example.com/' })).rejects.toMatchObject({ code: 'forbidden' });
    const e = await s.run('wow.edit', { root: proj, page: '/', at: { path: [0, 0], tag: 'h1', text: 'Pizza Bella' }, change: { text: 'Pizza Roma' } });
    expect(e).toMatchObject({ file: 'index.html', did: 'text', changed: true });
    expect(fs.readFileSync(path.join(proj, 'index.html'), 'utf8')).toContain('<h1>Pizza Roma</h1>');
    await expect(s.run('wow.edit', { root: proj, file: '../x.html', at: {}, change: { text: 'x' } })).rejects.toMatchObject({ code: 'bad_request' });
    const sh = await s.run('wow.share', { root: proj });
    expect(sh.qr.text).toBe(sh.lan[0] || sh.local);
    expect(sh.qr.svg).toBe(qrSvg(encodeQR(sh.qr.text, { ecl: 'M' }), { margin: 3, dark: '#111827', light: '#FFFFFF', title: 'QR' }));
    expect(await (await fetch(sh.local)).text()).toContain('Pizza Roma');
    await s.run('wow.share.stop');
    const sk = await s.run('wow.sketch', { image: wireframePng({ cards: 2 }).toString('base64'), brand: { name: 'Bella' }, words: {}, root: proj });
    expect(sk.file).toMatch(/^layout-.*\.html$/);
    expect(sk.bands.map((b) => b.role)).toContain('cards');
    await expect(s.run('folder.watch', { root: proj })).resolves.toMatchObject({ watching: true });
    await s.run('folder.unwatch', { root: proj });
    // a peer never reaches these commands
    await expect(s.cmds.get('folder.open')({ path: proj }, null, { origin: { kind: 'peer' } })).rejects.toMatchObject({ code: 'forbidden' });
    await p.close();
  });
});
