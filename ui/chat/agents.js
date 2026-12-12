// Custom assistants in the chat: the side list of the person's assistants, the gallery of ready-made ones (from
// the knowledge kits), and the creator (name, icon, instructions, starter prompts, knowledge files, tools, default
// model and effort). Each assistant has its own chats; its answers cite the files they used. Export and import as a
// file to share. The engine keeps them (src/agents, agents.* commands); without the engine this part hides.
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { ic } from './icons.js';

const TOOLS = ['web', 'code', 'image', 'files', 'mcp', 'browser', 'control'];
const ICONS = ['spark', 'book', 'pen', 'code', 'globe', 'image', 'music', 'people', 'tools', 'check', 'file', 'speaker', 'cube', 'search'];
const EFFORTS = ['auto', 'fast', 'balanced', 'think', 'max'];
export const GALLERY_IDS = ['math-teacher', 'abnt-reviewer', 'medical-study', 'law-study', 'programmer', 'designer', 'translator', 'language-coach', 'screenwriter', 'physics-teacher', 'history-teacher'];

/** Starter prompts typed one per line. */
export const startersOf = (text) => String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 6);

/**
 * @param {any} X the chat's internals (ui/chat/power.js)
 */
export function createAgents(X) {
  let agents = [];
  const cmd = (type, data = {}, ms = 30000) => X.backend.command(type, data, { timeout: ms });
  const listEl = h('div', { class: 'cx-sec-list' });
  const sec = h('section', { class: 'cx-sec', 'aria-label': t('cx.ag.title') },
    h('div', { class: 'cx-sec-h' }, ic('people'), h('span', { tx: 'cx.ag.title' }), h('span', { class: 'cx-grow' }),
      h('button', { type: 'button', class: 'cx-ib cx-ag-gallery', ta: 'cx.ag.explore', title: t('cx.ag.explore'), on: { click: () => gallery() } }, ic('search')),
      h('button', { type: 'button', class: 'cx-ib cx-sec-add cx-ag-new', ta: 'cx.ag.create', title: t('cx.ag.create'), on: { click: () => creator() } }, ic('plus'))),
    listEl);

  async function load() {
    try { agents = (await cmd('agents.list')).agents || []; } catch { agents = []; }
    paint();
    return agents;
  }

  function paint() {
    listEl.replaceChildren();
    if (!agents.length) {
      listEl.append(h('button', { type: 'button', class: 'cx-sec-item cx-sec-cta', on: { click: () => gallery() } }, ic('spark'), h('span', { class: 'cx-sec-n', tx: 'cx.ag.emptyCta' })));
      return;
    }
    for (const a of agents) {
      listEl.append(h('button', { type: 'button', class: `cx-sec-item${X.scope.agent === a.id ? ' on' : ''}`, dataset: { agent: a.id }, on: { click: () => X.setScope({ agent: a.id }) } },
        ic(a.icon || 'spark'), h('span', { class: 'cx-sec-n', text: a.name })));
    }
  }

  const byId = (id) => agents.find((a) => a.id === id) || null;

  /** The gallery: ready-made assistants and Import. */
  async function gallery() {
    let list = [];
    try { list = (await cmd('agents.gallery')).gallery || []; } catch (err) { X.toast(err?.message || t('cx.ag.failed')); return; }
    const grid = h('div', { class: 'cx-ag-grid' });
    const close = X.dialog({ title: t('cx.ag.galleryTitle'), wide: true, body: [h('p', { class: 'cx-help', tx: 'cx.ag.galleryHelp' }), grid],
      actions: [{ label: t('cx.ag.import'), run: () => { importFile(); return true; } }, { label: t('cx.ag.create'), primary: true, run: () => { creator(); return true; } }] });
    for (const g of list) {
      const name = t(`agents.g.${g.id}.name`);
      grid.append(h('div', { class: 'cx-ag-card', dataset: { gallery: g.id } },
        h('div', { class: 'cx-ag-card-h' }, h('span', { class: 'cx-ag-ic' }, ic(g.icon)), h('strong', { text: name })),
        h('p', { class: 'cx-ag-card-d', text: t(`agents.g.${g.id}.desc`) }),
        h('button', { type: 'button', class: 'cx-btn cx-btn-s', on: { click: async () => {
          try {
            const starters = [1, 2, 3].map((k) => t(`agents.g.${g.id}.s${k}`)).filter((s) => !/^agents\.g\./.test(s));
            const r = await cmd('agents.install', { id: g.id, name, description: t(`agents.g.${g.id}.desc`), starters });
            close();
            await load();
            X.setScope({ agent: r.agent.id });
          } catch (err) { X.toast(err?.message || t('cx.ag.failed')); }
        } } }, ic('plus'), h('span', { tx: 'cx.ag.use' }))));
    }
  }

  /** The creator (new or edit). */
  async function creator(id = null) {
    const a = id ? { ...(byId(id) || (await cmd('agents.get', { id })).agent) } : { name: '', icon: 'spark', description: '', instructions: '', starters: [], tools: ['files'], effort: 'auto', model: null, files: [] };
    const name = h('input', { class: 'cx-field cx-ag-name', value: a.name, tp: 'cx.ag.namePh', 'aria-label': t('cx.ag.name') });
    const desc = h('input', { class: 'cx-field', value: a.description || '', tp: 'cx.ag.descPh', 'aria-label': t('cx.ag.desc') });
    const instr = h('textarea', { class: 'cx-field cx-field-tall cx-ag-instr', rows: 7, tp: 'cx.ag.instrPh', 'aria-label': t('cx.ag.instr') });
    instr.value = a.instructions || '';
    const starters = h('textarea', { class: 'cx-field', rows: 3, tp: 'cx.ag.startersPh', 'aria-label': t('cx.ag.starters') });
    starters.value = (a.starters || []).join('\n');
    let icon = a.icon || 'spark';
    const icons = h('div', { class: 'cx-ag-icons', role: 'radiogroup', 'aria-label': t('cx.ag.icon') });
    const paintIcons = () => icons.replaceChildren(...ICONS.map((n) => h('button', { type: 'button', role: 'radio', class: `cx-ib${n === icon ? ' on' : ''}`, 'aria-checked': String(n === icon), 'aria-label': n, on: { click: () => { icon = n; paintIcons(); } } }, ic(n))));
    paintIcons();
    const tools = h('div', { class: 'cx-ag-tools' }, TOOLS.map((k) => h('label', { class: 'cx-check' }, h('input', { type: 'checkbox', value: k, checked: (a.tools || []).includes(k) }), h('span', { tx: `cx.ag.tool.${k}` }))));
    const effort = h('select', { class: 'cx-field', 'aria-label': t('cx.ag.effort') }, EFFORTS.map((e) => h('option', { value: e, selected: e === a.effort, text: t(`effort.${e}`) })));
    const model = h('select', { class: 'cx-field', 'aria-label': t('cx.ag.model') }, h('option', { value: '', tx: 'cx.ag.modelAny' }));
    // the models of the catalog (src/brain/catalog); the chat answers with the loaded one and shows this choice
    X.backend.command('models.catalog', {}, { timeout: 8000 }).then((r) => {
      for (const m of (r?.models || []).filter((x) => x && x.id).slice(0, 60)) model.append(h('option', { value: m.id, text: m.name || m.id, selected: m.id === a.model }));
      if (a.model && ![...model.options].some((o) => o.value === a.model)) model.append(h('option', { value: a.model, text: a.model, selected: true }));
    }).catch(() => {});
    const files = h('ul', { class: 'cx-flist cx-ag-files' });
    const pending = [];
    const fileIn = h('input', { type: 'file', multiple: true, hidden: true, class: 'cx-ag-file-in' });
    const paintFiles = () => {
      files.replaceChildren(...(a.files || []).map((f) => h('li', {}, ic('file'), h('span', { class: 'cx-flist-n', text: f.name }),
        h('button', { type: 'button', class: 'cx-ib', ta: 'cx.remove', title: t('cx.remove'), on: { click: async () => { if (a.id) { const r = await cmd('agents.file.remove', { id: a.id, fileId: f.id }); a.files = r.agent.files; } else { a.files = a.files.filter((x) => x !== f); pending.splice(pending.findIndex((p) => p.name === f.name), 1); } paintFiles(); } } }, ic('x')))));
      if (!a.files?.length) files.append(h('li', { class: 'cx-sec-empty', tx: 'cx.ag.noFiles' }));
    };
    fileIn.addEventListener('change', async () => {
      for (const f of [...fileIn.files]) {
        try {
          const text = await X.readText(f);
          if (!text.trim()) throw new Error('empty');
          if (a.id) { const r = await cmd('agents.file.add', { id: a.id, name: f.name, text }, 120000); a.files = r.agent.files; } else { pending.push({ name: f.name, text }); a.files = [...(a.files || []), { name: f.name }]; }
        } catch { X.toast(t('cx.attach.failed', { name: f.name })); }
      }
      fileIn.value = '';
      paintFiles();
    });
    paintFiles();
    const row = (label, ...kids) => h('div', { class: 'cx-form-row' }, h('label', { class: 'cx-lbl', tx: label }), ...kids);
    X.dialog({
      title: t(id ? 'cx.ag.edit' : 'cx.ag.create'), wide: true, cls: 'cx-ag-creator',
      body: [
        row('cx.ag.name', name), row('cx.ag.icon', icons), row('cx.ag.desc', desc),
        row('cx.ag.instr', instr, h('p', { class: 'cx-help', tx: 'cx.ag.instrHelp' })),
        row('cx.ag.starters', starters),
        h('div', { class: 'cx-form-row' }, h('div', { class: 'cx-lbl-row' }, h('span', { class: 'cx-lbl', tx: 'cx.ag.files' }), h('button', { type: 'button', class: 'cx-btn cx-btn-s cx-btn-q cx-ag-addfile', on: { click: () => fileIn.click() } }, ic('clip'), h('span', { tx: 'cx.ag.addFile' }))), h('p', { class: 'cx-help', tx: 'cx.ag.filesHelp' }), files, fileIn),
        row('cx.ag.tools', tools),
        h('div', { class: 'cx-form-2' }, row('cx.ag.effort', effort), row('cx.ag.model', model))
      ],
      actions: [
        id ? { label: t('cx.ag.delete'), danger: true, run: async () => { if (await X.confirmBox(t('cx.ag.deleteTitle'), t('cx.ag.deleteText', { name: a.name }), t('cx.ag.delete'))) { await cmd('agents.remove', { id }); if (X.scope.agent === id) X.setScope({}); await load(); return true; } return false; } } : null,
        id ? { label: t('cx.ag.export'), run: () => { exportAgent(id); return false; } } : null,
        { label: t('cx.save'), primary: true, run: async () => {
          if (!name.value.trim()) { name.focus(); X.toast(t('cx.ag.needName')); return false; }
          try {
            const r = await cmd('agents.save', { agent: { id: a.id, name: name.value, icon, description: desc.value, instructions: instr.value, starters: startersOf(starters.value), tools: [...tools.querySelectorAll('input:checked')].map((x) => x.value), effort: effort.value, model: model.value || null } });
            for (const p of pending) await cmd('agents.file.add', { id: r.agent.id, name: p.name, text: p.text }, 120000);
            await load();
            X.setScope({ agent: r.agent.id });
            X.toast(t('cx.ag.saved'));
            return true;
          } catch (err) { X.toast(err?.message || t('cx.ag.failed')); return false; }
        } }
      ].filter(Boolean)
    });
    name.focus();
  }

  async function exportAgent(id) {
    try {
      const r = await cmd('agents.export', { id });
      X.download(r.name, new Blob([r.data], { type: 'application/json' }));
    } catch (err) { X.toast(err?.message || t('cx.ag.failed')); }
  }

  function importFile() {
    const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files?.[0];
      fileIn.remove();
      if (!f) return;
      try {
        const r = await cmd('agents.import', { data: await f.text() }, 120000);
        await load();
        X.setScope({ agent: r.agent.id });
        X.toast(t('cx.ag.imported', { name: r.agent.name }));
      } catch (err) { X.toast(err?.message || t('cx.ag.badFile')); }
    });
    document.body.append(fileIn);
    fileIn.click();
  }

  /** The head of the list and the empty chat while an assistant is open. */
  function scopeHead(id) {
    const a = byId(id);
    if (!a) return null;
    return h('div', { class: 'cx-scope' }, ic(a.icon || 'spark'), h('span', { class: 'cx-scope-n', text: a.name }),
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.ag.edit', title: t('cx.ag.edit'), on: { click: () => creator(a.id) } }, ic('edit')),
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.ag.leave', title: t('cx.ag.leave'), on: { click: () => X.setScope({}) } }, ic('x')));
  }

  function empty(id) {
    const a = byId(id);
    if (!a) return null;
    return h('div', { class: 'cx-empty cx-ag-empty' },
      h('span', { class: 'cx-ag-ic cx-ag-ic-l' }, ic(a.icon || 'spark')),
      h('h2', { class: 'cx-hello', text: a.name }),
      a.description ? h('p', { class: 'cx-help', text: a.description }) : null,
      h('div', { class: 'cx-cards' }, (a.starters || []).slice(0, 4).map((s) => h('button', { type: 'button', class: 'cx-card cx-ag-starter', on: { click: () => X.send(s) } }, h('span', { class: 'cx-card-t', text: s })))),
      a.files?.length ? h('p', { class: 'cx-help' }, ic('file'), h('span', { text: ` ${t('cx.ag.knows', { count: a.files.length })}` })) : null);
  }

  return { el: sec, load, paint, byId, gallery, creator, exportAgent, importFile, scopeHead, empty, get list() { return agents; } };
}
