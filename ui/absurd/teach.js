// Watch me and learn: with your yes, the app records your clicks and typing on this computer (screen shots around
// each click stay on this computer), turns them into steps you can edit, with the typed texts as variables, and
// repeats them later, finding each button again even when the screen moved. Before a step that cannot be undone
// (send, pay, delete) it stops and asks. src/absurd/teach.js
import { h, icon, clear, append } from '../js/dom.js';
import { t } from '../js/i18n.js';
import * as net from '../js/net.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { tryCall, errorView, honest, onLive, back, when, fileUrl, lang } from './common.js';

const ID = 'ab-teach';

function build(host, ctx) {
  const S = { view: null, confirm: null, run: null };
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  const paint = () => (S.view ? edit(S.view) : home());
  onLive(ctx, ['teach.'], (type, d) => {
    if (type === 'teach.confirm') { S.confirm = d; paint(); } else if (type === 'teach.run') { S.run = d.state === 'running' ? d : null; if (d.state !== 'running') S.confirm = null; paint(); } else if (type === 'teach.recording') paint();
  });

  async function home() {
    const [st, list] = await Promise.all([call('teach.status', {}, { quiet: true }), call('teach.list', {}, { quiet: true })]);
    clear(root);
    const name = h('input', { class: 'wp-in', tp: 'ab.tw.name' });
    const err = h('div');
    const sup = st?.support;
    const recording = st?.recording;
    const start = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      if (!(await ask({ title: t('ab.tw.title'), text: t('ab.tw.consent'), yes: t('ab.tw.start') }))) return;
      const r = await tryCall('teach.start', { name: name.value, yes: true });
      if (!r.ok) err.replaceChildren(errorView(r.err)); else paint();
    } } }, icon('eye'), h('span', { tx: 'ab.tw.start' }));
    const stop = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      const r = await tryCall('teach.stop', {});
      if (!r.ok) { err.replaceChildren(errorView(r.err)); return; }
      const b = await tryCall('teach.build', { id: r.data.id || recording.id, lang: lang() }, 120000);
      if (!b.ok) { err.replaceChildren(errorView(b.err)); return; }
      S.view = b.data.id;
      paint();
    } } }, icon('stop'), h('span', { tx: 'ab.tw.stop' }));
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.tw.intro' }),
      h('div', { class: 'wp-card' },
        recording
          ? h('p', { role: 'status', text: t('ab.tw.recording', { n: recording.events }) })
          : name,
        h('div', { class: 'wp-row' }, recording ? stop : start), err),
      sup && sup.ok === false ? honest(`ab.tw.support.${['wayland', 'no_xinput'].includes(sup.code) ? sup.code : 'unsupported'}`) : honest(sup?.kind === 'mac-poll' ? 'ab.tw.support.mac' : 'ab.tw.honest'),
      h('h3', { tx: 'ab.tw.saved' }),
      list?.workflows?.length
        ? h('div', { class: 'wp-list' }, list.workflows.map((w) => h('div', { class: 'wp-item' },
          icon('replay'), h('div', { class: 'wp-grow' }, h('b', { text: w.name }), h('span', { class: 'wp-muted', text: `${when(w.created)} - ${t('ab.tw.count', { steps: w.steps, vars: w.variables })}` })),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'ab.open', on: { click: async () => { if (w.state === 'recorded') await tryCall('teach.build', { id: w.id, lang: lang() }, 120000); S.view = w.id; paint(); } } }),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.remove', on: { click: () => call('teach.remove', { id: w.id }).then(paint) } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'ab.tw.none' })]);
  }

  async function edit(id) {
    const r = await call('teach.get', { id }, { quiet: true });
    clear(root);
    const w = r?.workflow;
    root.append(h('div', { class: 'wp-row' }, back(() => { S.view = null; paint(); }), h('h3', { class: 'wp-grow', text: w?.title || w?.name || '' })));
    if (!w?.steps) { root.append(h('p', { class: 'wp-empty', tx: 'ab.tw.notBuilt' })); return; }
    const title = h('input', { class: 'wp-in', value: w.title || '', ta: 'ab.tw.name' });
    const vars = w.variables.map((v) => ({ v, input: h('input', { class: 'wp-in', value: v.value, ta: v.name }) }));
    const rows = w.steps.map((s) => {
      const field = s.kind === 'click' ? h('input', { class: 'wp-in', value: s.label || '', tp: 'ab.tw.label' }) : s.kind === 'type' ? h('input', { class: 'wp-in', value: s.text || '' }) : h('input', { class: 'wp-in', value: s.keys || '' });
      const irr = h('input', { type: 'checkbox', checked: !!s.irreversible });
      const del = h('input', { type: 'checkbox' });
      const li = h('li', { class: 'ab-step' },
        h('span', { class: 'ab-state', tx: `ab.tw.kind.${s.kind}` }),
        s.spot ? h('img', { src: fileUrl('teach', id, s.spot), alt: '', width: 48, height: 32 }) : null,
        field,
        s.kind === 'click' ? h('label', { class: 'ab-check' }, irr, h('span', { tx: 'ab.tw.irreversible' })) : null,
        h('label', { class: 'ab-check' }, del, h('span', { tx: 'ab.remove' })));
      return { s, field, irr, del, li };
    });
    const collect = () => ({
      title: title.value,
      variables: vars.map(({ v, input }) => ({ name: v.name, value: input.value, label: v.label })),
      steps: rows.filter((x) => !x.del.checked).map(({ s, field, irr }) => ({ n: s.n, ...(s.kind === 'click' ? { label: field.value, irreversible: irr.checked } : s.kind === 'type' ? { text: field.value } : { keys: field.value }) }))
    });
    const err = h('div');
    const save = async () => { const x = await tryCall('teach.update', { id, workflow: collect() }); if (!x.ok) err.replaceChildren(errorView(x.err)); return x.ok; };
    const runBtn = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      if (!(await save())) return;
      const x = await tryCall('teach.run', { id, values: Object.fromEntries(vars.map(({ v, input }) => [v.name, input.value])) });
      if (!x.ok) err.replaceChildren(errorView(x.err)); else { S.run = x.data; paint(); }
    } } }, icon('play'), h('span', { tx: 'ab.tw.run' }));
    const confirmBox = S.confirm ? h('div', { class: 'wp-card ab-needs', role: 'alert' },
      h('p', { text: t('ab.tw.confirm', { what: S.confirm.label || S.confirm.kind }) }),
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-primary', tx: 'ab.yes', on: { click: () => { net.command('teach.answer', { confirmId: S.confirm.confirmId, yes: true }).catch(() => {}); S.confirm = null; paint(); } } }),
        h('button', { type: 'button', class: 'btn', tx: 'ab.no', on: { click: () => { net.command('teach.answer', { confirmId: S.confirm.confirmId, yes: false }).catch(() => {}); S.confirm = null; paint(); } } }))) : null;
    append(root, [
      confirmBox,
      h('div', { class: 'wp-card' }, title,
        vars.length ? h('h3', { tx: 'ab.tw.vars' }) : null,
        vars.map(({ v, input }) => h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', text: v.name }), input)),
        h('h3', { tx: 'ab.tw.steps' }), h('ol', { class: 'ab-steps' }, rows.map((x) => x.li)),
        h('div', { class: 'wp-row' },
          h('button', { type: 'button', class: 'btn', on: { click: async () => { if (await save()) paint(); } } }, icon('save'), h('span', { tx: 'ab.save' })),
          S.run ? h('button', { type: 'button', class: 'btn', on: { click: () => call('teach.stoprun').then(paint) } }, icon('stop'), h('span', { tx: 'ab.stop' })) : runBtn),
        err),
      honest('ab.tw.honestRun')]);
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.tw.title', icon: 'eye', size: [640, 660], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
