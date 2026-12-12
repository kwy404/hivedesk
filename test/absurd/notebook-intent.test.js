// The chat attach flow of notebook photos: which messages with a photo ask for digital notes, and the answer text.
import { describe, it, expect } from 'vitest';
import { isNotebookRequest, notesAnswer } from '../../ui/absurd/notebook-intent.js';

describe('notebook photo from the chat', () => {
  it('knows a request for notes from a page photo in several languages', () => {
    for (const t of ['passa a limpo', 'transforma essas anotações em notas digitais', 'organiza meu caderno', 'turn my notes into digital notes',
      'digitize my lecture notes', 'pasa a limpio mis apuntes', 'organise mes notes', 'ordne meine Notizen', 'trascrivi i miei appunti', 'ノートを整理して', 'оцифруй конспект']) {
      expect(isNotebookRequest(t), t).toBe(true);
    }
    for (const t of ['what is this?', 'crie uma imagem de um gato', 'deixa de noite', '', 'x'.repeat(500)]) expect(isNotebookRequest(t), t).toBe(false);
  });

  it('answers with the summary first and drops the drawing file links', () => {
    const a = notesAnswer({ summary: 'Derivatives measure change.' }, '# Calculus\n\n![drawing](diagram-1.png)\n\n$f\'(x)$');
    expect(a.startsWith('**Derivatives measure change.**')).toBe(true);
    expect(a).not.toMatch(/diagram-1/);
    expect(a).toMatch(/# Calculus/);
    expect(notesAnswer(null, 'only notes')).toBe('only notes');
  });
});
