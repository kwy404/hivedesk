import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { TEMPLATES, getTemplate, licenseOf, LAYOUT_SOURCES, PALETTES } from '../../src/files/templates/index.js';
import { CATEGORIES } from '../../src/files/template.js';
import { templatePdf, templatePreview } from '../../src/files/template.js';
import { checkPdf } from './validate.js';

const LICENSES = fs.readFileSync(path.join(import.meta.dirname, '../../TEMPLATES-LICENSES'), 'utf8');

describe('bundled template collection', () => {
  it('has unique ids, known categories, palettes and sources, and covers every category', () => {
    const ids = new Set();
    for (const t of TEMPLATES) {
      expect(ids.has(t.id)).toBe(false);
      ids.add(t.id);
      expect(CATEGORIES).toContain(t.category);
      expect(PALETTES[t.palette]).toBeTruthy();
      expect(LAYOUT_SOURCES[t.source]).toBeTruthy();
      expect(t.name.length).toBeGreaterThan(2);
      expect(t.sample).toBeTruthy();
    }
    for (const c of CATEGORIES) expect(TEMPLATES.some((t) => t.category === c)).toBe(true);
    expect(getTemplate('report-navy').name).toBe('Navy Report');
    expect(getTemplate('nope')).toBe(null);
  });
  it('records every template, layout source and palette source in TEMPLATES-LICENSES', () => {
    for (const t of TEMPLATES) {
      expect(LICENSES).toContain(t.id);
      const { layout, palette } = licenseOf(t);
      if (layout.url) expect(LICENSES).toContain(layout.url);
      if (palette.url) expect(LICENSES).toContain(palette.url);
    }
  });
});

describe('every bundled template renders to a valid PDF', () => {
  for (const t of TEMPLATES) {
    it(t.id, async () => {
      const r = templatePdf(t, t.sample);
      const pdf = await checkPdf(r.bytes);
      expect(pdf.pages).toBe(r.pages);
      expect(r.notes).toEqual([]);
      const title = typeof t.sample === 'string' ? /^# (.+)$/m.exec(t.sample)[1] : t.sample.title || /^# (.+)$/m.exec(t.sample.markdown)?.[1];
      if (title && !['abnt-tcc', 'abnt-artigo', 'ieee-conference', 'ams-article'].includes(t.id)) expect(pdf.text.replace(/\s+/g, ' ').toLowerCase()).toContain(title.split(' ')[0].toLowerCase());
      const p = templatePreview(t, t.sample);
      expect(p.svgs[0]).toMatch(/^<svg[\s\S]*<\/svg>$/);
    });
  }
});
