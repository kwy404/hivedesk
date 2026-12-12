// Projects of the chat: folders that group chats with shared files and shared instructions, so every chat in the
// project knows the context ("my thesis", "the bakery"). Chats move between projects by dragging them onto a
// project in the side list or with "Move to project". Saved on this device (ui/chat/store.js projects).
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { ic } from './icons.js';
import * as store from './store.js';

const MAX_CONTEXT = 14_000;

/** The text a project adds to every answer of its chats: its instructions, then its files (cut to fit). */
export function projectContext(p, max = MAX_CONTEXT) {
  if (!p) return '';
  const parts = [];
  if (p.instructions?.trim()) parts.push(`Project "${p.name}". Instructions: ${p.instructions.trim()}`);
  else parts.push(`Project "${p.name}".`);
  let room = max - parts[0].length;
  for (const f of p.files || []) {
    if (room < 200) break;
    const body = String(f.text || '').slice(0, Math.max(0, room - f.name.length - 40));
    parts.push(`<file name="${f.name}">\n${body}\n</file>`);
    room -= body.length + f.name.length + 40;
  }
  return parts.join('\n\n');
}

/**
 * The words around the first match of a side list search inside a chat's messages, so the person sees why the chat
 * was found. Null when the title already matches or nothing does.
 */
export function searchSnippet(conv, q, width = 70) {
  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length || words.every((w) => fold(conv?.title).includes(w))) return null;
  for (const m of conv?.messages || []) {
    const text = String(m.content || '').replace(/\s+/g, ' ');
    const at = fold(text).indexOf(words.find((w) => !fold(conv.title).includes(w)) || words[0]);
    if (at < 0) continue;
    const a = Math.max(0, at - Math.floor(width / 3));
    return `${a > 0 ? '... ' : ''}${text.slice(a, a + width).trim()}${a + width < text.length ? ' ...' : ''}`;
  }
  return null;
}

/** Chats of a project (or every chat outside projects with null). */
export const inProject = (convs, id) => convs.filter((c) => (id ? c.projectId === id : true));

/**
 * The projects part of the side list and its dialogs.
 * @param {any} X the chat's internals (ui/chat/power.js)
 */
export function createProjects(X) {
  let projects = [];
  const listEl = h('div', { class: 'cx-sec-list' });
  const sec = h('section', { class: 'cx-sec', ta: 'cx.proj.title' },
    h('div', { class: 'cx-sec-h' }, ic('folder'), h('span', { tx: 'cx.proj.title' }), h('span', { class: 'cx-grow' }),
      h('button', { type: 'button', class: 'cx-ib cx-sec-add', ta: 'cx.proj.new', tt: 'cx.proj.new', on: { click: () => create() } }, ic('plus'))),
    listEl);

  async function load() {
    projects = await store.listProjects();
    paint();
  }

  function paint() {
    listEl.replaceChildren();
    if (!projects.length) { listEl.append(h('p', { class: 'cx-sec-empty', tx: 'cx.proj.empty' })); return; }
    for (const p of projects) {
      const n = X.S.convs.filter((c) => c.projectId === p.id).length;
      const b = h('button', { type: 'button', class: `cx-sec-item${X.scope.project === p.id ? ' on' : ''}`, dataset: { project: p.id }, on: { click: () => X.setScope({ project: p.id }) } },
        ic('folder'), h('span', { class: 'cx-sec-n', text: p.name }), h('span', { class: 'cx-sec-c', text: String(n) }));
      // a chat dragged from the list lands here
      b.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('text/x-hivedesk-chat')) { e.preventDefault(); b.classList.add('cx-drop-on'); } });
      b.addEventListener('dragleave', () => b.classList.remove('cx-drop-on'));
      b.addEventListener('drop', (e) => { b.classList.remove('cx-drop-on'); const id = e.dataTransfer?.getData('text/x-hivedesk-chat'); if (id) { e.preventDefault(); e.stopPropagation(); moveTo(id, p.id); } });
      listEl.append(b);
    }
  }

  async function moveTo(convId, projectId) {
    const c = await store.get(convId);
    if (!c) return;
    c.projectId = projectId || null;
    await store.put(c);
    if (X.S.cur?.id === convId) X.S.cur.projectId = c.projectId;
    await X.reload();
    paint();
    X.toast(projectId ? t('cx.proj.moved', { name: byId(projectId)?.name || '' }) : t('cx.proj.movedOut'));
  }

  const byId = (id) => projects.find((p) => p.id === id) || null;

  async function create() {
    const name = await X.prompt(t('cx.proj.new'), t('cx.proj.namePh'), '');
    if (!name) return;
    const p = await store.putProject({ id: store.newId('p'), name: name.slice(0, 60), instructions: '', files: [], created: Date.now() });
    await load();
    X.setScope({ project: p.id });
    edit(p.id);
  }

  /** The project's settings: name, shared instructions, shared files, delete. */
  function edit(id) {
    const p = byId(id);
    if (!p) return;
    const name = h('input', { class: 'cx-field', value: p.name, 'aria-label': t('cx.proj.name') });
    const instr = h('textarea', { class: 'cx-field cx-field-tall', rows: 6, tp: 'cx.proj.instrPh', 'aria-label': t('cx.proj.instr') });
    instr.value = p.instructions || '';
    const files = h('ul', { class: 'cx-flist' });
    const fileIn = h('input', { type: 'file', multiple: true, hidden: true });
    const paintFiles = () => {
      files.replaceChildren(...(p.files || []).map((f, i) => h('li', {}, ic('file'), h('span', { class: 'cx-flist-n', text: f.name }),
        h('button', { type: 'button', class: 'cx-ib', ta: 'cx.remove', title: t('cx.remove'), on: { click: () => { p.files.splice(i, 1); paintFiles(); } } }, ic('x')))));
      if (!p.files?.length) files.append(h('li', { class: 'cx-sec-empty', tx: 'cx.proj.noFiles' }));
    };
    fileIn.addEventListener('change', async () => {
      for (const f of [...fileIn.files]) {
        try { const text = await X.readText(f); if (text.trim()) { p.files = [...(p.files || []), { name: f.name, text: text.slice(0, 400_000) }]; } } catch { X.toast(t('cx.attach.failed', { name: f.name })); }
      }
      fileIn.value = '';
      paintFiles();
    });
    paintFiles();
    X.dialog({
      title: t('cx.proj.settings'),
      body: [h('label', { class: 'cx-lbl', tx: 'cx.proj.name' }), name, h('label', { class: 'cx-lbl', tx: 'cx.proj.instr' }), instr, h('p', { class: 'cx-help', tx: 'cx.proj.instrHelp' }),
        h('div', { class: 'cx-lbl-row' }, h('span', { class: 'cx-lbl', tx: 'cx.proj.files' }), h('button', { type: 'button', class: 'cx-btn cx-btn-s cx-btn-q', on: { click: () => fileIn.click() } }, ic('clip'), h('span', { tx: 'cx.proj.addFile' }))), files, fileIn],
      actions: [
        { label: t('cx.proj.delete'), danger: true, run: async () => { await removeProject(p); return true; } },
        { label: t('cx.save'), primary: true, run: async () => { p.name = name.value.trim().slice(0, 60) || p.name; p.instructions = instr.value.slice(0, 8000); await store.putProject(p); await load(); X.paintList(); return true; } }
      ]
    });
  }

  async function removeProject(p) {
    if (!(await X.confirmBox(t('cx.proj.deleteTitle'), t('cx.proj.deleteText', { name: p.name }), t('cx.proj.delete')))) return;
    for (const c of X.S.convs.filter((x) => x.projectId === p.id)) { const full = await store.get(c.id); if (full) { full.projectId = null; await store.put(full); } }
    await store.removeProject(p.id);
    if (X.scope.project === p.id) X.setScope({});
    await load();
    await X.reload();
  }

  /** "Move to project" under a chat's menu. */
  function menuItem(c) {
    if (!projects.length && !c.projectId) return null;
    return { label: t('cx.proj.move'), icon: 'folder', run: () => X.menuAt([...projects.filter((p) => p.id !== c.projectId).map((p) => ({ label: p.name, icon: 'folder', run: () => moveTo(c.id, p.id) })),
      c.projectId ? { label: t('cx.proj.noProject'), icon: 'x', run: () => moveTo(c.id, null) } : null].filter(Boolean)) };
  }

  /** The head of the list while a project is open: its name, settings, and leave. */
  function scopeHead(id) {
    const p = byId(id);
    if (!p) return null;
    return h('div', { class: 'cx-scope' }, ic('folder'), h('span', { class: 'cx-scope-n', text: p.name }),
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.proj.settings', title: t('cx.proj.settings'), on: { click: () => edit(p.id) } }, ic('tools')),
      h('button', { type: 'button', class: 'cx-ib', ta: 'cx.proj.leave', title: t('cx.proj.leave'), on: { click: () => X.setScope({}) } }, ic('x')));
  }

  return { el: sec, load, paint, byId, menuItem, scopeHead, moveTo, edit, get list() { return projects; } };
}
