// The owner's libraries as options of the dev crew (src/stacks/owner.js): used when named, offered beside the
// official choice when they fit, never forced; Raiko.js as a scaffold recipe.
import { describe, it, expect } from 'vitest';
import { ownerOptions, ownerNotes, OWNER_LIBS } from '../../src/stacks/owner.js';
import { detectFromText, detectFromFiles } from '../../src/stacks/detect.js';
import { recipeOf } from '../../src/stacks/recipes.js';

const ids = (r) => ({ named: r.named.map((l) => l.id), offered: r.offered.map((l) => l.id) });

describe('owner libraries as project options', () => {
  it('every option names its official alternative, a pinned version and how to use it', () => {
    for (const l of OWNER_LIBS) {
      expect(l.official.length, l.id).toBeGreaterThan(5);
      expect(l.how.length, l.id).toBeGreaterThan(30);
      for (const p of l.packages) expect(p, l.id).toMatch(/^[@a-z0-9./-]+@\d+\.\d+\.\d+$/);
    }
  });

  it('uses what the request names', () => {
    expect(ids(ownerOptions({ text: 'Faz uma landing com Monsoon e Voodoo.js' })).named).toEqual(['monsooncss', 'voodoojs']);
    expect(ids(ownerOptions({ text: 'API em Express com envyak e kastor', recipe: 'express' })).named).toEqual(['kastor', 'envyak']);
  });

  it('offers only what fits the stack, the official choice stays the default', () => {
    expect(ids(ownerOptions({ text: 'site em html puro sem build com banner de cookies LGPD' })).offered).toEqual(['monsooncss', 'voodoojs', 'cookieowl']);
    // a React project does not get the plain HTML CSS offered
    expect(ids(ownerOptions({ text: 'app React sem build', recipe: 'react-vite' })).offered).toEqual([]);
    expect(ids(ownerOptions({ text: 'backend Express com variaveis de ambiente e retries resilientes', recipe: 'express' })).offered).toEqual(['envyak', 'chaos-gremlin']);
    expect(ids(ownerOptions({ text: 'migrar meu projeto Vue 2 para Vue 3', recipe: 'vue' })).offered).toEqual(['vueleap']);
    expect(ids(ownerOptions({ text: 'um blog bonito' }))).toEqual({ named: [], offered: [] });
    const notes = ownerNotes(ownerOptions({ text: 'site offline instalavel' }));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/official choice stays the default/);
    expect(notes[0]).toMatch(/vite-plugin-pwa/);
  });

  it('Raiko.js is a recipe scaffolded with create-raiko into app/', () => {
    expect(detectFromText('cria um app full-stack com Raiko.js').recipe).toBe('raiko');
    const r = recipeOf('raiko');
    expect(r.scaffold((eco, name) => (name === 'create-raiko' ? '1.0.4' : 'x'))).toEqual(['npx --yes create-raiko@1.0.4 app --yes --no-git --pm npm']);
    expect(r.verify).toEqual(['npm --prefix app run build']);
    expect(detectFromFiles(['app/package.json'], () => '{"dependencies":{"raiko.js":"1.0.5"}}').recipe).toBe('raiko');
  });
});
