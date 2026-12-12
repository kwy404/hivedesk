// @vitest-environment happy-dom
// Wave 14 chat polish: the side editor streams a rewrite into the selection and keeps a version history, long
// documents open by themselves, and projects (folders of chats) are saved, listed, searched and removed on this
// device. Assistant storage is covered in test/agents/agents.test.js.
import { describe, it, expect } from 'vitest';
import { partialRewrite, mergeStream, addVersion, autoOpenWorthy, cleanRewrite, createCanvas } from '../../ui/chat/canvas.js';
import { projectContext, searchSnippet } from '../../ui/chat/projects.js';
import * as store from '../../ui/chat/store.js';

describe('selection rewrite merge', () => {
  it('shows the new part clean while it streams', () => {
    expect(partialRewrite('<think>plan', 'velho')).toBe('');
    expect(partialRewrite('<think>a</think>Novo te', 'velho')).toBe('Novo te');
    expect(partialRewrite('```md\nNovo', 'velho')).toBe('Novo');
    expect(partialRewrite('"Novo', 'velho')).toBe('Novo');
    expect(partialRewrite('Novo <pa', 'velho')).toBe('Novo ');
    expect(partialRewrite('Novo', ' velho')).toBe(' Novo');
    // a part that is code keeps its fence
    expect(partialRewrite('```js\nx', '```js\ny\n```')).toBe('```js\nx');
  });
  it('splices the streamed part into the whole text and tells where it ends', () => {
    const full = 'Um. Dois. Tres.';
    const m = mergeStream(full, 4, 9, 'DO', 'Dois.');
    expect(m.text).toBe('Um. DO Tres.');
    expect(m.selEnd).toBe(6);
    const end = mergeStream(full, 4, 9, 'DOIS.', 'Dois.');
    expect(end.text).toBe('Um. DOIS. Tres.');
    expect(cleanRewrite('DOIS.', 'Dois.')).toBe('DOIS.');
  });
  it('streams into the editor selection and keeps versions to go back to', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const seen = [];
    const backend = { chat: async (o) => { for (const p of ['SEG', 'UNDA ', 'FRASE.']) { o.onToken(p); await new Promise((r) => setTimeout(r, 20)); seen.push(cv.text); } return { text: 'SEGUNDA FRASE.' }; } };
    const msg = { role: 'assistant', content: 'Primeira frase. Segunda frase. Terceira.' };
    const cv = createCanvas({ host, toast: () => {}, onSave: () => {}, backend });
    cv.open({ text: msg.content, title: 'Texto', msg });
    expect(cv.versions.length).toBe(1);
    cv.area.setSelectionRange(16, 30);
    await cv.rewrite('maiusculas');
    expect(cv.text).toBe('Primeira frase. SEGUNDA FRASE. Terceira.');
    expect(seen.some((s) => s.startsWith('Primeira frase. SEG') && s.endsWith('Terceira.'))).toBe(true);
    expect(cv.versions.map((v) => v.label).at(-1)).toBe('maiusculas');
    cv.restore(0);
    expect(cv.text).toBe(msg.content);
    // opening the same answer again keeps its history
    cv.close();
    cv.open({ text: msg.content, title: 'Texto', msg });
    expect(cv.versions.length).toBeGreaterThanOrEqual(3);
  });
  it('a failed rewrite leaves the text as it was', async () => {
    const host = document.createElement('div');
    const cv = createCanvas({ host, toast: () => {}, onSave: () => {}, backend: { chat: async (o) => { o.onToken('meio'); throw new Error('x'); } } });
    cv.open({ text: 'abc def' });
    cv.area.setSelectionRange(0, 3);
    await cv.rewrite('mude');
    expect(cv.text).toBe('abc def');
  });
});

describe('version history', () => {
  it('skips a repeat, keeps the original first and caps the length', () => {
    let v = addVersion([], 'a', 'Original', 3, 1);
    v = addVersion(v, 'a', 'Edit', 3, 2);
    expect(v.length).toBe(1);
    for (const x of ['b', 'c', 'd']) v = addVersion(v, x, 'Edit', 3);
    expect(v.map((x) => x.text)).toEqual(['a', 'c', 'd']);
  });
  it('opens long documents and long code by itself, not short answers', () => {
    expect(autoOpenWorthy('curto')).toBe(false);
    expect(autoOpenWorthy('x'.repeat(4000))).toBe(true);
    expect(autoOpenWorthy(`\`\`\`js\n${'a'.repeat(1600)}\`\`\``)).toBe(true);
    expect(autoOpenWorthy(`# A\n${'t'.repeat(500)}\n## B\n${'t'.repeat(500)}\n## C\n${'t'.repeat(500)}\n## D\n${'t'.repeat(500)}`)).toBe(true);
  });
});

describe('project storage', () => {
  it('saves, lists newest first, updates and removes projects', async () => {
    const a = await store.putProject({ id: store.newId('p'), name: 'Tese', instructions: 'ABNT', files: [{ name: 'cap1.md', text: 'Capitulo um' }] });
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.putProject({ id: store.newId('p'), name: 'Padaria', instructions: '', files: [] });
    let all = await store.listProjects();
    expect(all.map((p) => p.id).slice(0, 2)).toEqual([b.id, a.id]);
    a.name = 'Tese final';
    await store.putProject(a);
    all = await store.listProjects();
    expect(all.find((p) => p.id === a.id).name).toBe('Tese final');
    expect(projectContext(all.find((p) => p.id === a.id))).toContain('<file name="cap1.md">');
    await store.removeProject(a.id);
    await store.removeProject(b.id);
    all = await store.listProjects();
    expect(all.some((p) => p.id === a.id || p.id === b.id)).toBe(false);
  });
  it('a chat keeps its project and search finds words inside the messages', async () => {
    const c = { id: store.newId('c'), title: 'Bolo', projectId: 'p1', created: Date.now(), updated: Date.now(), messages: [{ id: 'm1', role: 'user', content: 'Receita de pão de queijo' }] };
    await store.put(c);
    const got = await store.get(c.id);
    expect(got.projectId).toBe('p1');
    expect(store.search([got], 'PAO queijo').length).toBe(1);
    expect(store.search([got], 'pizza').length).toBe(0);
    expect(searchSnippet(got, 'queijo')).toContain('p\u00e3o de queijo');
    expect(searchSnippet(got, 'bolo')).toBeNull();
    await store.remove(c.id);
  });
});
