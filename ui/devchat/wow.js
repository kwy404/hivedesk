// The Dev tools over the preview, in one panel with a tab each: open it on the phone (a QR code of the preview on
// the local network, it reloads while the agents work), invite a friend to the live page (named cursors), publish
// (a ready folder, GitHub Pages with the person's own login, Netlify or Cloudflare Pages), the business kit (logo,
// SEO, WhatsApp, contact form, a test mode checkout), test users (personas who visit every page and fix what is
// safe) and a layout from a picture of a page the person likes. Engine side: src/devchat (wow.* commands).
import { h, icon, clear, copyText } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call, ensureCss } from '../js/panel.js';
import { openSheet } from '../matrix/sheet.js';

const TABS = ['phone', 'invite', 'publish', 'kit', 'testers', 'sketch'];
const FINDINGS = ['no_viewport', 'heavy_page', 'missing_file', 'link_no_words', 'broken_link', 'not_keyboard', 'button_no_words', 'field_no_label', 'no_language', 'image_no_alt', 'small_text', 'low_contrast', 'too_wide'];

/** The QR code the engine drew (its own SVG, from ui/lend/core/qr.js). */
function qrBox(svg, label) {
  const box = h('div', { class: 'dc-qr', role: 'img', 'aria-label': label });
  box.innerHTML = String(svg || '').replace(/<script[\s\S]*?<\/script>/gi, '');
  return box;
}

const linkRow = (url) => h('div', { class: 'wp-row dc-link' }, h('code', { class: 'wp-grow', text: url }),
  h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => copyText(url) } }, icon('copy'), h('span', { tx: 'devchat.copy' })));

function build(host, ctx, opts = {}) {
  host.classList.add('wp', 'dcw');
  const S = { tab: TABS.includes(opts.tab) ? opts.tab : 'phone', root: opts.root || null, cursors: new Map() };
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const pane = h('div', { class: 'dcw-pane' });
  host.append(tabs, pane);
  const scope = () => (S.root ? { root: S.root } : {});

  function paintTabs() {
    clear(tabs);
    for (const id of TABS) tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.tab === id), on: { click: () => { S.tab = id; paintTabs(); paint(); } } }, h('span', { tx: `devchat.wow.${id === 'phone' ? 'phone' : id}` })));
  }

  async function phone(invite) {
    pane.append(h('p', { class: 'wp-muted', tx: invite ? 'devchat.wow.inviteHint' : 'devchat.wow.phoneHint' }));
    const labels = Object.fromEntries(['opening', 'noKey', 'badKey', 'e2e', 'name'].map((k) => [k, t(`gaps2.e2e.${k}`)]));
    const r = await call('wow.share', { ...scope(), labels });
    if (!r) return;
    pane.append(h('div', { class: 'dcw-share' }, qrBox(r.qr?.svg, t('devchat.wow.qrLabel')), h('div', { class: 'dcw-share-t' },
      linkRow(r.qr?.text || r.urls?.local || ''),
      r.sealed && r.lan?.length ? h('p', { class: 'dcw-e2e' }, icon('lock'), h('span', { tx: 'gaps2.e2e.badge' })) : null,
      r.lan?.length ? null : h('p', { class: 'wp-muted', tx: 'devchat.wow.noLan' }),
      h('p', { class: 'wp-muted', text: t('devchat.wow.viewers', { n: r.stats?.viewers || 0 }) }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: async () => { await call('wow.share.stop'); paint(); } } }, icon('stop'), h('span', { tx: 'devchat.wow.stop' })))));
    if (invite) {
      const list = h('ul', { class: 'dcw-people', 'aria-live': 'polite' });
      const draw = () => { clear(list); for (const c of S.cursors.values()) list.append(h('li', {}, h('span', { class: 'dcw-dot', style: `background:${c.color}` }), h('span', { text: c.name }))); if (!S.cursors.size) list.append(h('li', { class: 'wp-muted', tx: 'devchat.wow.nobody' })); };
      S.drawPeople = draw;
      draw();
      pane.append(h('h4', { tx: 'devchat.wow.onPage' }), list, h('p', { class: 'wp-muted', tx: 'gaps2.e2e.note' }));
    }
  }

  async function publish() {
    let target = 'folder';
    const opts = h('div', { class: 'dcw-opts', role: 'radiogroup', 'aria-label': t('devchat.wow.publish') });
    for (const id of ['folder', 'github', 'netlify', 'cloudflare']) {
      const r = h('input', { type: 'radio', name: 'dcw-target', value: id, checked: id === target, on: { change: () => { target = id; } } });
      opts.append(h('label', { class: 'dcw-opt' }, r, h('span', { tx: `devchat.pub.${id}` })));
    }
    const out = h('div', { class: 'dcw-out', 'aria-live': 'polite' });
    pane.append(h('p', { class: 'wp-muted', tx: 'devchat.pub.hint' }), opts,
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        clear(out).append(h('p', { class: 'wp-muted', tx: 'devchat.pub.working' }));
        const r = await call('wow.publish', { ...scope(), target }, { timeout: 5 * 60000 });
        btn.disabled = false;
        clear(out);
        if (!r) return;
        out.append(h('p', { text: t('devchat.pub.done', { n: r.files.length }) }), linkRow(r.dir),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => call('folder.fs', { root: r.dir, op: 'reveal', path: '' }) } }, icon('folder'), h('span', { tx: 'devchat.tree.reveal' })));
        if (r.url) out.append(h('p', { tx: 'devchat.pub.live' }), linkRow(r.url), qrBox(r.qr?.svg, t('devchat.wow.qrLabel')));
        if (r.command) out.append(h('p', { tx: 'devchat.pub.command' }), ...[linkRow(r.command.command), r.command.drop && linkRow(r.command.drop)].filter(Boolean));
        if (r.needsToken) out.append(hostToken(target, r.tokenPage, () => btn.click()));
      } } }, icon('upload'), h('span', { tx: 'devchat.wow.publish' }))), out, h('p', { class: 'wp-muted', tx: 'devchat.pub.tokens' }));
  }

  /** Netlify or Cloudflare sign in: a token pasted once, kept by the system keychain; then publish again. */
  function hostToken(target, page, again) {
    const cf = target === 'cloudflare';
    const input = h('input', { type: 'password', class: 'wp-in dcw-token-in', autocomplete: 'off', spellcheck: false, ta: 'devchat.pub.tokenLabel', placeholder: t('devchat.pub.tokenLabel') });
    const save = h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async () => {
      save.disabled = true;
      const r = await call(cf ? 'wow.cloudflare.token' : 'wow.netlify.token', { token: input.value });
      save.disabled = false;
      input.value = '';
      if (r?.saved) again();
    } } }, h('span', { tx: 'devchat.pub.tokenSave' }));
    return h('div', { class: 'dcw-token' }, h('p', { class: 'wp-muted', tx: cf ? 'gaps2.cf.tokenHelp' : 'devchat.pub.tokenHelp' }), linkRow(page), h('div', { class: 'wp-row' }, input, save));
  }

  function kit() {
    const field = (key, type = 'text', value = '') => { const i = h('input', { class: 'wp-in', type, value, 'aria-label': t(`devchat.kit.${key}`), name: key }); return [h('label', { class: 'dcw-field' }, h('span', { tx: `devchat.kit.${key}` }), i), i]; };
    const f = {};
    const form = h('div', { class: 'dcw-form' });
    for (const [k, type, v] of [['name'], ['description'], ['whatsapp', 'tel'], ['email', 'email'], ['city'], ['color', 'color', '#2563eb'], ['price', 'number'], ['pixKey']]) { const [l, i] = field(k, type, v); f[k] = i; form.append(l); }
    const out = h('div', { class: 'dcw-out', 'aria-live': 'polite' });
    pane.append(h('p', { class: 'wp-muted', tx: 'devchat.kit.hint' }), form, h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async () => {
      const business = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, k === 'price' ? Number(i.value) || 0 : i.value.trim()]));
      if (!business.name) { f.name.focus(); return; }
      const words = Object.fromEntries(['contact', 'name', 'email', 'message', 'send', 'checkout', 'testMode', 'pixHint', 'card', 'hello'].map((k) => [k, t(`devchat.kitw.${k}`)]));
      const r = await call('wow.kit', { ...scope(), business: { ...business, lang: document.documentElement.lang || 'en' }, words });
      clear(out);
      if (r) out.append(h('p', { text: t('devchat.kit.done', { n: r.written.length }) }), h('ul', {}, ...r.written.map((w) => h('li', {}, h('code', { text: w })))));
    } } }, icon('sparkle'), h('span', { tx: 'devchat.kit.make' }))), out);
  }

  function testers() {
    const fix = h('input', { type: 'checkbox', checked: true });
    const out = h('div', { class: 'dcw-out', 'aria-live': 'polite' });
    pane.append(h('p', { class: 'wp-muted', tx: 'devchat.test.hint' }), h('label', { class: 'dcw-opt' }, fix, h('span', { tx: 'devchat.test.fix' })),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async () => {
        clear(out).append(h('p', { class: 'wp-muted', tx: 'devchat.test.working' }));
        const r = await call('wow.personas', { ...scope(), fix: fix.checked }, { timeout: 120000 });
        clear(out);
        if (!r) return;
        out.append(h('p', { text: t('devchat.test.summary', { pages: r.pages.length, n: r.total, fixed: r.fixed.length }) }));
        for (const p of r.personas) {
          out.append(h('div', { class: 'dcw-persona' }, h('b', { text: `${p.name} · ${t(`devchat.test.${p.device}`)} ${p.width}px` }),
            h('span', { class: 'wp-muted', text: t('devchat.test.steps', { n: p.steps.length }) }),
            p.findings.length ? h('ul', {}, ...p.findings.slice(0, 30).map((f) => h('li', {}, h('span', { text: FINDINGS.includes(f.kind) ? t(`devchat.find.${f.kind}`) : f.kind }), ' ', h('code', { text: [f.page, f.where, f.value].filter(Boolean).join(' ') })))) : h('p', { tx: 'devchat.test.clean' })));
        }
        out.append(h('p', { class: 'wp-muted', text: t('devchat.test.replay', { file: r.replay }) }));
      } } }, icon('people'), h('span', { tx: 'devchat.test.run' }))), out);
  }

  function sketch() {
    const file = h('input', { type: 'file', accept: 'image/*', 'aria-label': t('devchat.sk.pick') });
    const name = h('input', { class: 'wp-in', 'aria-label': t('devchat.sk.name'), tp: 'devchat.sk.name' });
    const tagline = h('input', { class: 'wp-in', 'aria-label': t('devchat.sk.tagline'), tp: 'devchat.sk.tagline' });
    const color = h('input', { type: 'color', value: '#2563eb', 'aria-label': t('devchat.kit.color') });
    const out = h('div', { class: 'dcw-out', 'aria-live': 'polite' });
    pane.append(h('p', { class: 'wp-muted', tx: 'devchat.sk.hint' }), h('div', { class: 'dcw-form' }, file, name, tagline, h('label', { class: 'dcw-field' }, h('span', { tx: 'devchat.kit.color' }), color)),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async () => {
        const f = file.files?.[0];
        if (!f || !name.value.trim()) { (f ? name : file).focus(); return; }
        const png = await toPng(f);
        const words = Object.fromEntries(['nav', 'hero', 'cards', 'text', 'footer', 'cta', 'card', 'cardText', 'link', 'tagline', 'textBody'].map((k) => [k, t(`devchat.skw.${k}`)]));
        const r = await call('wow.sketch', { ...scope(), image: png, brand: { name: name.value.trim(), tagline: tagline.value.trim(), color: color.value, lang: document.documentElement.lang || 'en' }, words }, { timeout: 60000 });
        clear(out);
        if (r) out.append(h('p', { text: t('devchat.sk.done', { n: r.bands.length }) }), h('ol', {}, ...r.bands.map((b) => h('li', { text: `${t(`devchat.skw.${b.role}`)} · ${Math.round(b.height * 100)}%${b.columns > 1 ? ` · ${b.columns}` : ''}` }))), ...(r.file ? [h('p', {}, h('code', { text: r.file }))] : []));
      } } }, icon('image'), h('span', { tx: 'devchat.sk.make' }))), out, h('p', { class: 'wp-muted', tx: 'devchat.sk.note' }));
  }

  function paint() {
    clear(pane);
    S.drawPeople = null;
    if (S.tab === 'phone') phone(false);
    else if (S.tab === 'invite') phone(true);
    else if (S.tab === 'publish') publish();
    else if (S.tab === 'kit') kit();
    else if (S.tab === 'testers') testers();
    else sketch();
  }
  const off = net.on('live', (f) => {
    if (f?.type === 'wow.cursor' && f.data?.from !== 'host') { S.cursors.set(f.data.id, f.data); S.drawPeople?.(); }
    if (f?.type === 'wow.left') { S.cursors.delete(f.data?.id); S.drawPeople?.(); }
  });
  ctx.onDispose?.(off);
  paintTabs();
  paint();
}

/** Any picture as a PNG data URL (the engine reads PNG only). */
function toPng(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not a picture')); };
    img.src = url;
  });
}

definePanel({ id: 'dev-wow', titleKey: 'devchat.wow.title', icon: 'sparkle', size: [720, 620], min: [320, 380], css: '/devchat/devchat.css', build });

/**
 * Opens the Dev tools on a tab (phone, invite, publish, kit, testers, sketch): a window on the desk, a panel
 * over the chat first Dev mode (its windows are behind it).
 */
export function open(o = {}) {
  if (!document.querySelector('.app[data-mode=dev]:not([data-dev-desk]) .dc-layer')) return openPanel('dev-wow', o);
  ensureCss('/devchat/devchat.css');
  ensureCss('/css/panels.css');
  return openSheet({ id: 'dev-wow', titleKey: 'devchat.wow.title', build: (host, ctx) => build(host, ctx, o) });
}
