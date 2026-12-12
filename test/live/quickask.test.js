import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { describe, it, expect } from 'vitest';
import { readSelection } from '../../src/live/selection.js';
import { createLinuxHotkeys, linuxHotkeySupport } from '../../src/live/hotkeys.js';
import { createLiveEngine } from '../../src/live/plugin.js';
import { verifiedHelper } from '../../desktop/native.js';

const ok = (stdout) => Promise.resolve({ stdout: Buffer.from(stdout), stderr: Buffer.alloc(0) });

describe('the selected text of the app in front', () => {
  it('reads the X11 primary selection with xclip, else xsel', async () => {
    const calls = [];
    const run = (cmd, args) => { calls.push([cmd, ...args].join(' ')); return ok('  selected words \n'); };
    const r = await readSelection({ platform: 'linux', env: { DISPLAY: ':99' }, run, has: (n) => n === 'xclip' });
    expect(r).toEqual({ text: 'selected words', via: 'xclip' });
    expect(calls).toEqual(['xclip -o -selection primary']);
    const r2 = await readSelection({ platform: 'linux', env: { DISPLAY: ':99' }, run, has: (n) => n === 'xsel' });
    expect(r2.via).toBe('xsel');
    expect(await readSelection({ platform: 'linux', env: { DISPLAY: ':99' }, run, has: () => false })).toMatchObject({ text: '', reason: 'no_xclip' });
    expect(await readSelection({ platform: 'linux', env: { WAYLAND_DISPLAY: 'w', XDG_SESSION_TYPE: 'wayland' }, run, has: (n) => n === 'wl-paste' })).toMatchObject({ via: 'wl-paste' });
  });
  it('asks UI Automation on Windows and reads its JSON answer', async () => {
    let script = '';
    const r = await readSelection({ platform: 'win32', run: (cmd, args) => { script = args.at(-1); return ok('{"text":"Olá mundo","via":"uia"}\r\n'); } });
    expect(r).toEqual({ text: 'Olá mundo', via: 'uia' });
    expect(script).toContain('TextPattern');
    expect(script).toContain('keybd_event');
  });
  it('copies with Cmd+C on macOS and puts the clipboard back', async () => {
    const calls = [];
    let clip = 'old clipboard';
    const run = (cmd, args) => {
      calls.push(cmd);
      if (cmd === 'pbpaste') return ok(clip);
      if (cmd === 'osascript' && args.includes('set the clipboard to (item 1 of argv)')) { clip = args.at(-1); return ok(''); }
      if (cmd === 'osascript') { clip = 'the selection'; return ok(''); }
      return ok('');
    };
    const r = await readSelection({ platform: 'darwin', run, sleep: async () => {} });
    expect(r).toEqual({ text: 'the selection', via: 'copy' });
    expect(clip).toBe('old clipboard');
  });
  it('says so when macOS refuses the copy', async () => {
    const run = (cmd, args) => (cmd === 'osascript' && !args.includes('on run argv') ? Promise.reject(Object.assign(new Error('not allowed assistive access'), { stderr: '1002' })) : ok(''));
    expect(await readSelection({ platform: 'darwin', run, sleep: async () => {} })).toMatchObject({ text: '', reason: 'needs_accessibility' });
  });
});

describe('global hotkeys on Linux', () => {
  it('needs X11, python3 and the pinned helper', () => {
    expect(verifiedHelper('linux-hotkeys').ok).toBe(true);
    expect(linuxHotkeySupport({ platform: 'linux', env: { DISPLAY: ':0' }, has: () => true }).ok).toBe(true);
    expect(linuxHotkeySupport({ platform: 'linux', env: { WAYLAND_DISPLAY: 'w', XDG_SESSION_TYPE: 'wayland' }, has: () => true }).reason).toBe('wayland');
    expect(linuxHotkeySupport({ platform: 'linux', env: {}, has: () => true }).reason).toBe('no_display');
    expect(linuxHotkeySupport({ platform: 'win32', env: {} }).reason).toBe('not_linux');
  });
  it('sends the combinations to the helper and passes its presses on', async () => {
    const child = new EventEmitter();
    const sent = [];
    child.stdout = new EventEmitter();
    child.stdin = { write: (l) => { sent.push(JSON.parse(l)); if (JSON.parse(l).t === 'hotkeys') setTimeout(() => child.stdout.emit('data', '{"t":"ready"}\n{"t":"grabbed","ids":["ask"],"failed":["talk"]}\n'), 1); } };
    child.kill = () => {};
    const pressed = [];
    const keys = createLinuxHotkeys({ onHotkey: (id) => pressed.push(id), spawn: () => child, support: { ok: true, path: '/x.py' } });
    const r = await keys.set({ ask: 'ctrl+alt+space', talk: 'ctrl+shift+space' });
    expect(r).toEqual({ ok: true, ids: ['ask'], failed: ['talk'] });
    expect(sent[0].list).toEqual([{ id: 'ask', combo: 'ctrl+alt+space' }, { id: 'talk', combo: 'ctrl+shift+space' }]);
    child.stdout.emit('data', '{"t":"hotkey","id":"ask"}\n');
    expect(pressed).toEqual(['ask']);
    keys.close();
  });
});

describe('the quick ask hotkey', () => {
  it('sends the selected text along with the hotkey frame', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-qa-'));
    const frames = [];
    let press = null;
    const linuxHotkeys = ({ onHotkey }) => { press = onHotkey; return { set: async () => ({ ok: true, ids: ['ask'], failed: [] }), close() {} }; };
    const overlay = { available: async () => false, setHotkeys: async () => false, clear: async () => {}, mascot: async () => {}, draw: async () => {}, close() {}, support: () => ({ native: false }) };
    try {
      const engine = createLiveEngine({ home, bus: { live: (type, data) => frames.push({ type, data }) }, overlay, platform: 'linux', linuxHotkeys, readSelection: async () => ({ text: 'texto selecionado', via: 'xclip' }), deps: {} });
      const r = await engine.hotkeys();
      expect(r.linux).toEqual({ ok: true, ids: ['ask'], failed: [] });
      expect(await engine.selection()).toEqual({ text: 'texto selecionado', via: 'xclip' });
      press('ask');
      await new Promise((r) => setTimeout(r, 20));
      expect(frames.filter((f) => f.type === 'live.hotkey')).toEqual([{ type: 'live.hotkey', data: { id: 'ask', selection: 'texto selecionado', via: 'xclip' } }]);
      press('widget');
      expect(frames.at(-1)).toEqual({ type: 'live.hotkey', data: { id: 'widget' } });
      engine.close();
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  });
});
