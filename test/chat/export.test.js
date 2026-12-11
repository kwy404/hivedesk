// Answer to file content (ui/chat/export.js).
import { describe, it, expect } from 'vitest';
import { tablesOf, slidesOf, cardsOf, contentFor, formatsFor } from '../../ui/chat/export.js';

const TABLE = 'Gastos:\n\n| Item | Valor |\n|---|---:|\n| Aluguel | 1.200,50 |\n| **Luz** | 150 |\n';
const SLIDES = '## Slide 1: Fotossintese\n- O que e\n- Por que importa\nNotes: abrir com uma pergunta\n\n## Slide 2: Etapas\n1. Fase clara\n2. Fase escura\n';

describe('answer to file content', () => {
  it('reads tables with numbers', () => {
    const [t] = tablesOf(TABLE);
    expect(t.columns).toEqual(['Item', 'Valor']);
    expect(t.rows).toEqual([['Aluguel', 1200.5], ['Luz', 150]]);
  });
  it('builds xlsx sheets and csv', () => {
    expect(contentFor('xlsx', TABLE, 'Gastos').sheets[0]).toMatchObject({ name: 'Gastos', columns: ['Item', 'Valor'] });
    expect(contentFor('csv', TABLE)).toBe('Item,Valor\nAluguel,1200.5\nLuz,150\n');
    expect(contentFor('pdf', TABLE)).toBe(TABLE);
  });
  it('reads slides with notes', () => {
    const s = slidesOf(SLIDES);
    expect(s).toHaveLength(2);
    expect(s[0]).toEqual({ title: 'Fotossintese', bullets: ['O que e', 'Por que importa'], notes: 'abrir com uma pergunta' });
    expect(s[1].bullets).toEqual(['Fase clara', 'Fase escura']);
    expect(contentFor('pptx', SLIDES, 'Aula').slides).toHaveLength(2);
    expect(slidesOf('- a\n- b', 'T')[0]).toEqual({ title: 'T', bullets: ['a', 'b'], notes: '' });
  });
  it('reads flashcards', () => {
    expect(cardsOf('| Frente | Verso |\n|---|---|\n| H2O | agua |')).toEqual([['H2O', 'agua']]);
  });
  it('offers the formats that fit', () => {
    expect(formatsFor('texto')).toEqual(['pdf', 'docx', 'md', 'txt']);
    expect(formatsFor(TABLE)).toContain('xlsx');
    expect(formatsFor(SLIDES, 'slides')).toContain('pptx');
  });
});
