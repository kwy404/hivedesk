// Virtual test users in a real browser: the same three people as personas.js (Ana on a phone, Carlos on a
// computer with the keyboard, Lucia on a small phone with a slow connection and weak eyesight) open every page of
// the site in a headless Chrome, Edge, Brave or Chromium (the agent browser's, src/browser), at their screen size
// and connection speed. Each visit measures speed (load time, bytes, requests) and runs an accessibility pass on
// the real rendered page (computed styles, not the source): pictures without a description, fields without a
// label, buttons and links without words, missing page language, text too small, text too faint on its real
// background, a page wider than the phone, tap targets too small. Every internal link is followed and every form
// is filled and checked. Each visit is kept as a replay (steps and a picture of the screen) in
// .hivedesk/personas/. With fix, the safe fixes of personas.js run first and the visit is repeated, so the report
// shows before and after.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { findBrowser, launchBrowser } from '../browser/launch.js';
import { connectCdp } from '../browser/cdp.js';
import { previewRoot, previewType } from '../tools/preview.js';
import { PERSONAS, runPersonas } from './personas.js';

const MAX_PAGES = 12;
const SLOW = { offline: false, latency: 300, downloadThroughput: 750 * 1024 / 8, uploadThroughput: 250 * 1024 / 8 };
const fail = (code, message) => Object.assign(new Error(message), { code });

/** The HTML pages of the folder the preview serves (relative, '/' separated), index first. */
export function sitePages(dir, limit = MAX_PAGES) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 3 || out.length >= limit) return;
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs, depth + 1);
      else if (/\.html?$/i.test(e.name) && out.length < limit) out.push(path.relative(dir, abs).split(path.sep).join('/'));
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => (/(^|\/)index\.html?$/i.test(b) ? 1 : 0) - (/(^|\/)index\.html?$/i.test(a) ? 1 : 0) || a.localeCompare(b));
}

/** A small static server for the folder on 127.0.0.1 (the personas' "web"). */
function serve(dir) {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, ''); } catch { rel = ''; }
    let abs = path.resolve(dir, rel || 'index.html');
    if (!abs.startsWith(path.resolve(dir))) { res.writeHead(403); return res.end(); }
    try { if (fs.statSync(abs).isDirectory()) abs = path.join(abs, 'index.html'); } catch { /* 404 below */ }
    fs.readFile(abs, (err, buf) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
      res.writeHead(200, { 'content-type': previewType(abs), 'cache-control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) }));
  });
}

function status(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.setTimeout(10000, () => { req.destroy(); resolve(0); });
  });
}

// Runs in the page: the accessibility pass on the rendered page, the links and the forms.
const AUDIT = `(() => {
  const out = [];
  const add = (kind, el, value) => out.push({ kind, where: (el && (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/)[0] : ''))) || 'page', value: value == null ? undefined : String(value).slice(0, 80) });
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const nameOf = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim() || (el.querySelector('img[alt]') ? el.querySelector('img[alt]').alt.trim() : '');
  if (!document.documentElement.lang) add('no_language', null);
  if (!document.querySelector('meta[name=viewport]')) add('no_viewport', null);
  for (const img of document.querySelectorAll('img')) if (!img.hasAttribute('alt')) add('image_without_alt', img, img.getAttribute('src'));
  for (const f of document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea')) {
    const labelled = f.getAttribute('aria-label') || f.getAttribute('aria-labelledby') || f.closest('label') || (f.id && document.querySelector('label[for="' + CSS.escape(f.id) + '"]'));
    if (!labelled) add('field_without_label', f, f.name);
  }
  for (const b of document.querySelectorAll('button, a[href], [role=button]')) if (visible(b) && !nameOf(b)) add('control_without_words', b);
  const rgb = (c) => { const m = /rgba?\\(([^)]+)\\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = (c) => [c.r, c.g, c.b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  let small = 0; let faint = 0;
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (!el || seen.has(el) || !walker.currentNode.textContent.trim() || !visible(el)) continue;
    seen.add(el);
    const s = getComputedStyle(el);
    const size = parseFloat(s.fontSize);
    if (size < 12 && small++ < 5) add('small_text', el, s.fontSize);
    const fg = rgb(s.color); const bg = bgOf(el);
    if (fg) { const a = lum(fg); const b = lum(bg); const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5; if (ratio < need && faint++ < 5) add('low_contrast', el, ratio.toFixed(1) + ':1'); }
  }
  const wide = document.documentElement.scrollWidth > window.innerWidth + 1;
  if (wide) add('wider_than_screen', null, document.documentElement.scrollWidth + 'px');
  if (window.innerWidth < 500) for (const b of document.querySelectorAll('button, a[href], input, select, textarea')) { if (!visible(b)) continue; const r = b.getBoundingClientRect(); if ((r.width < 24 || r.height < 24) && out.filter((x) => x.kind === 'small_tap_target').length < 5) add('small_tap_target', b, Math.round(r.width) + 'x' + Math.round(r.height)); }
  const links = [...document.querySelectorAll('a[href]')].map((a) => a.href).filter((h) => h.startsWith(location.origin)).map((h) => h.split('#')[0]);
  const forms = [...document.forms].map((f, i) => {
    for (const el of f.elements) {
      if (!el.name && !el.id) continue;
      const t = (el.type || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'checkbox', 'radio', 'file'].includes(t) || el.tagName === 'SELECT') continue;
      el.value = t === 'email' ? 'teste@exemplo.com' : t === 'tel' ? '+55 11 99999-0000' : t === 'number' ? '3' : t === 'url' ? 'https://exemplo.com' : t === 'date' ? '2026-12-12' : 'Teste';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const ok = f.checkValidity();
    if (!ok) add('form_rejects_filled_fields', f, [...f.elements].filter((e) => e.validity && !e.validity.valid).map((e) => e.name || e.id).join(', '));
    return { n: i, fields: f.elements.length, valid: ok };
  });
  const nav = performance.getEntriesByType('navigation')[0];
  const res = performance.getEntriesByType('resource');
  const bytes = (nav ? nav.transferSize || nav.encodedBodySize || 0 : 0) + res.reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0);
  return JSON.stringify({ title: document.title, findings: out, links: [...new Set(links)], forms, wide, speed: { domMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null, loadMs: nav ? Math.round(nav.loadEventEnd) : null, requests: res.length + 1, bytes } });
})()`;

async function visitAll(cdp, origin, pages, dir) {
  const personas = [];
  const replay = [];
  for (const p of PERSONAS) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const sid = sessionId;
    await cdp.send('Page.enable', {}, sid).catch(() => {});
    await cdp.send('Network.enable', {}, sid).catch(() => {});
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }, sid).catch(() => {});
    const phone = p.device === 'phone';
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: p.width, height: phone ? 780 : 800, deviceScaleFactor: 1, mobile: phone }, sid);
    if (phone) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sid).catch(() => {});
    if (p.speed === 'slow') await cdp.send('Network.emulateNetworkConditions', SLOW, sid).catch(() => {});
    const visits = [];
    const steps = [];
    for (const page of pages) {
      const url = `${origin}/${page.split('/').map(encodeURIComponent).join('/')}`;
      const t0 = Date.now();
      steps.push({ at: 0, action: 'open', page });
      await cdp.send('Page.navigate', { url }, sid);
      let ready = false;
      for (let i = 0; i < 100 && !ready; i++) {
        const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sid).catch(() => null);
        ready = r?.result?.value === 'complete';
        if (!ready) await new Promise((res) => setTimeout(res, 150));
      }
      const wallMs = Date.now() - t0;
      const r = await cdp.send('Runtime.evaluate', { expression: AUDIT, returnByValue: true }, sid);
      let a;
      try { a = JSON.parse(r?.result?.value || '{}'); } catch { a = { findings: [], links: [], forms: [] }; }
      const broken = [];
      for (const link of (a.links || []).slice(0, 30)) {
        const code = await status(link);
        steps.push({ action: 'follow', link: link.slice(origin.length), status: code });
        if (code !== 200) broken.push({ kind: 'broken_link', where: page, value: `${link.slice(origin.length)} (${code || 'no answer'})` });
      }
      for (const f of a.forms || []) steps.push({ action: 'fill_form', form: f.n, fields: f.fields, valid: f.valid });
      let shot = null;
      if (page === pages[0]) {
        const s = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 50 }, sid).catch(() => null);
        if (s?.data) {
          shot = `${p.id}-${page.replace(/[^\w.-]+/g, '_')}.jpg`;
          fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
          fs.writeFileSync(path.join(dir, 'shots', shot), Buffer.from(s.data, 'base64'));
        }
      }
      const findings = [...(a.findings || []), ...broken];
      steps.push({ action: 'checked', page, findings: findings.length });
      visits.push({ page, title: a.title || '', wallMs, speed: a.speed || null, findings, forms: a.forms || [], shot });
    }
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    personas.push({ id: p.id, name: p.name, device: p.device, width: p.width, speed: p.speed, visits, findings: visits.flatMap((v) => v.findings.map((f) => ({ ...f, page: v.page }))) });
    replay.push({ persona: p.id, steps });
  }
  return { personas, replay };
}

/**
 * Runs the virtual test users in a real headless browser.
 * @param {string} root the project folder
 * @param {{ home: string, fix?: boolean, exe?: string, now?: () => number }} o
 */
export async function runPersonasLive(root, o) {
  const pr = previewRoot(root);
  const pages = sitePages(pr.dir);
  if (!pages.length) throw fail('not_found', 'this project has no page to visit yet');
  const found = o.exe ? { exe: o.exe, source: 'setting' } : findBrowser({ home: o.home });
  if (!found) throw fail('no_browser', 'the test users need Chrome, Edge, Brave or the Chromium the agent browser can download (Settings)');
  const out = path.join(root, '.hivedesk', 'personas');
  fs.mkdirSync(out, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-personas-'));
  const site = await serve(pr.dir);
  let browser = null;
  let cdp = null;
  try {
    browser = await launchBrowser({ exe: found.exe, profileDir, headless: true, width: 1280, height: 800 });
    cdp = await connectCdp(browser.wsUrl, { timeoutMs: 60000 });
    const t0 = Date.now();
    const before = await visitAll(cdp, site.origin, pages, out);
    let fixed = [];
    let after = null;
    if (o.fix) {
      fixed = runPersonas(root, { fix: true }).fixed || [];
      if (fixed.length) after = await visitAll(cdp, site.origin, pages, out);
    }
    const count = (r) => r.personas.reduce((s, p) => s + p.findings.length, 0);
    const result = {
      browser: { source: found.source, name: path.basename(found.exe) }, pages, personas: (after || before).personas,
      before: { total: count(before) }, after: after ? { total: count(after) } : null, fixed,
      total: count(after || before), ms: Date.now() - t0, replay: '.hivedesk/personas/replay-live.json'
    };
    fs.writeFileSync(path.join(out, 'replay-live.json'), JSON.stringify({ at: new Date((o.now || Date.now)()).toISOString(), pages, before: before.replay, after: after?.replay || null, personas: result.personas }, null, 2));
    return result;
  } finally {
    try { cdp?.close(); } catch { /* closing */ }
    try { browser?.close(); } catch { /* closing */ }
    await site.close();
    setTimeout(() => { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* the browser still holds it */ } }, 1500).unref?.();
  }
}

