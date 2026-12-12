// @vitest-environment happy-dom
// Remote screen extras in the window (ui/remote/extras.js, ui/remote/record.js) with a stub engine: the scam
// warning in the accept dialog and after the first unattended connection (Stop turns unattended access off),
// the "being recorded" chip, Wake-on-LAN in the home window, and a recording whose pieces reach the engine in order.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const calls = [];
const DATA = {
  'remote.wol.list': { devices: [{ id: 'w1', name: 'Office PC', mac: '00:11:22:33:44:55' }], self: [{ name: 'eth0', mac: 'aa:bb:cc:dd:ee:ff' }] },
  'remote.wol.wake': { sent: 3, mac: '00:11:22:33:44:55', address: '255.255.255.255', port: 9 },
  'remote.record.start': { id: 'rec1', name: 'remote-1-ana.webm' },
  'remote.record.stop': { id: 'rec1', name: 'remote-1-ana.webm', path: '/home/x/remote-1-ana.webm', bytes: 30, valid: true }
};
vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, command: async (type, data) => { calls.push([type, data]); return structuredClone(DATA[type] ?? {}); }, on: () => () => {}, isOpen: () => true };
});

vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const tick = () => new Promise((r) => setTimeout(r, 0));
let EN;
beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    if (m) return new Response(fs.readFileSync(path.join(ROOT, 'i18n', `${m[1]}.json`), 'utf8'), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  EN = (await import('../../ui/phonectl/strings.js')).EN;
});
beforeEach(() => { document.body.replaceChildren(); calls.length = 0; });

describe('remote screen extras', () => {
  it('the accept dialog warns about scams for a person, never for an agent, and the bar says when it is recorded', async () => {
    const { scamNote, recordedChip } = await import('../../ui/remote/extras.js');
    const note = scamNote({ warn: 'scam', name: 'Ana' });
    expect(note.textContent).toContain(EN['remote2.scam.title']);
    expect(note.textContent).toContain(EN['remote2.scam.ask']);
    expect(scamNote({ warn: null, agentId: 'a1' })).toBeNull();
    expect(recordedChip({ recorded: true, name: 'Ana' }).textContent).toBe(EN['remote2.recorded'].replace('{name}', 'Ana'));
    expect(recordedChip({ recorded: false })).toBeNull();
  });

  it('after the first unattended connection, Stop ends the session and turns unattended access off', async () => {
    const { showNotice } = await import('../../ui/remote/extras.js');
    showNotice({ id: 'n1', kind: 'scam_warning', via: 'unattended', sessionId: 's1', name: 'Laptop' });
    const dlg = document.querySelector('.hd-dlg');
    expect(dlg.textContent).toContain(EN['remote2.scam.unattended'].replace('{name}', 'Laptop'));
    [...dlg.querySelectorAll('button')].find((b) => b.textContent === EN['remote2.scam.stop']).click();
    for (let i = 0; i < 5; i++) await tick();
    const types = calls.map((c) => c[0]);
    expect(types).toEqual(expect.arrayContaining(['remote.stop', 'remote.unattended.set', 'remote.notice.dismiss']));
    expect(calls.find((c) => c[0] === 'remote.unattended.set')[1]).toEqual({ enabled: false });
    // the same notice is never shown twice
    showNotice({ id: 'n1', kind: 'scam_warning', sessionId: 's1', name: 'Laptop' });
    expect(document.querySelectorAll('.hd-dlg.on, .hd-dlg').length).toBeLessThanOrEqual(1);
  });

  it('Wake-on-LAN lists the saved computers with this computer\'s address and wakes one', async () => {
    const { wolSection } = await import('../../ui/remote/extras.js');
    const sec = wolSection();
    document.body.append(sec);
    sec.open = true;
    sec.dispatchEvent(new Event('toggle'));
    await tick(); await tick();
    expect(sec.textContent).toContain('Office PC');
    expect(sec.textContent).toContain('aa:bb:cc:dd:ee:ff');
    [...sec.querySelectorAll('button')].find((b) => b.textContent === EN['remote2.wol.wake']).click();
    await tick();
    expect(calls).toContainEqual(['remote.wol.wake', { id: 'w1' }]);
  });

  it('a recording sends its pieces in order and stops with the saved file', async () => {
    const { startRecording, pickType } = await import('../../ui/remote/record.js');
    expect(pickType((t) => t === 'video/webm')).toBe('video/webm');
    expect(pickType(() => false)).toBe('');
    class FakeRecorder {
      constructor(stream, opts) { this.stream = stream; this.opts = opts; this.state = 'inactive'; }
      start() { this.state = 'recording'; for (const n of [10, 0, 20]) this.ondataavailable({ data: { size: n, n } }); }
      stop() { this.state = 'inactive'; setTimeout(() => this.onstop(), 0); }
    }
    const got = [];
    const r = await startRecording({ getTracks: () => [] }, { sessionId: 's1', Recorder: FakeRecorder, type: 'video/webm', upload: async (id, blob) => { await tick(); got.push([id, blob.n]); } });
    expect(r.name).toBe('remote-1-ana.webm');
    const out = await r.stop();
    expect(got).toEqual([['rec1', 10], ['rec1', 20]]);
    expect(out.valid).toBe(true);
    expect(out.pieces).toBe(2);
    expect(calls.map((c) => c[0])).toEqual(['remote.record.start', 'remote.record.stop']);
    expect(calls[0][1]).toEqual({ sessionId: 's1', mime: 'video/webm' });
  });
});
