import { describe as group, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { designFromDescription, normalizeTemplate, colorWords } from '../../src/files/describe.js';
import { templatePdf } from '../../src/files/template.js';
import filesPlugin from '../../src/files/plugin.js';

let home;
afterEach(() => { if (home) fs.rmSync(home, { recursive: true, force: true }); home = null; });

group('design from a description', () => {
  it('reads colors in order, the specific name first', () => {
    expect(colorWords('azul marinho com detalhes dourados').map((c) => c.name)).toEqual(['navy', 'gold']);
    expect(colorWords('Bordeaux et or').map((c) => c.name)).toEqual(['burgundy', 'gold']);
  });
  it('turns Portuguese words into a template', () => {
    const { template: t, understood } = designFromDescription('Um relatório elegante azul marinho com detalhes dourados, fonte serifada, capa cheia, cabeçalho com o título e rodapé com número de página');
    expect(understood).toEqual(expect.arrayContaining(['color:navy', 'accent:gold', 'font:serif', 'mood:elegant', 'cover:full', 'header:title', 'footer:right']));
    expect(t.tokens.colors).toMatchObject({ primary: '#1f2f4f', accent: '#b8902f' });
    expect(t.tokens.fonts).toEqual({ heading: 'Times', body: 'Times' });
    expect(t.layout).toMatchObject({ cover: 'full', headings: 'rule', header: { left: '{title}' }, footer: { right: '{page} {n} {of} {total}' } });
    const pdf = templatePdf(t, '# Teste\n\nTexto.');
    expect(Buffer.from(pdf.bytes).toString('latin1').startsWith('%PDF-')).toBe(true);
    expect(pdf.pages).toBe(2);
  });
  it('turns English words into another template and other languages work too', () => {
    const { template: t, understood } = designFromDescription('minimal green, sans serif, no cover, centered page numbers, two columns');
    expect(understood).toEqual(expect.arrayContaining(['color:green', 'font:sans', 'mood:minimal', 'cover:none', 'footer:center', 'columns:2']));
    expect(t.layout).toMatchObject({ cover: 'none', columns: 2, footer: { center: '{page} {n} {of} {total}' } });
    expect(designFromDescription('un CV moderne bleu').template.from).toBe('resume-navy');
    expect(designFromDescription('eine Rechnung in Grau').understood).toContain('color:gray');
    expect(() => designFromDescription('  ')).toThrow(/describe/);
  });
  it('checks what a person saves', () => {
    const t = normalizeTemplate({ name: 'X', tokens: { colors: { primary: 'red; evil', accent: '#ABCDEF' }, scale: { base: 99 }, fonts: { heading: 'Comic' } }, layout: { cover: 'weird', header: { left: '{title}', bad: 'x' }, footer: null } });
    expect(t.tokens.colors.accent).toBe('#abcdef');
    expect(t.tokens.colors.primary).toBe('#1f3a5f');
    expect(t.tokens.scale.base).toBe(14);
    expect(t.tokens.fonts.heading).toBe('Helvetica');
    expect(t.layout).toMatchObject({ cover: 'none', header: { left: '{title}' }, footer: null });
    expect(t.layout.header.bad).toBeUndefined();
    expect(() => normalizeTemplate({})).toThrow(/name/);
  });
});

group('files.template commands', () => {
  it('designs, saves, makes a PDF with the saved template and removes it', async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-design-'));
    const cmds = new Map();
    filesPlugin({ server: { command: (n, fn) => cmds.set(n, fn), route() {} }, config: { home } });
    const run = (n, d) => cmds.get(n)(d);
    const d = await run('files.template.design', { description: 'relatorio vinho e dourado, elegante, capa' });
    expect(d.template.tokens.colors.primary).toBe('#6d1a2a');
    expect(d.preview.url).toMatch(/^\/api\/files\/file\?id=/);
    const s = await run('files.template.save', { template: { ...d.template, name: 'Meu modelo' } });
    expect(s.template.id).toMatch(/^my-meu-modelo-/);
    expect((await run('files.template.mine')).templates).toHaveLength(1);
    const f = await run('files.make', { format: 'pdf', template: s.template.id, content: '# Relatorio\n\n## Parte\n\nTexto.' });
    expect(f).toMatchObject({ name: 'relatorio.pdf', pages: 2 });
    const bytes = fs.readFileSync(path.join(home, 'files', f.id, f.name)).toString('latin1');
    expect(bytes).toMatch(/\/BaseFont \/Times/);
    expect((await run('files.template.remove', { id: s.template.id })).removed).toBe(1);
    await expect(run('files.make', { format: 'pdf', template: s.template.id, content: 'x' })).rejects.toMatchObject({ code: 'not_found' });
    const plain = await run('files.make', { format: 'pdf', content: '# Plain' });
    expect(plain.name).toBe('hivedesk.pdf');
  });
});
