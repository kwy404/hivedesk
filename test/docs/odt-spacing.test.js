import { describe, it, expect } from 'vitest';
import { writeOdt, readOdt } from '../../src/docs/odf.js';
import { openPackage } from '../../src/docs/pkg.js';

describe('ODT keeps line spacing and the first line indent', () => {
  it('writes fo:line-height and fo:text-indent and reads them back', async () => {
    const model = { kind: 'doc', title: 'TCC', blocks: [
      { t: 'p', line: 1.5, indent: 1.25, align: 'justify', runs: [{ text: 'Paragrafo ABNT com recuo.' }] },
      { t: 'p', runs: [{ text: 'Normal.' }] },
      { t: 'p', line: 2, runs: [{ text: 'Duplo.' }] }
    ] };
    const bytes = await writeOdt(model);
    const content = (await openPackage(bytes)).text('content.xml');
    expect(content).toContain('fo:line-height="150%"');
    expect(content).toContain('fo:text-indent="1.25cm"');
    const back = await readOdt(bytes);
    const ps = back.blocks.filter((b) => b.t === 'p');
    expect(ps[0]).toMatchObject({ line: 1.5, indent: 1.25, align: 'justify' });
    expect(ps[1].line).toBe(undefined);
    expect(ps[2].line).toBe(2);
  });
});
