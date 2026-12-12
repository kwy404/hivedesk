// A small shop served on 127.0.0.1 for the agent browser tests and the smoke stage: a home page that loads its
// own script, an ad script, a tracking pixel from another site and an ad frame, a shoes page with prices, a
// search, a contact form and a sign in page. Every request is counted, so a test can prove an ad was never
// fetched and a form was never sent without a yes.
import http from 'node:http';

const page = (title, body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;

/** The pages; `origin` is http://127.0.0.1:<port>, `third` is a second origin for third party requests. */
export function pages(origin, third = 'http://www.google-analytics.com') {
  return {
    '/': page('Fake Shop', [
      '<header><a href="/shoes">Shoes</a> <a href="/contact">Contact us</a> <a href="/login">Sign in</a></header>',
      '<form action="/search" method="get" role="search"><input type="search" name="q" aria-label="Search the shop"><button type="submit">Search</button></form>',
      '<main><h1>Welcome to Fake Shop</h1><p>Good shoes at fair prices.</p></main>',
      '<img src="/img/logo.png" alt="Fake Shop logo">',
      `<img src="${third}/collect?tid=UA-1&t=pageview" alt="">`,
      '<iframe src="/ads/banner/frame.html"></iframe>'
    ].join(''), '<script src="/js/app.js"></script><script src="/pagead/js/adsbygoogle.js"></script><link rel="stylesheet" href="/css/site.css">'),
    '/shoes': page('Shoes - Fake Shop', [
      '<a href="/">Home</a>',
      '<main><h1>Shoes</h1><table><tr><th>Model</th><th>Price</th></tr><tr><td>Blue runner</td><td>R$ 199</td></tr><tr><td>Red walker</td><td>R$ 149</td></tr></table>',
      '<p>The blue runner costs R$ 199.</p></main>',
      '<form action="/buy" method="post"><input type="hidden" name="item" value="blue"><button type="submit">Buy now</button></form>'
    ].join('')),
    '/contact': page('Contact - Fake Shop', [
      '<a href="/">Home</a>',
      '<main><h1>Contact us</h1>',
      '<form action="/contact" method="post"><label for="name">Your name</label><input id="name" name="name" type="text">',
      '<label for="msg">Message</label><textarea id="msg" name="message"></textarea>',
      '<button type="submit">Send</button></form></main>'
    ].join('')),
    '/login': page('Sign in - Fake Shop', [
      '<main><h1>Sign in</h1><form action="/login" method="post">',
      '<input type="email" name="email" aria-label="Email"><input type="password" name="password" aria-label="Password">',
      '<button type="submit">Sign in</button></form></main>'
    ].join('')),
    '/ads/banner/frame.html': page('ad', '<p>An ad</p>'),
    // privacy: the page reports what it can learn about the machine, whether its ad box is hidden, and its
    // cookies; a frame from another site (localhost instead of 127.0.0.1) shows whether third-party cookies go out
    '/privacy': page('Privacy - Fake Shop', [
      '<main><h1>Privacy check</h1><div class="ad-banner" id="adb">Sponsored: buy now</div><p id="ok">Plain content stays.</p></main>',
      `<iframe src="${String(origin).replace('127.0.0.1', 'localhost')}/3p/frame" title="third party"></iframe>`,
      `<script>${PRIVACY_PROBE}</script>`
    ].join(''))
  };
}

// What a fingerprinting script reads, sent back to the server as /report?d=<json>.
export const PRIVACY_PROBE = `(() => {
  const d = { hc: navigator.hardwareConcurrency, dm: navigator.deviceMemory ?? null, sw: screen.width, sh: screen.height, ua: navigator.userAgent, wd: navigator.webdriver, bat: typeof navigator.getBattery };
  try { const gl = document.createElement('canvas').getContext('webgl'); const e = gl && gl.getExtension('WEBGL_debug_renderer_info'); d.gl = e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : null; } catch (err) { d.gl = 'error'; }
  addEventListener('load', () => setTimeout(() => {
    d.adDisplay = getComputedStyle(document.getElementById('adb')).display;
    d.okDisplay = getComputedStyle(document.getElementById('ok')).display;
    d.cookie = document.cookie;
    new Image().src = '/report?d=' + encodeURIComponent(JSON.stringify(d));
  }, 400));
})();`;

/**
 * Starts the site. Resolves { origin, hits: Map<path, n>, posts: Array<{ path, body }>, count(prefix), close() }.
 * @param {{ third?: string }} [o]
 */
export function startFakeSite(o = {}) {
  const hits = new Map();
  const posts = [];
  const reports = [];
  const thirdParty = [];
  const tls = { attempts: 0 };
  let origin = '';
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    hits.set(u.pathname, (hits.get(u.pathname) || 0) + 1);
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        posts.push({ path: u.pathname, body: Object.fromEntries(new URLSearchParams(body)) });
        send(200, 'text/html; charset=utf-8', page('Thank you - Fake Shop', `<main><h1>Thank you</h1><p>We got your ${u.pathname.slice(1)}.</p><a href="/">Home</a></main>`));
      });
      return;
    }
    if (u.pathname === '/report') { try { reports.push({ host: req.headers.host, ...JSON.parse(u.searchParams.get('d') || '{}') }); } catch { /* not JSON */ } return send(204, 'image/gif', ''); }
    if (u.pathname.startsWith('/3p/')) {
      thirdParty.push({ path: u.pathname, host: req.headers.host, cookie: req.headers.cookie || '', site: req.headers['sec-fetch-site'] || '' });
      if (u.pathname === '/3p/set') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': ['tp=1; Path=/; SameSite=None; Secure', 'tplax=1; Path=/'] });
        return res.end(page('Cookie set', '<p>cookie set</p>'));
      }
      return send(200, 'text/html; charset=utf-8', page('Third party', '<p>third party frame</p>'));
    }
    if (u.pathname === '/privacy') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': 'first=1; Path=/; SameSite=Lax' });
      return res.end(pages(origin, o.third)['/privacy']);
    }
    const all = pages(origin, o.third);
    if (all[u.pathname]) return send(200, 'text/html; charset=utf-8', all[u.pathname]);
    if (u.pathname === '/search') return send(200, 'text/html; charset=utf-8', page(`Search: ${u.searchParams.get('q') || ''} - Fake Shop`, `<main><h1>Results for ${String(u.searchParams.get('q') || '').replace(/[<>&"]/g, '')}</h1><a href="/shoes">Blue runner shoes</a></main>`));
    if (u.pathname.endsWith('.js')) return send(200, 'text/javascript', 'window.loaded = (window.loaded || 0) + 1;');
    if (u.pathname.endsWith('.css')) return send(200, 'text/css', 'body { font-family: sans-serif; }');
    if (u.pathname.endsWith('.png')) return send(200, 'image/png', Buffer.from('89504e470d0a1a0a', 'hex'));
    if (u.pathname === '/favicon.ico') return send(204, 'image/x-icon', '');
    send(404, 'text/plain', 'not found');
  });
  // An https:// try on this plain server (the HTTPS upgrade) arrives as a TLS hello: counted, then dropped.
  server.on('clientError', (err, socket) => {
    if (err?.rawPacket?.[0] === 0x16) tls.attempts++;
    try { socket.destroy(); } catch { /* gone */ }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      origin = `http://127.0.0.1:${server.address().port}`;
      resolve({
        origin, hits, posts, reports, thirdParty, tls,
        port: server.address().port,
        /** Requests whose path starts with prefix. */
        count: (prefix) => [...hits].filter(([p]) => p.startsWith(prefix)).reduce((s, [, n]) => s + n, 0),
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); })
      });
    });
  });
}
