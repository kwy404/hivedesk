// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { assist, topState, glowOf, ribbonOrb, liteGlow } from '../../ui/js/siri.js';

describe('assistant glow', () => {
  it('maps voice states to the three glow states', () => {
    expect(glowOf('hearing')).toBe('listening');
    expect(glowOf('dormant')).toBe('');
    expect(glowOf('talking')).toBe('speaking');
    expect(glowOf('thinking')).toBe('thinking');
    expect(glowOf('off')).toBe('');
  });
  it('shows the strongest state of all sources and goes away when none is on', () => {
    expect(assist('chat', 'thinking')).toBe('thinking');
    expect(document.documentElement.dataset.assist).toBe('thinking');
    expect(document.querySelector('.hd-edge')).toBeTruthy();
    expect(assist('voice', 'speaking')).toBe('speaking');
    expect(assist('voice', null)).toBe('thinking');
    expect(assist('chat', null)).toBe('');
    expect(document.documentElement.dataset.assist).toBeUndefined();
    expect(topState(new Map([['a', 'listening'], ['b', 'thinking']]))).toBe('listening');
  });
  it('builds a ribbon orb that takes states', () => {
    const o = ribbonOrb({ size: 40 });
    expect(o.querySelectorAll('.hd-orb-in i').length).toBe(4);
    o.setState('talking');
    expect(o.dataset.state).toBe('speaking');
    o.setState('idle');
    expect(o.dataset.state).toBe('idle');
  });
  it('uses the light version on weak hardware', () => {
    expect(liteGlow({ navigator: { deviceMemory: 2 }, document: { documentElement: { dataset: {} } } })).toBe(true);
    expect(liteGlow({ navigator: { deviceMemory: 8, hardwareConcurrency: 8 }, document: { documentElement: { dataset: {} } } })).toBe(false);
  });
});
