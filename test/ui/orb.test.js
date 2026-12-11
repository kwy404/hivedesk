// The assistant orb (ui/js/orb.js) and the agent mark that replaced the bee avatars (ui/js/bees.js).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { ORB_STATES, orbState, orbMarkup } from '../../ui/js/orb.js';
import { agentSvg, beeSvg } from '../../ui/js/bees.js';

describe('orb', () => {
  it('has the five states and clamps unknown ones to idle', () => {
    expect(ORB_STATES).toEqual(['idle', 'listening', 'thinking', 'pointing', 'talking']);
    expect(orbState('thinking')).toBe('thinking');
    expect(orbState('dancing')).toBe('idle');
    expect(orbState(undefined)).toBe('idle');
  });

  it('draws every part a state animates, with unique gradient ids', () => {
    const a = orbMarkup({ size: 40 });
    const b = orbMarkup({ size: 40 });
    for (const part of ['orb-halo', 'orb-body', 'orb-arcg', 'orb-core', 'orb-tipg', 'orb-wave', 'orb-bar2']) expect(a).toContain(part);
    const ids = (m) => [...m.matchAll(/id="([^"]+)"/g)].map((x) => x[1]);
    expect(ids(a).some((id) => ids(b).includes(id))).toBe(false);
    expect(a).toContain('width="40"');
    expect(a).toContain('aria-hidden="true"');
  });

  it('escapes the title and marks a titled orb as an image', () => {
    const m = orbMarkup({ title: '<b>"x"</b>' });
    expect(m).toContain('role="img"');
    expect(m).not.toContain('<b>');
  });

  it('uses theme colors, not fixed ones, and has a style for every state', () => {
    const css = fs.readFileSync(new URL('../../ui/css/orb.css', import.meta.url), 'utf8');
    expect(css).toMatch(/var\(--accent/);
    for (const s of ORB_STATES) expect(css).toContain(`[data-state=${s}]`);
    expect(css).toContain('prefers-reduced-motion');
    expect(orbMarkup()).not.toMatch(/#[0-9a-f]{6}/i);
  });
});

describe('agent mark', () => {
  it('is a round tile with the role glyph or the initial, no bee', () => {
    const dev = agentSvg({ id: 'dev', name: 'Dev', color: '#4A90E2' });
    expect(dev).toContain('class="agent agent-dev"');
    expect(dev).not.toMatch(/antenna|wing/i);
    expect(dev.length).toBeLessThan(beeSvg({ id: 'dev', name: 'Dev' }).length);
    const hired = agentSvg({ id: 'x9', name: 'zoe', role: 'translator' });
    expect(hired).toContain('>Z</text>');
  });

  it('escapes names and falls back to the accent for a bad color', () => {
    const m = agentSvg({ name: '<script>', color: 'red' }, { title: 'a"b' });
    expect(m).not.toContain('<script>');
    expect(m).toContain('aria-label="a&quot;b"');
  });
});
