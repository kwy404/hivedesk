// The question before an action that writes, sends, deletes, pays or installs: one dialog for the MCP tools
// (chat, voice, live mode), for Matrix missions and for the agent browser. The engine asks with a live frame (mcp.confirm or
// matrix.confirm) and waits; the answer goes back with <ns>.confirm { confirmId, yes }. Closing the dialog
// (Escape, the scrim) is a no. A question answered in another window, or timed out, closes here too.
// A window that connects late asks the engine for the open questions.

import { h, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { openDialog } from '../js/dialog.js';
import { play } from '../js/sound.js';

const NS = ['mcp', 'matrix', 'browser'];
const queue = [];
let current = null;

const KINDS = ['delete', 'send', 'payment', 'install', 'settings', 'write', 'other'];

/** A short readable view of the arguments, without long values. */
export function argsPreview(args, max = 600) {
  if (!args || typeof args !== 'object' || !Object.keys(args).length) return '';
  const lines = [];
  for (const [k, v] of Object.entries(args)) {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    lines.push(`${k}: ${String(s ?? '').length > 160 ? `${String(s).slice(0, 160)}...` : s}`);
  }
  const out = lines.join('\n');
  return out.length > max ? `${out.slice(0, max)}...` : out;
}

function show() {
  if (current || !queue.length) return;
  const q = queue.shift();
  const kind = KINDS.includes(q.kind) ? q.kind : 'other';
  let answered = false;
  const answer = (yes) => {
    if (answered) return;
    answered = true;
    net.command(`${q.ns}.confirm`, { confirmId: q.confirmId, yes }).catch(() => {});
    dlg.close();
  };
  const what = q.title || q.tool || q.say || q.target || '';
  const preview = argsPreview(q.args);
  const body = h('div', { class: 'mcpq' },
    h('div', { class: `mcpq-kind mcpq-${kind}` }, icon(kind === 'payment' ? 'key' : kind === 'install' ? 'download' : kind === 'send' ? 'arrow' : 'lock', 'ico-sm'), h('span', { text: t(`mcp.confirm.kind.${kind}`) })),
    h('p', { class: 'mcpq-what' }, h('b', { text: what })),
    q.serverName ? h('p', { class: 'tiny faint', text: t('mcp.confirm.from', { name: q.serverName }) }) : null,
    q.ns === 'matrix' && q.missionTitle ? h('p', { class: 'tiny faint', text: t('mcp.confirm.mission', { mission: q.missionTitle, step: q.stepTitle || '' }) }) : null,
    q.reason ? h('p', { class: 'tiny', text: t('mcp.confirm.why', { reason: q.reason }) }) : null,
    preview ? h('pre', { class: 'mcpq-args', text: preview }) : null,
    h('div', { class: 'mcpq-f' },
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => answer(false) } }, t('mcp.confirm.no')),
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', 'data-autofocus': '', on: { click: () => answer(true) } }, t('mcp.confirm.yes'))));
  const dlg = openDialog({ title: t('mcp.confirm.title'), body, cls: 'mcpq-dlg', onClose: () => { if (!answered) { answered = true; net.command(`${q.ns}.confirm`, { confirmId: q.confirmId, yes: false }).catch(() => {}); } current = null; setTimeout(show, 0); } });
  current = { q, dlg, close: () => { answered = true; dlg.close(); } };
  try { play('approval'); } catch { /* sound is optional */ }
}

function add(ns, req) {
  if (!req?.confirmId) return;
  if (current?.q.confirmId === req.confirmId || queue.some((x) => x.confirmId === req.confirmId)) return;
  queue.push({ ...req, ns });
  show();
}

function closed(confirmId) {
  const i = queue.findIndex((x) => x.confirmId === confirmId);
  if (i >= 0) queue.splice(i, 1);
  if (current?.q.confirmId === confirmId) current.close();
}

let started = false;
/** Listens for questions; safe to call more than once. */
export function initConfirm() {
  if (started) return;
  started = true;
  net.on('live', (f) => {
    for (const ns of NS) {
      if (f.type === `${ns}.confirm`) add(ns, f.data);
      else if (f.type === `${ns}.confirm.closed`) closed(f.data?.confirmId);
    }
  });
  net.on('hello', async () => {
    for (const ns of NS) {
      try {
        const r = await net.command(`${ns}.pending`, {});
        for (const q of r?.questions || []) add(ns, q);
      } catch { /* the engine may not have this plug-in */ }
    }
  });
}
