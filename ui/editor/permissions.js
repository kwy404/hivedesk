// The crew's permission mode as one clear setting (Settings, crew section): Full autonomy (the default),
// Ask before commands, Ask for everything. The engine side is src/tools/approvals.js (settings.permissions).
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';

export const MODES = ['auto', 'commands', 'all'];

/** The mode these settings use: a chosen one, else what the 1.1 approval switch meant. */
export function currentMode(settings = {}) {
  if (MODES.includes(settings.permissions)) return settings.permissions;
  return settings.approvalMode === false ? 'auto' : 'all';
}

/**
 * A settings row with the three modes and what the chosen one does.
 * @param {{ permissions?: string, approvalMode?: boolean }} settings
 * @param {(mode: string) => void} onPick called with 'auto' | 'commands' | 'all'
 */
export function permissionRow(settings, onPick) {
  const mode = currentMode(settings);
  const seg = h('div', { class: 'seg', role: 'radiogroup', ta: 'dev.perm.aria' },
    ...MODES.map((m) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(m === mode), 'aria-pressed': String(m === mode), dataset: { k: m },
      tx: `dev.perm.${m}`, tip: `tip.dev.perm.${m}`, on: { click: () => { if (m !== mode) onPick(m); } }
    })));
  return h('div', { class: 'set-row', dataset: { setting: 'permissions' } },
    h('div', { class: 'grow' }, h('b', { tx: 'dev.perm.title' }), h('span', { tx: `dev.perm.${mode}Desc` })),
    seg);
}
