// Smoke stage "devwow": the Dev mode extras of the packaged app (src/devchat, wow.* commands), one check each, on
// a small site made by this driver:
//   1. QR to the phone: wow.share serves the preview; its QR SVG is exactly ui/lend/core/qr.js for the link it
//      encodes, and that link (LAN when there is one, else this computer) serves the page with the live script;
//   2. live reload: a file changed on disk sends a reload event to the open page (server sent events);
//   3. multiplayer: a guest cursor posted to the shared page reaches the other viewers and the app (wow.cursor);
//   4. in-place visual editing: wow.edit changes the clicked heading in the file (a backup is kept), and a style
//      change only takes the safe properties;
//   5. publish: wow.publish writes a deployable folder (index.html, 404.html, .nojekyll, robots.txt and, with the
//      site address, sitemap.xml),
//      and Netlify gets the deploy command;
//   6. business kit: wow.kit writes the logo, the SEO and the contact form into the page, and a test mode shop
//      file whose Pix code has a valid CRC;
//   7. test personas: wow.personas finds the picture without words and the missing language, and with fix on
//      repairs both with a backup;
//   8. sketch to layout: a wireframe picture becomes a page with a menu, a big banner, three cards and a footer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { tools, collect, waitUntil, appFile } from '../lib/stage.mjs';

/** Opens a server sent events stream; events land in list as { event, data }. */
function events(url) {
  const list = [];
  const req = http.get(url, (res) => {
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (ev) { try { list.push({ event: ev, data: JSON.parse(data || '{}') }); } catch { list.push({ event: ev, data }); } }
      }
    });
  });
  req.on('error', () => {});
  return { list, close: () => req.destroy() };
}

function post(url, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(data);
  });
}

export default async function stage(ctx) {
  const { client, log } = ctx;
  const { fail, cmd } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-wow-')));
  const file = (rel) => path.join(root, rel);
  fs.writeFileSync(file('index.html'), '<!doctype html>\n<html>\n<head><meta charset="utf-8"><title>Bakery</title></head>\n<body>\n<h1>Fresh bread</h1>\n<p>Every morning.</p>\n<img src="bread.png">\n<a href="about.html">About us</a>\n</body>\n</html>\n');
  fs.writeFileSync(file('about.html'), '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>About</title></head><body><h1>About</h1></body></html>\n');
  fs.writeFileSync(file('bread.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  const ws = await client.connect();
  const frames = collect(client, (type) => ['wow.cursor', 'wow.edited'].includes(type));
  let sse = null;
  try {
    // 1. QR to the phone
    const { encodeQR, qrSvg } = await import(appFile(ctx, 'ui/lend/core/qr.js'));
    const sh = await cmd('wow.share', { root });
    const expected = qrSvg(encodeQR(sh.qr.text, { ecl: 'M' }), { margin: 3, dark: '#111827', light: '#FFFFFF', title: 'QR' });
    detail.share = { local: sh.local, lan: sh.lan, encodes: sh.qr.text };
    if (sh.qr.svg !== expected) fail('the QR code does not encode the preview link');
    if (sh.qr.text !== (sh.lan[0] || sh.local)) fail('the QR code does not carry the network link of the preview', detail.share);
    let page = await fetch(sh.local).then(async (r) => ({ status: r.status, text: await r.text() }));
    if (page.status !== 200 || !page.text.includes('Fresh bread') || !page.text.includes('__hd/live.js')) fail('the shared preview does not serve the page with its live script', { status: page.status, text: page.text.slice(0, 300) });
    if (sh.lan[0]) {
      const viaLan = await fetch(sh.lan[0]).then((r) => r.status).catch((err) => `error: ${err.message}`);
      detail.share.lanStatus = viaLan;
      if (viaLan !== 200) fail('the network link in the QR code does not open the page', detail.share);
    }

    // 2. live reload
    sse = events(`${sh.local}__hd/events`);
    await new Promise((r) => setTimeout(r, 800));
    fs.writeFileSync(file('about.html'), fs.readFileSync(file('about.html'), 'utf8').replace('About', 'About the bakery'));
    if (!await waitUntil(() => sse.list.find((e) => e.event === 'reload'), 15000)) fail('a change on disk did not reload the shared page');

    // 3. multiplayer cursors
    const status = await post(`${sh.local}__hd/cursor`, { id: 'guest-ana', name: 'Ana', x: 0.4, y: 0.3, page: '/' });
    if (status !== 204) fail(`posting a guest cursor answered ${status}`);
    if (!await waitUntil(() => sse.list.find((e) => e.event === 'cursor' && e.data?.name === 'Ana'), 8000)) fail('the guest cursor did not reach the other viewers');
    if (ws === 'open' && !await waitUntil(() => frames.list.find((f) => f.type === 'wow.cursor' && f.data?.name === 'Ana'), 8000)) fail('the guest cursor did not reach the app');
    await cmd('wow.cursor', { name: 'Bia', x: 0.5, y: 0.5, page: '/' });
    if (!await waitUntil(() => sse.list.find((e) => e.event === 'cursor' && e.data?.name === 'Bia'), 8000)) fail('the cursor of the app did not reach the guests');

    // 4. in-place visual editing
    const ed = await cmd('wow.edit', { root, page: '/', at: { tag: 'h1', text: 'Fresh bread' }, change: { text: 'Fresh bread and cakes' } });
    detail.edit = ed;
    if (!ed.changed || !fs.readFileSync(file('index.html'), 'utf8').includes('<h1>Fresh bread and cakes</h1>')) fail('the in-place edit did not change the file', ed);
    if (!fs.readdirSync(file('.hivedesk/edits')).length) fail('the in-place edit kept no backup');
    await cmd('wow.edit', { root, page: '/', at: { tag: 'p', text: 'Every morning.' }, change: { style: { color: '#b45309', position: 'fixed' } } });
    const styled = fs.readFileSync(file('index.html'), 'utf8');
    if (!/<p style="[^"]*color: ?#b45309/.test(styled) || /position/.test(styled)) fail('a style edit did not keep only the safe properties', styled.slice(0, 400));
    page = await fetch(sh.local).then((r) => r.text());
    if (!page.includes('Fresh bread and cakes')) fail('the shared page does not show the edit');
    await cmd('wow.share.stop', {});

    // 5. publish
    const pub = await cmd('wow.publish', { root, target: 'folder', baseUrl: 'https://bella.example.com/' });
    detail.publish = { dir: pub.dir, files: pub.files };
    for (const f of ['index.html', '404.html', '.nojekyll', 'sitemap.xml', 'robots.txt', 'about.html']) if (!fs.existsSync(path.join(pub.dir, f))) fail(`the published folder has no ${f}`, detail.publish);
    if (!fs.readFileSync(path.join(pub.dir, 'sitemap.xml'), 'utf8').includes('https://bella.example.com/about.html')) fail('the sitemap does not list the pages at the site address');
    if (fs.existsSync(path.join(pub.dir, '.hivedesk'))) fail('the published folder carries the private .hivedesk folder');
    const net = await cmd('wow.publish', { root, target: 'netlify' });
    if (!/netlify/.test(net.command?.command || '')) fail('Netlify did not get its deploy command', net);

    // 6. business kit
    const kit = await cmd('wow.kit', { root, business: { name: 'Bella Bakery', description: 'Bread and cakes', whatsapp: '+55 11 99999-0000', email: 'hi@example.com', city: 'Sao Paulo', color: '#b45309', price: 12.5, pixKey: 'bella@example.com' }, words: { contact: 'Contact us', send: 'Send', checkout: 'Buy', testMode: 'Test mode' } });
    detail.kit = kit.written;
    for (const f of ['index.html', 'logo.svg', 'sitemap.xml', 'robots.txt', 'hivedesk-shop.json']) if (!kit.written.includes(f)) fail(`the business kit did not write ${f}`, kit.written);
    const withKit = fs.readFileSync(file('index.html'), 'utf8');
    if (!withKit.includes('application/ld+json') || !withKit.includes('wa.me/5511999990000') || !/<form[^>]*hd-contact|<form/.test(withKit)) fail('the page did not get the SEO, WhatsApp and contact parts', withKit.slice(0, 500));
    if (JSON.parse(fs.readFileSync(file('hivedesk-shop.json'), 'utf8')).mode !== 'test') fail('the shop is not in test mode');
    const { crc16 } = await import(appFile(ctx, 'src/devchat/kit.js'));
    if (crc16(kit.pix.slice(0, -4)) !== kit.pix.slice(-4)) fail('the Pix code has a wrong CRC', kit.pix);

    // 7. test personas
    fs.writeFileSync(file('menu.html'), '<!doctype html><html><head><title>Menu</title></head><body><img src="bread.png"><p>Bread</p></body></html>\n');
    fs.writeFileSync(file('index.html'), fs.readFileSync(file('index.html'), 'utf8').replace(/<\/body>(?![\s\S]*<\/body>)/i, '<a href="menu.html">Menu</a>\n</body>'));
    const seen = await cmd('wow.personas', { root });
    const kinds = new Set(seen.personas.flatMap((p) => p.findings.map((f) => f.kind)));
    detail.personas = { pages: seen.pages.length, total: seen.total, kinds: [...kinds] };
    for (const k of ['image_no_alt', 'no_language']) if (!kinds.has(k)) fail(`the test personas did not find ${k}`, detail.personas);
    const fixed = await cmd('wow.personas', { root, fix: true });
    const menu = fs.readFileSync(file('menu.html'), 'utf8');
    detail.personas.fixed = fixed.fixed.length;
    if (!/<html[^>]*lang=/.test(menu) || !/<img[^>]*alt=/.test(menu)) fail('the safe fixes were not written', menu);
    if (!fs.existsSync(file('.hivedesk/personas'))) fail('the persona fixes kept no backup');

    // 8. sketch to layout
    const { wireframePng } = await import(appFile(ctx, 'src/devchat/sketch.js'));
    const sk = await cmd('wow.sketch', { root, image: wireframePng({ cards: 3 }).toString('base64'), brand: { name: 'Bella', tagline: 'Fresh every day', color: '#b45309' }, words: { cta: 'Order', card: 'Item', cardText: 'Text', link: 'Link', cards: 'Highlights', text: 'About', textBody: 'Body', tagline: '' } });
    const roles = sk.bands.map((b) => b.role);
    detail.sketch = { roles, file: sk.file };
    for (const r of ['nav', 'hero', 'cards', 'footer']) if (!roles.includes(r)) fail(`the sketch did not find the ${r}`, detail.sketch);
    if ((sk.html.match(/class="card"/g) || []).length !== 3) fail('the layout does not have the three cards of the picture', detail.sketch);
    if (!sk.file || !fs.existsSync(file(sk.file))) fail('the layout was not written next to the page', detail.sketch);

    log(`devwow: qr ${sh.lan.length ? 'lan' : 'local'}, reload, cursors, edit, publish ${pub.files.length} files, kit, personas ${seen.total} findings, sketch ${roles.join('/')}`);
    return { ok: true, detail };
  } finally {
    sse?.close();
    frames.off();
    await cmd('wow.share.stop', {}).catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}
