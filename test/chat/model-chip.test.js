// @vitest-environment happy-dom
// The model chip of the composer (ui/chat/model-chip.js) and the one icon system of the chat (ui/chat/icons.js):
// a short readable model name, the installed models from the engine, a switch on click, and chat icons drawn
// from the glyphfox set at 1.5 px in the text color.
import { describe, it, expect } from 'vitest';
import { shortModelName, installedEntries, createModelChip } from '../../ui/chat/model-chip.js';
import { ic, SHARED } from '../../ui/chat/icons.js';
import { GLYPHS } from '../../ui/js/icons.js';

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('shortModelName', () => {
  it('turns file and catalog names into a short label', () => {
    expect(shortModelName('qwen2.5-3b-instruct-q4_k_m.gguf')).toBe('qwen2.5 3b');
    expect(shortModelName('/models/Llama-3.2-1B-Instruct-Q8_0.gguf')).toBe('Llama 3.2 1B');
    expect(shortModelName('Qwen 2.5 7B (Q4_K_M)')).toBe('Qwen 2.5 7B');
    expect(shortModelName('')).toBe('');
    expect(shortModelName('x'.repeat(60)).length).toBe(28);
  });
});

describe('installedEntries', () => {
  it('names the installed models from the catalog and marks the current one', () => {
    const e = installedEntries({ installed: ['qwen-3b:Q4_K_M', 'qwen-3b:Q4_K_M', 'gemma-2b:Q8_0'], current: 'gemma-2b:Q8_0' }, { models: [{ id: 'qwen-3b', name: 'Qwen 3B' }] });
    expect(e).toEqual([{ id: 'qwen-3b:Q4_K_M', name: 'Qwen 3B (Q4_K_M)', on: false }, { id: 'gemma-2b:Q8_0', name: 'gemma 2b (Q8_0)', on: true }]);
    expect(installedEntries(null, null)).toEqual([]);
  });
});

describe('createModelChip', () => {
  it('is absent without the engine backend', () => {
    expect(createModelChip({ backend: { kind: 'android-local', status: async () => ({}) } }).el).toBe(null);
  });
  it('shows the model, lists the installed ones and switches', async () => {
    const calls = [];
    const backend = {
      kind: 'engine',
      status: async () => ({ ready: true, model: 'qwen2.5-3b-instruct-q4_k_m.gguf' }),
      command: async (type, data) => {
        calls.push([type, data]);
        if (type === 'models.analyze') return { installed: ['a:Q4_K_M', 'b:Q4_K_M'], current: 'a:Q4_K_M' };
        if (type === 'models.catalog') return { models: [{ id: 'a', name: 'Model A' }, { id: 'b', name: 'Model B' }] };
        return { id: data.id, installed: true };
      },
    };
    let box = null;
    const chip = createModelChip({ backend, popup: (_a, content) => { box = content; document.body.append(content); }, close: () => box?.remove(), manage: () => calls.push(['manage']) });
    document.body.append(chip.el);
    await wait(5);
    expect(chip.el.textContent).toContain('qwen2.5 3b');
    chip.el.click();
    await wait(5);
    const items = [...box.querySelectorAll('[role=menuitemradio]')];
    expect(items.map((b) => b.textContent)).toEqual(['Model A (Q4_K_M)', 'Model B (Q4_K_M)']);
    expect(items[0].getAttribute('aria-checked')).toBe('true');
    items[1].click();
    await wait(5);
    expect(calls.find((c) => c[0] === 'models.switch')).toEqual(['models.switch', { id: 'b:Q4_K_M' }]);
  });
});

describe('chat icons', () => {
  it('draw the shared names from glyphfox as 1.5 px lines in the text color', () => {
    for (const name of SHARED) {
      expect(GLYPHS[name], name).toBeTruthy();
      const s = ic(name);
      const ref = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      ref.innerHTML = GLYPHS[name];
      expect(s.innerHTML).toBe(ref.innerHTML);
      expect(s.getAttribute('stroke')).toBe('currentColor');
      expect(s.getAttribute('stroke-width')).toBe('1.5');
      expect(s.getAttribute('fill')).toBe('none');
    }
  });
});
