// @vitest-environment happy-dom
// First-run tips of the chat (ui/chat/tips.js): three tips, "Got it" hides them for good, close hides them
// for the session, and the phone gets the menu tip instead of the keyboard shortcut.
import { describe, it, expect, beforeEach } from 'vitest';
import { tipsCard, tipsWanted, tipKeys, resetTipsSession, TIPS_KEY } from '../../ui/chat/tips.js';

const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

describe('chat tips', () => {
  beforeEach(() => resetTipsSession());
  it('shows three tips and hides them for good with Got it', () => {
    const storage = memory();
    const card = tipsCard({ storage });
    document.body.append(card);
    expect(card.querySelectorAll('.cx-tip')).toHaveLength(3);
    card.querySelector('.cx-tips-ok').click();
    expect(card.isConnected).toBe(false);
    expect(storage.getItem(TIPS_KEY)).toBe('done');
    expect(tipsCard({ storage })).toBe(null);
  });
  it('close hides them for this session only', () => {
    const storage = memory();
    const card = tipsCard({ storage });
    card.querySelector('.cx-tips-x').click();
    expect(tipsWanted(storage)).toBe(false);
    expect(storage.getItem(TIPS_KEY)).toBe(null);
    resetTipsSession();
    expect(tipsWanted(storage)).toBe(true);
  });
  it('gives the phone the menu tip instead of the shortcut', () => {
    expect(tipKeys('mobile')).toEqual(['side', 'attach', 'effort']);
    expect(tipKeys('desktop')).toEqual(['palette', 'attach', 'effort']);
  });
});
