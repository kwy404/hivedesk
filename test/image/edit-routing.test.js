// Chat routing of whole picture edits: "edit this picture: ..." is always an edit, the new verbs (corrige,
// envelhece) count as follow-up edits, questions do not, and the edit chain walks the parents for the history.
import { describe, it, expect } from 'vitest';
import { isEditRequest, detectEdit, editChain } from '../../ui/imagine/logic.js';

describe('edit routing in the chat', () => {
  it('takes an explicit edit request in several languages', () => {
    for (const t of ['edita essa imagem: deixa de noite', 'Edite esta foto e poe neve', 'edit this picture: make it anime', 'please edit the photo to fix the light',
      'modifica esta imagen: pon nieve', 'modifie cette image : mets de la neige', 'bearbeite dieses Bild: mach es nachts', 'modifica questa immagine: metti la neve',
      'この画像を編集して：夜にして', 'отредактируй эту картинку: сделай ночь']) {
      expect(isEditRequest(t), t).toBe(true);
    }
    for (const t of ['crie uma imagem de um gato', 'o que tem nessa imagem?', '', 'edita o texto']) expect(isEditRequest(t), t).toBe(false);
  });

  it('counts the whole picture verbs as follow-up edits and never a question', () => {
    expect(detectEdit('corrige a luz')).toBe(true);
    expect(detectEdit('envelhece 20 anos')).toBe(true);
    expect(detectEdit('poe neve')).toBe(true);
    expect(detectEdit('fix the lighting')).toBe(true);
    expect(detectEdit('corrige a luz?')).toBe(false);
  });

  it('walks the chain of edits back to the first picture', async () => {
    const db = { c: { prompt: 'p', parent: 'b', words: 'poe neve' }, b: { prompt: 'p', parent: 'a', words: 'deixa de noite' }, a: { prompt: 'a street' } };
    const chain = await editChain('c', async (id) => db[id] || null);
    expect(chain.map((x) => x.id)).toEqual(['c', 'b', 'a']);
    expect(chain[0].words).toBe('poe neve');
    const loop = { x: { parent: 'y' }, y: { parent: 'x' } };
    expect((await editChain('x', async (id) => loop[id])).map((x) => x.id)).toEqual(['x', 'y']);
    expect(await editChain('gone', async () => { throw new Error('404'); })).toEqual([]);
  });
});
