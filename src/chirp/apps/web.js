// The in-world .hive web of Chirp: fictional domains on a made-up top level (name.hive) that exist only inside
// the app. They are never looked up in real DNS: the engine renders them and the window shows them in a small
// sandboxed browser view (GET /api/chirp/hiveweb?d=<domain>&p=<path>, token only, a sandbox CSP with no network).
// Characters have sites made from templates (portfolios, stores, blogs, company sites, fan pages and scam pages
// that imitate only in-world brands). Stores sell in fictional F$ through the Favo bank. The user buys a domain
// and hosts a site from a template, from a folder (Dev mode) or from files; when they post the link on Chirp,
// characters visit: visits, clicks, time on page, comments on the design, purchases, shares, roasts and viral
// spikes in an analytics page. Forms on scam pages never send what was typed (the browser sends only which
// fields were filled), so a real HiveDesk login or card can never reach them; after the user falls for one the
// browser shows the warning signs a real phishing page has. Moderation takes sites down.
import fs from 'node:fs';
import path from 'node:path';
import { ME, DAY, HOUR, round2, clamp, fail, newId, pick, hash, makeRng, slug } from './util.js';

export const TLD = '.hive';
export const DOMAIN_PRICE = 40;
export const TEMPLATES = ['portfolio', 'store', 'blog', 'company', 'fan', 'scam'];
export const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?\.hive$/;
const MAX_FILES = 80;
const MAX_FILE = 2 * 1024 * 1024;
const MAX_TOTAL = 10 * 1024 * 1024;
const ALLOWED = /\.(html?|css|js|mjs|json|txt|svg|png|jpe?g|gif|webp|ico|woff2?)$/i;
const MIME = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', txt: 'text/plain', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2' };
/** In-world brands a scam page may imitate (never a real one). */
export const SCAM_BRANDS = ['Favo', 'Panela', 'Rumo', 'Prive', 'Chirp'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const normDomain = (d) => {
  let s = String(d || '').trim().toLowerCase().replace(/^hive:\/\//, '').replace(/^hivedesk:\/\/web\//, '').split(/[/?#]/)[0];
  if (s && !s.endsWith(TLD)) s += TLD;
  return s;
};

const PALETTES = [['#1d2433', '#f4f1ea', '#c8553d'], ['#0f3d3e', '#f1f1e6', '#e2a33a'], ['#2b2d42', '#edf2f4', '#ef233c'], ['#283618', '#fefae0', '#bc6c25'], ['#22223b', '#f2e9e4', '#9a8c98'], ['#1b263b', '#e0e1dd', '#4ea8de']];
const PRODUCT = { pt: ['Caneca artesanal', 'Camiseta estampada', 'Poster assinado', 'Ebook de receitas', 'Curso em video', 'Kit de adesivos'], en: ['Handmade mug', 'Printed tee', 'Signed poster', 'Recipe ebook', 'Video course', 'Sticker pack'] };
const LINES = {
  pt: { praise: ['que site lindo, tipografia muito boa', 'achei o layout limpo e rapido', 'curti as cores, muito profissional', 'compraria so pelo design'], roast: ['esse site parece de 2009', 'fonte de convite de casamento num site de loja? coragem', 'demorei 3 minutos pra achar o botao', 'o contraste ta me cegando'], share: ['olha esse site: {d}', 'achei isso aqui {d}'] },
  en: { praise: ['beautiful site, great type', 'clean and fast layout', 'love the colors, very professional', 'would buy just for the design'], roast: ['this site looks like 2009', 'wedding invitation font on a store? bold', 'took me 3 minutes to find the button', 'the contrast is blinding me'], share: ['check this site: {d}', 'found this {d}'] }
};

/* ---------- page rendering (the HTML lives only inside the in-app browser) ---------- */
/** The little script every page gets: links and forms talk to the app window, never to the network. */
const BRIDGE = `<script>(function(){var P=parent;function go(h){P.postMessage({hiveweb:1,type:'nav',href:h},'*')}
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a,[data-buy]');if(!a)return;var b=a.getAttribute('data-buy');if(b){e.preventDefault();P.postMessage({hiveweb:1,type:'buy',id:b},'*');return}var h=a.getAttribute('href')||'';if(/^#/.test(h))return;e.preventDefault();P.postMessage({hiveweb:1,type:'click',href:h},'*');go(h)},true);
document.addEventListener('submit',function(e){e.preventDefault();var f=e.target,out=[];for(var i=0;i<f.elements.length;i++){var x=f.elements[i];if(!x.name&&!x.type)continue;out.push({name:String(x.name||'').slice(0,40),type:String(x.type||'').slice(0,20),filled:!!(x.value&&String(x.value).length)});x.value=''}P.postMessage({hiveweb:1,type:'form',action:f.getAttribute('action')||'',fields:out},'*')},true);
var t0=Date.now();addEventListener('pagehide',function(){P.postMessage({hiveweb:1,type:'time',ms:Date.now()-t0},'*')})})();</script>`;

function shell(site, body, title = site.title) {
  const [ink, paper, accent] = site.palette || PALETTES[0];
  const nav = (site.pages || ['/']).map((p) => `<a href="${esc(p)}">${esc(p === '/' ? (site.lang === 'pt' ? 'Inicio' : 'Home') : p.slice(1))}</a>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:${site.font || 'system-ui,sans-serif'};background:${paper};color:${ink};line-height:1.55}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:16px 20px;border-bottom:1px solid ${ink}22}header b{font-size:18px;margin-right:auto}
nav a{color:${ink};margin-left:14px;text-decoration:none;opacity:.8}main{max-width:880px;margin:0 auto;padding:24px 20px}h1{font-size:30px;line-height:1.2;margin:8px 0}
.hero{padding:32px 0}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:14px}.card{border:1px solid ${ink}22;border-radius:10px;padding:14px;background:${paper}}
.ph{aspect-ratio:4/3;border-radius:8px;background:linear-gradient(135deg,${accent}55,${ink}22)}button,.btn{background:${accent};color:${paper};border:0;border-radius:8px;padding:9px 14px;font:inherit;cursor:pointer;text-decoration:none;display:inline-block}
input{font:inherit;padding:9px;border:1px solid ${ink}44;border-radius:6px;width:100%;margin:4px 0 10px}form{max-width:360px}footer{padding:24px 20px;opacity:.6;font-size:13px;text-align:center}
@media(max-width:480px){h1{font-size:24px}nav a{margin-left:8px}}</style></head><body><header><b>${esc(site.title)}</b><nav>${nav}</nav></header><main>${body}</main><footer>${esc(site.domain)} &middot; ${esc(site.footer || '')}</footer>${BRIDGE}</body></html>`;
}

/** The HTML of a template site page. */
export function renderTemplate(site, p = '/') {
  const L = site.lang === 'pt';
  const items = (site.products || []).map((x) => `<div class="card"><div class="ph"></div><h3>${esc(x.name)}</h3><p>F$ ${Number(x.price).toFixed(2)}</p><button data-buy="${esc(x.id)}">${L ? 'Comprar' : 'Buy'}</button></div>`).join('');
  const posts = (site.posts || []).map((x) => `<article class="card"><h3>${esc(x.title)}</h3><p>${esc(x.body)}</p></article>`).join('');
  switch (site.template) {
    case 'store': return shell(site, p === '/about' ? `<h1>${L ? 'Sobre' : 'About'}</h1><p>${esc(site.about)}</p>` : `<section class="hero"><h1>${esc(site.tagline)}</h1></section><div class="grid">${items}</div>`);
    case 'blog': return shell(site, `<section class="hero"><h1>${esc(site.tagline)}</h1></section>${posts}`);
    case 'company': return shell(site, p === '/contact' ? `<h1>${L ? 'Contato' : 'Contact'}</h1><form action="/contact"><input name="name" placeholder="${L ? 'Nome' : 'Name'}"><input name="message" placeholder="${L ? 'Mensagem' : 'Message'}"><button>${L ? 'Enviar' : 'Send'}</button></form>` : `<section class="hero"><h1>${esc(site.tagline)}</h1><p>${esc(site.about)}</p><a class="btn" href="/contact">${L ? 'Fale com a gente' : 'Talk to us'}</a></section><div class="grid">${['1', '2', '3'].map((n) => `<div class="card"><div class="ph"></div><p>${L ? 'Servico' : 'Service'} ${n}</p></div>`).join('')}</div>`);
    case 'fan': return shell(site, `<section class="hero"><h1>${esc(site.tagline)}</h1><p>${esc(site.about)}</p></section><div class="grid">${[0, 1, 2, 3].map(() => '<div class="ph"></div>').join('')}</div>${posts}`);
    case 'scam': {
      const brand = esc(site.brand || 'Favo');
      return shell(site, `<section class="hero"><h1>${L ? `${brand}: sua conta sera BLOQUEADA hoje` : `${brand}: your account will be BLOCKED today`}</h1><p>${L ? 'Confirme seus dados em ate 10 minutos para evitar o bloqueio.' : 'Confirm your details within 10 minutes to avoid the block.'}</p>
<form action="/login"><input name="user" placeholder="${L ? 'Usuario ou CPF' : 'User or ID'}"><input name="password" type="password" placeholder="${L ? 'Senha' : 'Password'}"><input name="card" placeholder="${L ? 'Numero do cartao' : 'Card number'}"><input name="cvv" placeholder="CVV"><button>${L ? 'Confirmar agora' : 'Confirm now'}</button></form></section>`, `${brand} Seguranca`);
    }
    default: return shell(site, `<section class="hero"><h1>${esc(site.tagline)}</h1><p>${esc(site.about)}</p></section><div class="grid">${[0, 1, 2, 3, 4, 5].map((n) => `<div class="card"><div class="ph"></div><p>${L ? 'Projeto' : 'Project'} ${n + 1}</p></div>`).join('')}</div>`);
  }
}

/** Inlines the CSS, scripts and pictures of a hosted page, so it shows without any further request. */
export function inlinePage(html, readFile) {
  const data = (rel) => { const f = readFile(rel); if (!f) return null; const ext = rel.split('.').pop().toLowerCase(); return `data:${MIME[ext] || 'application/octet-stream'};base64,${f.toString('base64')}`; };
  let out = String(html);
  out = out.replace(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi, (tag) => { const href = /href=["']([^"']+)["']/i.exec(tag)?.[1]; const f = href && !/^[a-z]+:/i.test(href) ? readFile(href) : null; return f ? `<style>${f.toString('utf8').replace(/<\/style/gi, '<\\/style')}</style>` : ''; });
  out = out.replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (m, a, src, b) => { const f = !/^[a-z]+:/i.test(src) ? readFile(src) : null; return f ? `<script${a}${b}>${f.toString('utf8').replace(/<\/script/gi, '<\\/script')}</script>` : ''; });
  out = out.replace(/(<img\b[^>]*\bsrc=)["']([^"']+)["']/gi, (m, pre, src) => { if (/^(data|https?):/i.test(src)) return /^https?:/i.test(src) ? `${pre}""` : m; const d = data(src); return d ? `${pre}"${d}"` : `${pre}""`; });
  return out.includes('</body>') ? out.replace('</body>', `${BRIDGE}</body>`) : out + BRIDGE;
}

/** Things a moderator flags on a page: a password or card form that names an in-world brand. */
export function moderate(html) {
  const s = String(html || '');
  const pass = /type=["']?password/i.test(s);
  const card = /name=["']?(card|cartao|cvv|cc)/i.test(s);
  const brand = SCAM_BRANDS.some((b) => new RegExp(`\\b${b}\\b`, 'i').test(s));
  return (pass || card) && brand ? { flag: 'phishing' } : null;
}

export function createWeb(ctx, { dir = null } = {}) {
  const { S, now, rnd } = ctx;
  const W = (S.web ||= { sites: {}, bookmarks: [], history: [], phished: [], seeded: false, last: 0 });
  const L = () => (ctx.pt() ? LINES.pt : LINES.en);
  const siteDir = (domain) => (dir ? path.join(dir, 'sites', domain.replace(/[^a-z0-9.-]/g, '')) : null);

  function makeSite({ domain, owner, template, title, tagline, about = '', brand = null, products = null, posts = null }) {
    const r = makeRng(hash(domain));
    const lang = ctx.pt() ? 'pt' : 'en';
    const site = {
      domain, owner, template, title: String(title || domain).slice(0, 60), tagline: String(tagline || '').slice(0, 120), about: String(about || '').slice(0, 400), brand, lang,
      palette: PALETTES[Math.floor(r() * PALETTES.length)], font: r() < 0.5 ? 'Georgia,serif' : 'system-ui,sans-serif',
      pages: template === 'store' ? ['/', '/about'] : template === 'company' ? ['/', '/contact'] : ['/'],
      products: products || (template === 'store' ? PRODUCT[lang].slice(0, 3 + Math.floor(r() * 3)).map((n, i) => ({ id: `p${i}`, name: n, price: round2(15 + Math.floor(r() * 18) * 5) })) : []),
      posts: posts || [], files: false, down: false, reason: null, createdAt: now(),
      stats: { visits: 0, clicks: 0, secs: 0, purchases: 0, revenue: 0, shares: 0, comments: [], series: [], wave: null }
    };
    W.sites[domain] = site;
    return site;
  }

  /* ---------- characters' sites ---------- */
  function seed() {
    if (W.seeded && Object.keys(W.sites).length) return;
    const cast = ctx.cast();
    if (!cast.length) return;
    const pt = ctx.pt();
    for (const c of cast.slice(0, 10)) {
      const job = `${c.job || ''} ${c.bio || ''}`;
      const template = /shop|loja|store|seller|vend|baker|chef|artesan/i.test(job) ? 'store' : /writ|jornal|blog|critic|poet/i.test(job) ? 'blog' : /ceo|founder|company|empresa|consult|lawyer|advog/i.test(job) ? 'company' : /fan|music|sing|band|dj/i.test(job) ? 'fan' : 'portfolio';
      const domain = `${slug(c.handle || c.name).replace(/-/g, '')}${TLD}`;
      if (W.sites[domain] || !DOMAIN_RE.test(domain)) continue;
      makeSite({ domain, owner: c.id, template, title: c.name, tagline: template === 'store' ? (pt ? `A loja de ${c.name}` : `${c.name}'s shop`) : c.job || c.name, about: c.bio || '', posts: template === 'blog' || template === 'fan' ? [{ title: pt ? 'Primeiro post' : 'First post', body: c.bio || '' }] : null });
    }
    // two scam pages that imitate in-world brands, by nobody you know
    makeSite({ domain: `favo-seguranca-conta${TLD}`, owner: 'scam', template: 'scam', title: 'Favo', brand: 'Favo' });
    makeSite({ domain: `panela-cupom-gratis${TLD}`, owner: 'scam', template: 'scam', title: 'Panela', brand: 'Panela' });
    W.seeded = true;
    ctx.save();
  }

  const must = (domain) => { const s = W.sites[normDomain(domain)]; if (!s) throw fail('no_site', 'No such site.'); return s; };
  const summary = (s) => ({ domain: s.domain, owner: s.owner, mine: s.owner === ME, template: s.template, title: s.title, tagline: s.tagline, down: s.down, reason: s.reason, files: !!s.files, stats: { visits: s.stats.visits, purchases: s.stats.purchases, revenue: s.stats.revenue }, ownerName: ctx.sheet(s.owner)?.name || null });

  function state() {
    seed();
    const all = Object.values(W.sites);
    return { balance: ctx.balance(ME), price: DOMAIN_PRICE, templates: TEMPLATES.filter((t) => t !== 'scam'), directory: all.filter((s) => s.owner !== 'scam' && s.owner !== ME && !s.down).map(summary), mine: all.filter((s) => s.owner === ME).map(summary), bookmarks: W.bookmarks, history: W.history.slice(-30).reverse(), phished: W.phished.slice(-10) };
  }

  /** The page of a domain: { html } (or the down page). Never looks anything up outside the app. */
  function page(domain, p = '/') {
    const d = normDomain(domain);
    if (!DOMAIN_RE.test(d)) return { status: 400, html: notFound(d, 'bad') };
    const s = W.sites[d];
    if (!s) return { status: 404, html: notFound(d, 'none') };
    if (s.down) return { status: 451, html: notFound(d, 'down', s.reason) };
    let p2 = `/${String(p || '/').replace(/^\/+/, '').split(/[?#]/)[0]}`;
    if (s.files && siteDir(d)) {
      const root = siteDir(d);
      const read = (rel) => {
        const clean = path.normalize(String(rel).replace(/^\/+/, '').split(/[?#]/)[0]);
        const abs = path.join(root, clean);
        if (!abs.startsWith(root + path.sep) || !ALLOWED.test(abs)) return null;
        try { const st = fs.statSync(abs); return st.isFile() && st.size <= MAX_FILE ? fs.readFileSync(abs) : null; } catch { return null; }
      };
      if (p2.endsWith('/')) p2 += 'index.html';
      if (!/\.[a-z0-9]+$/i.test(p2)) p2 += '.html';
      const f = read(p2) || read('index.html');
      if (!f) return { status: 404, html: notFound(d, 'none') };
      const relRead = (rel) => read(path.posix.join(path.posix.dirname(p2), rel));
      return { status: 200, html: inlinePage(f.toString('utf8'), relRead) };
    }
    if (!s.pages.includes(p2)) p2 = '/';
    return { status: 200, html: renderTemplate(s, p2) };
  }
  const notFound = (d, why, reason) => shell({ title: '.hive', domain: d || '.hive', palette: PALETTES[5], lang: ctx.pt() ? 'pt' : 'en' },
    why === 'down' ? `<h1>${ctx.pt() ? 'Site removido pela moderacao' : 'Site taken down by moderation'}</h1><p>${esc(reason || '')}</p>` : `<h1>${ctx.pt() ? 'Este endereco .hive nao existe' : 'This .hive address does not exist'}</h1><p>${esc(d)}</p>`);

  /** The person opened a page in the browser: history and a visit for the site. */
  function visit({ domain, path: p = '/' }) {
    const s = must(domain);
    W.history.push({ domain: s.domain, path: String(p || '/').slice(0, 120), at: now() });
    if (W.history.length > 100) W.history.splice(0, W.history.length - 100);
    if (s.owner !== ME) s.stats.visits++;
    ctx.save();
    return { domain: s.domain, title: s.title, scam: s.template === 'scam', bookmarked: W.bookmarks.includes(s.domain), down: s.down };
  }
  function bookmark({ domain, on = true }) {
    const d = must(domain).domain;
    W.bookmarks = W.bookmarks.filter((x) => x !== d);
    if (on) W.bookmarks.unshift(d);
    ctx.save();
    return { bookmarks: W.bookmarks };
  }
  function buy({ domain, id }) {
    const s = must(domain);
    if (s.down) throw fail('site_down', 'This site was taken down.');
    const item = s.products.find((x) => x.id === id);
    if (!item) throw fail('not_found', 'No such product.');
    if (s.owner === ME) throw fail('bad_request', 'That is your own store.');
    ctx.pay(ME, s.owner, item.price, 'web_buy', { app: 'web', domain: s.domain, item: item.name });
    s.stats.purchases++; s.stats.revenue = round2(s.stats.revenue + item.price);
    ctx.save();
    return { bought: item, balance: ctx.balance(ME) };
  }
  /** A form was sent. Only field names, types and whether they were filled arrive here, never what was typed. */
  function form({ domain, fields = [] }) {
    const s = must(domain);
    const list = (Array.isArray(fields) ? fields : []).slice(0, 20).map((f) => ({ name: String(f?.name || '').slice(0, 40), type: String(f?.type || '').slice(0, 20), filled: !!f?.filled }));
    if (s.template !== 'scam') return { sent: true, phished: false };
    const gave = list.filter((f) => f.filled).map((f) => (f.type === 'password' || /pass|senha/i.test(f.name) ? 'password' : /card|cartao|cvv/i.test(f.name) ? 'card' : 'data'));
    const loss = gave.includes('card') ? round2(Math.min(ctx.balance(ME), 150 + Math.floor(rnd() * 300))) : 0;
    if (loss > 0) { try { ctx.adjust(ME, -loss, 'web_scam', { app: 'web', domain: s.domain }); } catch { /* fine */ } }
    const signs = ['domain', 'urgency', 'asksPassword', 'asksCard', 'noBrandSite', 'typos'].filter((k) => k !== 'asksCard' || gave.includes('card'));
    W.phished.push({ domain: s.domain, at: now(), gave: [...new Set(gave)], loss });
    ctx.notify('apps.n.phished', { domain: s.domain }, { app: 'web', target: s.domain });
    ctx.save();
    return { sent: true, phished: true, brand: s.brand, domain: s.domain, gave: [...new Set(gave)], loss, signs };
  }
  /** A report: scam pages and flagged pages go down after review. */
  function report({ domain }) {
    const s = must(domain);
    if (s.template === 'scam' || moderate(page(s.domain).html)) { s.down = true; s.reason = ctx.pt() ? 'Pagina falsa que imita outra marca (phishing).' : 'Fake page imitating another brand (phishing).'; }
    ctx.save();
    return summary(s);
  }

  /* ---------- the user's own sites ---------- */
  function buyDomain({ domain }) {
    const d = normDomain(domain);
    if (!DOMAIN_RE.test(d)) throw fail('bad_domain', 'Use letters, numbers and dashes, ending in .hive.');
    if (W.sites[d]) throw fail('taken', 'That domain is taken.');
    if (ctx.balance(ME) < DOMAIN_PRICE) throw fail('no_funds');
    ctx.adjust(ME, -DOMAIN_PRICE, 'web_domain', { app: 'web', domain: d });
    const s = makeSite({ domain: d, owner: ME, template: 'portfolio', title: ctx.chirp.me?.()?.name || d, tagline: '' });
    ctx.save();
    return summary(s);
  }
  function fromTemplate({ domain, template = 'portfolio', title, tagline, about, products }) {
    const s = must(domain);
    if (s.owner !== ME) throw fail('forbidden', 'Not your site.');
    if (!TEMPLATES.includes(template) || template === 'scam') throw fail('bad_request', 'No such template.');
    const fresh = makeSite({ domain: s.domain, owner: ME, template, title: title || s.title, tagline: tagline ?? s.tagline, about: about ?? s.about,
      products: Array.isArray(products) ? products.slice(0, 12).map((x, i) => ({ id: `p${i}`, name: String(x?.name || '').slice(0, 60) || `#${i + 1}`, price: round2(clamp(Number(x?.price) || 10, 1, 99999)) })) : null });
    fresh.stats = s.stats; fresh.createdAt = s.createdAt;
    writeOut(fresh);
    ctx.save();
    return summary(fresh);
  }
  /** Writes the template page to the site folder, so "publish for real" has files to hand over. */
  function writeOut(s) {
    const root = siteDir(s.domain);
    if (!root) return;
    try { fs.mkdirSync(root, { recursive: true }); for (const p of s.pages) fs.writeFileSync(path.join(root, p === '/' ? 'index.html' : `${p.slice(1)}.html`), renderTemplate(s, p).replace(BRIDGE, '')); } catch { /* read only home */ }
  }
  /** Hosts files: [{ name, data (base64) }] from the window, or a folder made in Dev mode. */
  function hostFiles({ domain, files = null, folder = null }) {
    const s = must(domain);
    if (s.owner !== ME) throw fail('forbidden', 'Not your site.');
    const root = siteDir(s.domain);
    if (!root) throw fail('unavailable', 'No place to keep files.');
    const list = [];
    if (folder) {
      const base = path.resolve(String(folder));
      const walk = (d, rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (list.length >= MAX_FILES || e.name.startsWith('.') || e.name === 'node_modules') continue; const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else if (ALLOWED.test(e.name)) list.push({ name: r, read: () => fs.readFileSync(path.join(d, e.name)) }); } };
      try { walk(base); } catch { throw fail('not_found', 'That folder cannot be read.'); }
    } else for (const f of (Array.isArray(files) ? files : []).slice(0, MAX_FILES)) list.push({ name: String(f?.name || ''), read: () => Buffer.from(String(f?.data || ''), 'base64') });
    const ok = list.filter((f) => ALLOWED.test(f.name) && !f.name.split('/').includes('..'));
    if (!ok.some((f) => /(^|\/)index\.html?$/i.test(f.name))) throw fail('no_index', 'The site needs an index.html.');
    fs.rmSync(root, { recursive: true, force: true });
    let total = 0;
    for (const f of ok) {
      const buf = f.read();
      if (buf.length > MAX_FILE) continue;
      total += buf.length;
      if (total > MAX_TOTAL) break;
      const abs = path.join(root, path.normalize(f.name));
      if (!abs.startsWith(root + path.sep)) continue;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
    }
    // an index in a sub folder (a build output) becomes the root
    if (!fs.existsSync(path.join(root, 'index.html'))) {
      const idx = ok.find((f) => /(^|\/)index\.html?$/i.test(f.name));
      if (idx) { const sub = path.join(root, path.dirname(idx.name)); for (const n of fs.readdirSync(sub)) fs.renameSync(path.join(sub, n), path.join(root, n)); }
    }
    s.files = true; s.template = 'files';
    const flag = moderate(page(s.domain).html);
    if (flag) { s.down = true; s.reason = ctx.pt() ? 'Formulario de senha ou cartao imitando uma marca (phishing).' : 'Password or card form imitating a brand (phishing).'; }
    ctx.save();
    return summary(s);
  }
  function appeal({ domain }) {
    const s = must(domain);
    if (s.owner !== ME) throw fail('forbidden', 'Not your site.');
    s.down = false;
    s.down = !!moderate(page(s.domain).html);
    if (!s.down) s.reason = null;
    ctx.save();
    return summary(s);
  }
  /** Posts the link on Chirp and starts a wave of visits sized by followers, reputation and luck. */
  function share({ domain, text = '' }) {
    const s = must(domain);
    if (s.owner !== ME) throw fail('forbidden', 'Not your site.');
    if (s.down) throw fail('site_down', 'This site was taken down.');
    const body = `${String(text || '').trim() || (ctx.pt() ? 'meu site novo no ar:' : 'my new site is live:')} ${s.domain}`;
    const post = ctx.post(ME, body.slice(0, 280), { web: s.domain });
    const followers = ctx.chirp.followers?.(ME)?.length || 3;
    const rep = ctx.chirp.reputation?.(ME) ?? 50;
    const viral = rnd() < 0.12 + rep / 1000;
    s.stats.wave = { start: now(), postId: post?.id || null, size: Math.round((20 + followers * 6 + rep) * (viral ? 6 + rnd() * 10 : 1)), done: 0, viral };
    ctx.save();
    return { post, wave: s.stats.wave };
  }
  function analytics({ domain }) {
    const s = must(domain);
    if (s.owner !== ME) throw fail('forbidden', 'Not your site.');
    const st = s.stats;
    return { ...summary(s), stats: { ...st, avgSecs: st.visits ? Math.round(st.secs / st.visits) : 0, ctr: st.visits ? round2(st.clicks / st.visits * 100) : 0 }, dir: siteDir(s.domain) };
  }

  /* ---------- the world: waves of visits, comments, roasts, purchases ---------- */
  function tick(at) {
    seed();
    for (const s of Object.values(W.sites)) {
      const w = s.stats.wave;
      if (s.template === 'scam' && !s.down && at - s.createdAt > 3 * DAY && rnd() < 0.1) { s.down = true; s.reason = ctx.pt() ? 'Pagina falsa (phishing).' : 'Fake page (phishing).'; }
      if (!w || w.done >= w.size || s.down) continue;
      const age = (at - w.start) / HOUR;
      const share = clamp(Math.exp(-age / (w.viral ? 10 : 4)) * 0.35, 0.02, 0.6);
      const n = Math.min(w.size - w.done, Math.max(1, Math.round(w.size * share)));
      w.done += n;
      s.stats.visits += n;
      s.stats.clicks += Math.round(n * (0.2 + rnd() * 0.4));
      s.stats.secs += Math.round(n * (15 + rnd() * 70));
      s.stats.series.push({ at, visits: n });
      if (s.stats.series.length > 200) s.stats.series.shift();
      if (s.products.length) {
        const buyers = ctx.cast().filter(() => rnd() < Math.min(0.15, n / 400));
        for (const c of buyers.slice(0, 3)) { const item = pick(s.products, rnd); try { ctx.pay(c.id, ME, item.price, 'web_sale', { app: 'web', domain: s.domain, item: item.name }); s.stats.purchases++; s.stats.revenue = round2(s.stats.revenue + item.price); ctx.notify('apps.n.sale', { name: c.name, item: item.name, amount: item.price }, { from: c.id, app: 'web', target: s.domain }); } catch { /* no money */ } }
      }
      const c = pick(ctx.cast(), rnd);
      if (c && rnd() < 0.6) {
        const savage = ctx.chirp.settings?.tone === 'savage' || (ctx.chirp.affection?.get?.(c.id, ME)?.irritation ?? 0) > 50;
        const roast = savage ? rnd() < 0.6 : rnd() < 0.25;
        const text = pick(roast ? L().roast : L().praise, rnd);
        s.stats.comments.push({ from: c.id, name: c.name, text, kind: roast ? 'roast' : 'design', at });
        if (s.stats.comments.length > 60) s.stats.comments.shift();
        if (w.postId) { try { ctx.chirp.post({ authorId: c.id, text, kind: 'text', replyTo: w.postId, tab: 'feed' }); } catch { /* gone */ } }
      }
      if (rnd() < (w.viral ? 0.5 : 0.15)) {
        const sh = pick(ctx.cast(), rnd);
        if (sh) { s.stats.shares++; ctx.post(sh.id, pick(L().share, rnd).replace('{d}', s.domain), { web: s.domain, quoteOf: w.postId }); }
      }
      if (w.viral && w.done >= w.size) ctx.notify('apps.n.viral', { domain: s.domain, visits: s.stats.visits }, { app: 'web', target: s.domain });
    }
    ctx.save();
  }

  return { state, page, visit, bookmark, buy, form, report, buyDomain, fromTemplate, hostFiles, appeal, share, analytics, tick, seed, W, siteDir };
}
