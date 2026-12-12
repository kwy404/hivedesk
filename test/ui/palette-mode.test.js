// Ctrl K in Chat mode: only entries that make sense without the developer desk.
import { describe, it, expect } from 'vitest';
import { forMode, switchEntry } from '../../ui/js/palette-mode.js';

const list = [
  { label: 'Open the terminal' },
  { label: 'Language', chat: true },
  { label: 'Appearance', chat: true, chatOnly: true },
  { label: 'Chat with Ana' },
  null,
];

describe('palette entries per mode', () => {
  it('keeps only chat safe entries in Chat mode', () => {
    expect(forMode(list, 'chat').map((c) => c.label)).toEqual(['Language', 'Appearance']);
  });

  it('keeps every developer entry in Dev mode and drops chat only ones', () => {
    expect(forMode(list, 'dev').map((c) => c.label)).toEqual(['Open the terminal', 'Language', 'Chat with Ana']);
  });

  it('offers the other mode and switches to it', () => {
    const seen = [];
    const t = (k) => k;
    const toDev = switchEntry('chat', t, (m) => seen.push(m));
    expect(toDev.label).toBe('pal.toDev');
    expect(toDev.chat).toBe(true);
    toDev.run();
    const toChat = switchEntry('dev', t, (m) => seen.push(m));
    expect(toChat.label).toBe('pal.toChat');
    toChat.run();
    expect(seen).toEqual(['dev', 'chat']);
  });
});
