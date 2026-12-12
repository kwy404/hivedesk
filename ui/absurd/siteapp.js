// Site to app (Dev mode): one click turns a Dev mode project (a folder with index.html) into a desktop app for
// Windows, macOS and Linux and an Android project. The APK is built on GitHub (Actions) when this computer has no
// Android tools, or here when it has them. src/absurd/siteapp.js
import { h, icon, clear, append } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { tryCall, honest, onLive, back, when, fileUrl } from './common.js';

const ID = 'ab-siteapp';
const TARGETS = ['here', 'windows', 'macos', 'linux', 'android'];
const osOf = (d) => d.os || (String(d.key).startsWith('win') ? 'windows' : String(d.key).startsWith('mac') ? 'macos' : 'linux');

function build(host, ctx) {
  const S = { view: null, targets: new Set(['here', 'android']), log: '' };
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  const paint = () => (S.view ? app(S.view) : home());
  const status = h('p', { class: 'wp-muted', role: 'status' });
  onLive(ctx, ['wrap.'], (type, d) => {
    if (type === 'wrap.progress') status.textContent = t(`ab.sa.phase.${d.phase}`) + (d.key ? ` (${d.key})` : '');
    if (type === 'wrap.log') { S.log = `${S.log}\n${d.text}`.slice(-4000); const pre = root.querySelector('.ab-log'); if (pre) pre.textContent = S.log; }
  });
  const fail = (err) => h('p', { class: 'wp-err', role: 'alert', text: String(err?.message || err) });

  async function home() {
    const [ws, list] = await Promise.all([call('wrap.workspace', {}, { quiet: true }), call('wrap.list', {}, { quiet: true })]);
    clear(root);
    const err = h('div');
    const folders = ws?.folders || [];
    const pick = h('select', { class: 'wp-sel', ta: 'ab.sa.project' }, folders.map((f) => h('option', { value: f.folder, text: f.name })));
    const name = h('input', { class: 'wp-in', tp: 'ab.sa.name' });
    const boxes = TARGETS.map((k) => h('label', { class: 'ab-check' }, h('input', { type: 'checkbox', checked: S.targets.has(k), on: { change: (e) => { if (e.target.checked) S.targets.add(k); else S.targets.delete(k); } } }), h('span', { tx: `ab.sa.target.${k}` })));
    const make = h('button', { type: 'button', class: 'btn btn-primary', disabled: !folders.length, on: { click: async () => {
      make.disabled = true;
      err.replaceChildren(status);
      status.textContent = t('ab.sa.phase.copy');
      const r = await tryCall('wrap.make', { folder: pick.value, name: name.value, targets: [...S.targets] }, 900000);
      make.disabled = false;
      if (!r.ok) { err.replaceChildren(fail(r.err)); return; }
      S.view = r.data.id;
      paint();
    } } }, icon('download'), h('span', { tx: 'ab.sa.make' }));
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.sa.intro' }),
      h('div', { class: 'wp-card' },
        folders.length ? h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'ab.sa.project' }), pick) : h('p', { class: 'wp-muted', tx: 'ab.sa.noProjects' }),
        name, h('div', { class: 'wp-row' }, boxes), h('div', { class: 'wp-row' }, make), err),
      honest('ab.sa.honest'),
      h('h3', { tx: 'ab.sa.past' }),
      list?.apps?.length
        ? h('div', { class: 'wp-list' }, list.apps.map((a) => h('div', { class: 'wp-item' },
          icon('cube'), h('div', { class: 'wp-grow' }, h('b', { text: a.title }), h('span', { class: 'wp-muted', text: when(a.created) })),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'ab.open', on: { click: () => { S.view = a.id; paint(); } } }),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.remove', on: { click: () => call('wrap.remove', { id: a.id }).then(paint) } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'ab.sa.none' })]);
  }

  async function app(id) {
    const r = await call('wrap.get', { id }, { quiet: true });
    const a = r?.app;
    clear(root);
    root.append(h('div', { class: 'wp-row' }, back(() => { S.view = null; paint(); }), h('h3', { class: 'wp-grow', text: a?.title || '' })));
    if (!a) { root.append(h('p', { class: 'wp-empty', tx: 'ab.gone' })); return; }
    const out = h('div');
    const act = (label, ic, fn) => h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { out.replaceChildren(status); status.textContent = t('ab.working'); const x = await fn(); out.replaceChildren(x.ok ? h('p', { class: 'wp-muted', role: 'status', text: x.text }) : fail(x.err)); if (x.ok) paint(); } } }, icon(ic), h('span', { tx: label }));
    append(root, [
      h('div', { class: 'wp-list' }, a.desktop.map((d) => h('div', { class: 'wp-item' },
        icon(osOf(d) === 'macos' ? 'macos' : osOf(d)),
        h('div', { class: 'wp-grow' }, h('b', { text: t(`ab.sa.target.${osOf(d)}`) }), h('span', { class: 'wp-muted', text: d.error ? t('ab.failed') : d.signed === false ? t('ab.sa.unsigned') : d.key })),
        d.zip ? h('a', { class: 'btn btn-sm', href: fileUrl('app', id, d.zip, true), download: d.zip }, icon('download'), h('span', { tx: 'ab.download' })) : null))),
      a.android ? h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' }, icon('phone'), h('b', { class: 'wp-grow', tx: 'ab.sa.target.android' }),
          h('a', { class: 'btn btn-sm', href: fileUrl('app', id, a.android.zip, true), download: a.android.zip }, icon('download'), h('span', { tx: 'ab.sa.project' }))),
        a.apk ? h('a', { class: 'btn btn-sm btn-primary', href: fileUrl('app', id, a.apk, true), download: a.apk }, icon('download'), h('span', { tx: 'ab.sa.apk' })) : null,
        a.github?.url ? h('p', { class: 'wp-muted', text: t('ab.sa.onGithub', { url: a.github.actions || a.github.url }) }) : null,
        h('div', { class: 'wp-row' },
          act('ab.sa.github', 'github', async () => { const x = await tryCall('wrap.github', { id }, 300000); return x.ok ? { ok: true, text: t('ab.sa.onGithub', { url: x.data.actions || x.data.url || '' }) } : x; }),
          act('ab.sa.buildHere', 'cpu', async () => { S.log = ''; const x = await tryCall('wrap.android.local', { id }, 3600000); return x.ok ? { ok: true, text: t('ab.sa.apkReady') } : x; })),
        a.tools && !a.tools.androidSdk ? h('p', { class: 'wp-muted', tx: 'ab.sa.noSdk' }) : null,
        h('pre', { class: 'ab-log', text: S.log })) : null,
      h('div', { class: 'wp-row' }, act('ab.sa.try', 'play', async () => { const x = await tryCall('wrap.try', { id }, 60000); return x.ok ? { ok: x.data.started, text: t(x.data.started ? 'ab.sa.tryOk' : 'ab.sa.tryFail'), err: t('ab.sa.tryFail') } : x; })),
      out]);
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.sa.title', icon: 'cube', size: [640, 660], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
