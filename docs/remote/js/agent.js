// Tasks for the computer (loaded only when asked for): send a task to the assistant on the paired computer,
// watch a picture of its screen refreshed every few seconds, allow or refuse a step that cannot be undone, and
// stop it. Everything goes over the same end to end encrypted session as the rest of the page (agent.* commands,
// permission phone.agent, also off on the computer until the person turns on "Tasks from the phone" there).

import { h, icon } from './dom.js?v=8da8331b6c';

/**
 * @param {{ client: { cmd: (op: string, a?: object) => Promise<any> }, t: (k: string, p?: object) => string, toast: (text: string, tone?: string) => void }} o
 * @returns {HTMLElement} the view; it stops refreshing when removed from the page
 */
export function agentView(o) {
  const { client, t, toast } = o;
  const S = { kind: 'computer', busy: false, task: null, timer: null, off: false, shot: null };
  const img = h('img', { class: 'ag-shot', alt: t('agent.view') });
  const statusEl = h('div', { class: 'ag-status', role: 'status', 'aria-live': 'polite' });
  const confirmEl = h('div', { class: 'ag-confirm', hidden: true });
  const ta = h('textarea', { id: 'agent-text', rows: 2, placeholder: t('agent.placeholder'), 'aria-label': t('agent.placeholder') });
  const kinds = ['computer', 'ask', 'tonight'].map((k) => h('button', { type: 'button', class: `btn btn-sm ${k === S.kind ? 'btn-honey' : ''}`, 'aria-pressed': String(k === S.kind), 'data-kind': k, text: t(`agent.kind.${k}`), on: { click: () => { S.kind = k; paintKinds(); } } }));
  const paintKinds = () => kinds.forEach((b) => { const on = b.dataset.kind === S.kind; b.classList.toggle('btn-honey', on); b.setAttribute('aria-pressed', String(on)); });
  const stopBtn = h('button', { class: 'btn btn-bad', type: 'button', hidden: true, on: { click: () => stop() } }, icon('stop'), h('span', { text: t('agent.stop') }));
  const root = h('section', { class: 'card ag' },
    h('h2', { style: { margin: 0, fontSize: '19px' }, text: t('agent.title') }),
    h('p', { class: 'dim', style: { margin: 0 }, text: t('agent.body') }),
    h('div', { class: 'ag-screen' }, img),
    h('button', { class: 'btn btn-sm', type: 'button', on: { click: () => refresh() } }, icon('refresh'), h('span', { text: t('agent.refresh') })),
    statusEl, confirmEl,
    ta,
    h('div', { class: 'row', role: 'group' }, ...kinds),
    h('div', { class: 'row' },
      h('button', { class: 'btn btn-honey', type: 'button', on: { click: () => send() } }, icon('send'), h('span', { text: t('agent.send') })),
      stopBtn));

  const fail = (err) => {
    if (err?.code === 'disabled') { S.off = true; statusEl.textContent = t('agent.off'); return; }
    toast(String(err?.message || err), 'bad');
  };

  function paint() {
    const k = S.task;
    stopBtn.hidden = !(k && !k.ended);
    if (!k) { statusEl.textContent = ''; confirmEl.hidden = true; return; }
    const state = k.ended ? (k.state === 'done' ? t('agent.done') : k.state === 'stopped' ? t('agent.stopped') : k.error === 'needs_vision' ? t('agent.needsVision') : t('agent.failed')) : t('agent.running', { task: k.text });
    const last = k.steps?.length ? k.steps[k.steps.length - 1].say : '';
    statusEl.replaceChildren(h('b', { text: state }), ...[last ? h('div', { class: 'dim', text: last }) : null, k.ended && k.result ? h('p', { text: k.result }) : null].filter(Boolean));
    if (k.pending && !k.ended) {
      confirmEl.hidden = false;
      confirmEl.replaceChildren(h('p', { text: t('agent.confirm', { what: k.pending.say || k.pending.kind }) }),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-honey', type: 'button', on: { click: () => answer(k.pending.confirmId, true) } }, icon('check'), h('span', { text: t('agent.yes') })),
          h('button', { class: 'btn', type: 'button', on: { click: () => answer(k.pending.confirmId, false) } }, icon('x'), h('span', { text: t('agent.no') }))));
    } else confirmEl.hidden = true;
  }

  async function refresh() {
    try {
      const v = await client.cmd('agent.view', { width: Math.min(960, Math.round((root.clientWidth || 360) * (window.devicePixelRatio || 1))) });
      S.off = false;
      img.src = `data:image/png;base64,${v.png}`;
      S.task = v.task;
      paint();
    } catch (err) { fail(err); }
  }

  async function poll() {
    if (!root.isConnected) { clearInterval(S.timer); return; }
    try { const s = await client.cmd('agent.status', {}); S.task = s.task; paint(); } catch (err) { fail(err); }
    if (S.task && !S.task.ended) refresh();
  }

  async function send() {
    const text = ta.value.trim();
    if (!text || S.busy) return;
    S.busy = true;
    try {
      const r = await client.cmd('agent.task', { text, kind: S.kind });
      ta.value = '';
      if (r.queued) toast(t('agent.queued'));
      else poll();
    } catch (err) { fail(err); } finally { S.busy = false; }
  }

  async function answer(confirmId, yes) {
    try { await client.cmd('agent.answer', { confirmId, yes }); } catch (err) { fail(err); }
    poll();
  }

  async function stop() {
    try { await client.cmd('agent.stop', {}); } catch (err) { fail(err); }
    poll();
  }

  S.timer = setInterval(poll, 2500);
  refresh();
  return root;
}
