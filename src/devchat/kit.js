// Idea to a whole business from one prompt: on top of the site the crew builds, the kit adds a logo (drawn from
// the name and the brand color), SEO tags and structured data, a sitemap and robots file, a WhatsApp button, a
// contact form, and a checkout in TEST mode (a Pix QR code with a test key, and a Stripe test payment link slot)
// that the person switches to live later in hivedesk-shop.json. No account, no key: test mode never charges.
import fs from 'node:fs';
import path from 'node:path';
import { encodeQR, qrSvg } from '../../ui/lend/core/qr.js';
import { previewRoot } from '../tools/preview.js';
import { sitemap } from './publish.js';
import { escapeText } from './html.js';

const esc = (s) => escapeText(String(s ?? '')).replace(/"/g, '&quot;');

/** CRC16/CCITT-FALSE, the checksum of a Pix code. */
export function crc16(text) {
  let crc = 0xffff;
  for (const b of Buffer.from(text, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const tlv = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
const ascii = (s, n) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').slice(0, n);

/** A static Pix "copia e cola" code (BR Code, EMV) for a key, a name, a city and an amount. */
export function pixPayload({ key, name, city, amount, txid = 'HIVEDESKTEST' }) {
  const account = tlv('00', 'br.gov.bcb.pix') + tlv('01', String(key));
  const body = tlv('00', '01') + tlv('26', account) + tlv('52', '0000') + tlv('53', '986')
    + (amount ? tlv('54', Number(amount).toFixed(2)) : '') + tlv('58', 'BR') + tlv('59', ascii(name, 25) || 'LOJA') + tlv('60', ascii(city, 15) || 'SAO PAULO')
    + tlv('62', tlv('05', ascii(txid, 25).replace(/[^\w]/g, '') || '***')) + '6304';
  return body + crc16(body);
}

/** A monogram logo: the initials on a rounded square in the brand color. */
export function logoSvg(name, color = '#2563EB') {
  const words = String(name || 'Brand').trim().split(/\s+/).filter(Boolean);
  const ini = (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  const c = /^#[0-9a-f]{6}$/i.test(color) ? color : '#2563EB';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" role="img" aria-label="${esc(name)}"><rect width="96" height="96" rx="20" fill="${c}"/><text x="48" y="60" font-family="system-ui,Segoe UI,Arial,sans-serif" font-size="38" font-weight="700" text-anchor="middle" fill="#fff">${esc(ini)}</text></svg>\n`;
}

/** SEO tags and LocalBusiness data for <head>. */
export function headTags(b) {
  const ld = { '@context': 'https://schema.org', '@type': 'LocalBusiness', name: b.name, description: b.description || undefined, telephone: b.phone || undefined, address: b.city ? { '@type': 'PostalAddress', addressLocality: b.city } : undefined, url: b.baseUrl || undefined, logo: 'logo.svg' };
  return [
    '<!-- hivedesk-kit:head -->',
    `<meta name="description" content="${esc(b.description || b.name)}">`,
    `<meta property="og:title" content="${esc(b.name)}">`,
    `<meta property="og:description" content="${esc(b.description || b.name)}">`,
    '<meta property="og:image" content="logo.svg">',
    b.baseUrl ? `<link rel="canonical" href="${esc(b.baseUrl)}">` : '',
    '<link rel="icon" href="logo.svg" type="image/svg+xml">',
    `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`
  ].filter(Boolean).join('\n');
}

/** The sections the kit adds before </body>: contact form, test checkout, WhatsApp button. */
export function bodyParts(b, words) {
  const digits = String(b.whatsapp || b.phone || '').replace(/\D+/g, '');
  const pix = pixPayload({ key: b.pixKey || 'teste@hivedesk.local', name: b.name, city: b.city, amount: b.price || 0 });
  const qr = qrSvg(encodeQR(pix, { ecl: 'M' }), { margin: 2, dark: '#111827', light: '#ffffff', title: 'Pix' });
  const accent = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#2563EB';
  return [
    '<!-- hivedesk-kit:body -->',
    `<section id="contato" class="hd-kit" style="max-width:720px;margin:48px auto;padding:0 16px;font-family:system-ui,sans-serif">`,
    `  <h2>${esc(words.contact)}</h2>`,
    `  <form action="mailto:${esc(b.email || '')}" method="post" enctype="text/plain" style="display:grid;gap:10px">`,
    `    <label>${esc(words.name)} <input name="name" required style="width:100%;padding:8px"></label>`,
    `    <label>${esc(words.email)} <input name="email" type="email" required style="width:100%;padding:8px"></label>`,
    `    <label>${esc(words.message)} <textarea name="message" rows="4" style="width:100%;padding:8px"></textarea></label>`,
    `    <button type="submit" style="padding:10px 16px;border:0;border-radius:6px;background:${accent};color:#fff;font-weight:600">${esc(words.send)}</button>`,
    '  </form>',
    '</section>',
    `<section id="comprar" class="hd-kit" data-mode="test" style="max-width:720px;margin:48px auto;padding:16px;border:1px dashed #9CA3AF;border-radius:8px;font-family:system-ui,sans-serif">`,
    `  <h2>${esc(words.checkout)} <small style="font-size:12px;padding:2px 6px;border-radius:4px;background:#FEF3C7;color:#92400E">${esc(words.testMode)}</small></h2>`,
    `  <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:center"><div style="width:160px">${qr}</div>`,
    `  <div><p>${esc(words.pixHint)}</p><code style="display:block;max-width:420px;overflow-wrap:anywhere;font-size:11px">${esc(pix)}</code>`,
    `  <p><a class="hd-stripe" href="${esc(b.stripeLink || '#comprar')}" style="display:inline-block;margin-top:8px;padding:10px 16px;border-radius:6px;background:#111827;color:#fff;text-decoration:none">${esc(words.card)}</a></p></div></div>`,
    '</section>',
    digits ? `<a class="hd-whatsapp" href="https://wa.me/${digits}?text=${encodeURIComponent(words.hello)}" target="_blank" rel="noopener" aria-label="WhatsApp" style="position:fixed;right:18px;bottom:18px;width:56px;height:56px;border-radius:50%;background:#25D366;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,.25);z-index:50"><svg viewBox="0 0 24 24" width="30" height="30" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.8 0-1.3.7-2 1-2.3.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.3 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1.1c.2-.3.4-.2.7-.1l1.9.9c.3.1.5.2.5.3.1.1.1.7-.1 1.4z"/></svg></a>` : '',
    '<!-- /hivedesk-kit:body -->'
  ].filter(Boolean).join('\n');
}

/** A one page site for a business when the project has no page yet. */
export function starterPage(b, words) {
  const accent = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#2563EB';
  return `<!doctype html>
<html lang="${esc(b.lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(b.name)}</title>
<style>
  :root { --brand: ${accent}; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #111827; background: #fff; }
  header { display: flex; align-items: center; gap: 12px; padding: 16px 24px; border-bottom: 1px solid #E5E7EB; }
  header img { width: 40px; height: 40px; }
  .hero { padding: 72px 24px; text-align: center; background: var(--brand); color: #fff; }
  .hero h1 { font-size: 40px; margin: 0 0 12px; }
  .hero p { font-size: 18px; margin: 0 auto; max-width: 640px; }
  footer { padding: 24px; text-align: center; color: #4B5563; border-top: 1px solid #E5E7EB; }
</style>
</head>
<body>
<header><img src="logo.svg" alt="${esc(b.name)}"><strong>${esc(b.name)}</strong></header>
<section class="hero"><h1>${esc(b.name)}</h1><p>${esc(b.description || '')}</p></section>
<footer>${esc(b.name)}${b.city ? ` \u00b7 ${esc(b.city)}` : ''}</footer>
</body>
</html>
`;
}

/**
 * Adds the kit to a project.
 * @param {string} root the project folder
 * @param {{ name: string, description?: string, phone?: string, whatsapp?: string, email?: string, city?: string, color?: string, price?: number, pixKey?: string, stripeLink?: string, baseUrl?: string, lang?: string }} b
 * @param {Record<string, string>} words the visible words, in the person's language
 * @returns {{ written: string[], page: string, pix: string }}
 */
export function applyKit(root, b, words) {
  if (!String(b?.name || '').trim()) throw Object.assign(new Error('the business needs a name'), { code: 'bad_request' });
  const pr = previewRoot(root);
  const dir = pr.dir;
  fs.mkdirSync(dir, { recursive: true });
  const rel = (f) => path.relative(root, path.join(dir, f)).split(path.sep).join('/');
  const written = [];
  const write = (f, text) => { fs.writeFileSync(path.join(dir, f), text); written.push(rel(f)); };
  const indexFile = path.join(dir, 'index.html');
  let html = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : starterPage(b, words);
  // again: the kit's own parts are replaced, never doubled
  html = html.replace(/<!-- hivedesk-kit:head -->[\s\S]*?<\/script>\n?/, '').replace(/<!-- hivedesk-kit:body -->[\s\S]*?<!-- \/hivedesk-kit:body -->\n?/, '');
  if (!/<meta[^>]+name=["']viewport/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => `${m}\n<meta name="viewport" content="width=device-width, initial-scale=1">`);
  html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${headTags(b)}\n</head>`) : `${headTags(b)}\n${html}`;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${bodyParts(b, words)}\n</body>`) : `${html}\n${bodyParts(b, words)}`;
  write('index.html', html);
  write('logo.svg', logoSvg(b.name, b.color));
  const pages = fs.readdirSync(dir).filter((f) => /\.html?$/i.test(f) && f !== '404.html');
  write('sitemap.xml', sitemap(pages, b.baseUrl || 'https://example.com/'));
  write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${String(b.baseUrl || 'https://example.com/').replace(/\/?$/, '/')}sitemap.xml\n`);
  const pix = pixPayload({ key: b.pixKey || 'teste@hivedesk.local', name: b.name, city: b.city, amount: b.price || 0 });
  write('hivedesk-shop.json', `${JSON.stringify({ mode: 'test', note: 'Test mode: nothing is charged. Put your real Pix key or Stripe payment link here and set mode to live.', pix: { key: b.pixKey || 'teste@hivedesk.local', city: b.city || '' }, stripeLink: b.stripeLink || '', whatsapp: String(b.whatsapp || b.phone || '') }, null, 2)}\n`);
  return { written, page: rel('index.html'), pix };
}
