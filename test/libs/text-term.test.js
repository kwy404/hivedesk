// Titles cut without breaking emoji (graphemely, or Intl.Segmenter without it) and the CLI's color choice
// (ttyhawk, or the plain rule without it).
import { describe, it, expect, afterEach } from 'vitest';
import { cutTitle } from '../../src/libs/text.js';
import { colorLevel, plainColorLevel } from '../../src/libs/term.js';
import { _setImporter, loadLib, libsStatus } from '../../src/libs/index.js';

afterEach(() => _setImporter(null));

const FAMILY = '\u{1F468}‍\u{1F469}‍\u{1F467}';
const FLAG = '\u{1F1E7}\u{1F1F7}';

for (const mode of ['graphemely', 'fallback']) {
  describe(`cutTitle (${mode})`, () => {
    const setup = async () => {
      if (mode === 'fallback') _setImporter(async () => { throw new Error('not installed'); });
      else _setImporter(null);
      await loadLib('@kwy404/graphemely');
    };
    it('never splits an emoji, a flag or a combining accent', async () => {
      await setup();
      const s = `Viagem ${FAMILY}${FLAG} café com amigos`;
      const cut = cutTitle(s, 9);
      expect(cut).toBe(`Viagem ${FAMILY}…`);
      expect(cut.isWellFormed()).toBe(true);
      expect(cutTitle(`ab${FLAG}`, 3)).toBe(`ab${FLAG}`);
      expect(cutTitle('café au lait', 5)).toBe('café…');
    });
    it('keeps short text, collapses whitespace and respects tiny limits', async () => {
      await setup();
      expect(cutTitle('  Plano  de\nestudos ', 80)).toBe('Plano de estudos');
      expect(cutTitle(null, 5)).toBe('');
      expect(cutTitle('abcdef', 1)).toHaveLength(1);
      expect(cutTitle('abcdef', 4, { ellipsis: '...' })).toBe('a...');
    });
  });
}

describe('terminal colors', () => {
  const tty = { isTTY: true };
  it('ttyhawk follows NO_COLOR, FORCE_COLOR, TERM=dumb and pipes', async () => {
    expect(await colorLevel(tty, { env: { TERM: 'xterm-256color' } })).toBeGreaterThanOrEqual(2);
    expect(await colorLevel(tty, { env: { TERM: 'xterm-256color', NO_COLOR: '1' } })).toBe(0);
    expect(await colorLevel({ isTTY: false }, { env: { TERM: 'xterm-256color' } })).toBe(0);
    expect(await colorLevel(tty, { env: { TERM: 'dumb' } })).toBe(0);
    expect(await colorLevel({ isTTY: false }, { env: { FORCE_COLOR: '3' } })).toBe(3);
    expect((await libsStatus()).libs.find((l) => l.name === 'ttyhawk').uses).toBeGreaterThan(0);
  });
  it('the fallback rule without ttyhawk', async () => {
    _setImporter(async () => { throw new Error('not installed'); });
    expect(await colorLevel(tty, { env: { TERM: 'xterm' } })).toBe(1);
    expect(await colorLevel(tty, { env: { NO_COLOR: '1' } })).toBe(0);
    expect(plainColorLevel({ isTTY: false }, { FORCE_COLOR: '1' })).toBe(1);
    expect(plainColorLevel(tty, { TERM: 'dumb' })).toBe(0);
  });
});
