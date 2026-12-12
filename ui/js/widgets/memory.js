// Memory: what the crew remembers about this project and about you, and the past sessions.
// Everything shown here lives in .hivedesk/memory.json, ~/.hivedesk/memory.json and .hivedesk/sessions/.

import { h, icon, clear, copyText, append } from '../dom.js';
import { register } from '../wm.js';
import { S, ui, onEvent } from '../store.js';
import { command } from '../net.js';
import { notify } from '../notify.js';
import { track, stateBox, btn } from './util.js';
import { t, has, fmtDateTime } from '../i18n.js';

// The engine stores these preference notes in English (they go into the model's prompt); shown translated.
const PREFS = { 'Prefers approval mode on: ask before risky steps.': 'mem.pref.approval', 'Prefers automatic mode: the crew acts without asking.': 'mem.pref.auto' };
const word = (prefix, v) => (v && has(`${prefix}.${v}`) ? t(`${prefix}.${v}`) : v || '');

const V = window.V;
const box = V.reactive({ v: 0 });
onEvent((ev) => { if (['memory.changed', 'memory.used', 'job.report', 'job.done', 'settings.changed', 'worker.note'].includes(ev.type)) box.v++; });

async function send(type, data, fail) {
  try { return await command(type, data); } catch (err) { notify({ title: fail, body: err.message, tone: 'bad', sound: 'error' }); return null; }
}

function entryRow(e, refresh) {
  const text = h('span', { class: 'grow small', text: PREFS[e.text] ? t(PREFS[e.text]) : e.text });
  const edit = async () => {
    const area = h('textarea', { class: 'brief-edit', rows: 2 });
    area.value = e.text;
    const save = btn(t('mem.save'), async () => { if (await send('memory.update', { id: e.id, text: area.value }, t('mem.err.save'))) refresh(); }, 'btn btn-xs btn-ok');
    row.replaceChildren(area, save);
    area.focus();
  };
  const row = h('li', { class: 'mem-row' },
    h('span', { class: `hchip ${e.pinned ? 'hchip-honey' : ''}`, text: word('mem.kind', e.kind) }),
    h('span', { class: 'hchip', text: e.scope === 'user' ? t('mem.scope.user') : t('mem.scope.project') }),
    text,
    btn(e.pinned ? t('mem.unpin') : t('mem.pin'), async () => { if (await send('memory.update', { id: e.id, pinned: !e.pinned }, t('mem.err.pin'))) refresh(); }, 'btn btn-xs btn-quiet'),
    btn(t('mem.edit'), edit, 'btn btn-xs btn-quiet'),
    btn(t('mem.delete'), async () => { if (await send('memory.delete', { id: e.id }, t('mem.err.delete'))) refresh(); }, 'btn btn-xs btn-bad'));
  if (ui.replay) for (const b of row.querySelectorAll('button')) b.disabled = true;
  return row;
}

function sessionRow(s, refresh) {
  const detail = h('div', { class: 'mem-session', hidden: true });
  const input = h('input', { class: 'field-in', placeholder: t('mem.next.placeholder'), 'aria-label': t('mem.next.label') });
  const open = async () => {
    detail.hidden = !detail.hidden;
    if (detail.hidden || detail.childElementCount) return;
    const r = await send('session.get', { id: s.id }, t('mem.err.open'));
    if (!r) return;
    const report = [...r.records].reverse().find((x) => x.type === 'report');
    const decisions = r.records.filter((x) => x.type === 'decision');
    append(detail, [
      report?.report ? h('p', { class: 'small', text: report.report.built || '' }) : h('p', { class: 'small muted', text: t('mem.noReport') }),
      report?.improvedPrompt ? h('div', { class: 'rep-prompt' }, h('div', { class: 'row' }, h('h4', { class: 'grow', text: t('mem.improved') }), btn(t('mem.copy'), () => copyText(report.improvedPrompt), 'btn btn-xs btn-quiet', 'copy')), h('pre', { class: 'brief-text', text: report.improvedPrompt })) : null,
      decisions.length ? h('ul', { class: 'rep-list' }, ...decisions.map((d) => h('li', { class: 'small', text: `${d.workerId}: ${d.text}` }))) : null,
      h('div', { class: 'row', style: 'margin-top:8px' }, input, btn(t('mem.continue'), async () => { const x = await send('session.continue', { id: s.id, request: input.value }, t('mem.err.continue')); if (x) notify({ title: t('mem.continuing'), tone: 'ok', timeout: 1800 }); }, 'btn btn-xs btn-ok'))]);
  };
  return h('li', { class: 'mem-srow' },
    h('div', { class: 'row' },
      h('span', { class: `hchip ${s.status === 'done' ? 'hchip-ok' : s.status === 'failed' ? 'hchip-bad' : ''}`, text: word('mem.status', s.status) }),
      h('span', { class: 'grow small ellipsis', text: s.request }),
      h('span', { class: 'tiny faint', text: s.startedAt ? fmtDateTime(s.startedAt) : '' }),
      btn(t('mem.open'), open, 'btn btn-xs btn-quiet')),
    detail);
}

register('memory', {
  title: () => t('mem.title'),
  glyph: () => icon('playbook'),
  size: [560, 600],
  min: [320, 260],
  cardH: 520,
  create(ctx) {
    const search = h('input', { class: 'field-in', type: 'search', placeholder: t('mem.search'), 'aria-label': t('mem.search'), style: 'height:30px' });
    const forget = h('input', { class: 'field-in', placeholder: t('mem.forget.placeholder'), 'aria-label': t('mem.forget.label'), style: 'height:30px' });
    const pane = h('div', { class: 'pane pane-pad' });
    ctx.body.append(h('div', { class: 'tb row' }, search, forget, btn(t('mem.forget'), async () => {
      const r = await send('memory.forget', { text: forget.value }, t('mem.err.forget'));
      if (r) { notify({ title: t('mem.forgotten'), body: r.forgotten.text, tone: 'ok', timeout: 2200 }); forget.value = ''; box.v++; }
    }, 'btn btn-xs btn-quiet')), pane);
    const refresh = () => box.v++;
    search.addEventListener('input', refresh);
    track(() => [box.v, ui.replay], async () => {
      const [list, sessions] = await Promise.all([send('memory.list', { q: search.value }, t('mem.err.load')), send('session.list', {}, t('mem.err.sessions'))]);
      clear(pane);
      const enabled = list ? list.enabled : true;
      const s = S();
      const job = s.jobs[s.jobs.length - 1];
      pane.append(
        h('div', { class: 'row' },
          h('label', { class: 'row grow small' }, h('input', { type: 'checkbox', checked: enabled, disabled: !!ui.replay, on: { change: (e) => send('settings.set', { memory: e.target.checked }, t('mem.err.switch')) } }), ` ${t('mem.use')}`)),
        h('p', { class: 'tiny muted', text: t('mem.privacy') }));
      if (job?.memories?.length) pane.append(h('h4', { text: t('mem.usedLast', { job: job.id }) }), h('ul', { class: 'rep-list' }, ...job.memories.map((m) => h('li', { class: 'small', text: PREFS[m.text] ? t(PREFS[m.text]) : m.text }))));
      pane.append(h('h4', { text: t('mem.memories') }));
      const entries = list?.entries || [];
      ctx.setSub(t('mem.entries', { n: entries.length }));
      if (!entries.length) pane.append(stateBox({ icon: 'playbook', title: t('mem.empty.title'), text: t('mem.empty.text') }));
      else pane.append(h('ul', { class: 'mem-list' }, ...entries.slice().sort((a, b) => (b.pinned - a.pinned) || String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))).map((e) => entryRow(e, refresh))));
      pane.append(h('h4', { text: t('mem.sessions') }));
      const ss = sessions?.sessions || [];
      if (!ss.length) pane.append(h('p', { class: 'small muted', text: t('mem.noSessions') }));
      else pane.append(h('ul', { class: 'mem-list' }, ...ss.map((x) => sessionRow(x, refresh))));
    });
  },
});

document.head.append(h('style', { text: `
.mem-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.mem-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px; }
.mem-srow { padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px; }
.mem-session { padding: 8px 0 2px; }
` }));
