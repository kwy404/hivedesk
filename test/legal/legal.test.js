// The terms and privacy acceptance: stored per home folder, a new version asks again, only the local person.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import legalPlugin, { createLegal, LEGAL_VERSION } from '../../src/legal/plugin.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hd-legal-'));

function fakeServer() {
  const cmds = new Map();
  return { cmds, command(type, fn, o) { cmds.set(type, { fn, o }); } };
}

describe('legal acceptance', () => {
  it('starts as needed, and accepting stores version, time and how', () => {
    const home = tmp();
    const l = createLegal({ home, now: () => Date.UTC(2026, 11, 12, 9) });
    expect(l.state()).toEqual({ version: LEGAL_VERSION, accepted: null, needed: true });
    const s = l.accept({ via: 'first-run' });
    expect(s.needed).toBe(false);
    expect(s.accepted).toEqual({ version: LEGAL_VERSION, at: '2026-12-12T09:00:00.000Z', via: 'first-run' });
    expect(JSON.parse(fs.readFileSync(path.join(home, 'legal.json'), 'utf8')).via).toBe('first-run');
  });

  it('remembers the acceptance after a restart', () => {
    const home = tmp();
    createLegal({ home }).accept({ via: 'settings' });
    expect(createLegal({ home }).state().needed).toBe(false);
  });

  it('asks again when the stored version is older', () => {
    const home = tmp();
    fs.writeFileSync(path.join(home, 'legal.json'), JSON.stringify({ version: '2020-01-01', at: 'x', via: 'settings' }));
    const s = createLegal({ home }).state();
    expect(s.needed).toBe(true);
    expect(s.accepted.version).toBe('2020-01-01');
  });

  it('refuses an acceptance of other texts, and unknown ways become settings', () => {
    const l = createLegal({ home: tmp() });
    expect(() => l.accept({ version: '1999-01-01' })).toThrow(/not the current terms/);
    expect(l.accept({ via: 'whatever' }).accepted.via).toBe('settings');
  });

  it('a broken file counts as not accepted', () => {
    const home = tmp();
    fs.writeFileSync(path.join(home, 'legal.json'), '{nope');
    expect(createLegal({ home }).state().needed).toBe(true);
  });

  it('the commands are local, live and closed to peers', () => {
    const server = fakeServer();
    const frames = [];
    legalPlugin({ bus: { live: (t, d) => frames.push([t, d]) }, server, config: { home: tmp() } });
    expect(server.cmds.get('legal.state').o).toEqual({ local: true });
    const s = server.cmds.get('legal.accept').fn({ via: 'smoke', version: LEGAL_VERSION }, null, { origin: { kind: 'user' } });
    expect(s.accepted.via).toBe('smoke');
    expect(frames[0][0]).toBe('legal.changed');
    expect(() => server.cmds.get('legal.state').fn({}, null, { origin: { kind: 'peer' } })).toThrow(/person at this computer/);
  });
});
