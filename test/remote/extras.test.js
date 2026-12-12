// Remote desktop extras of 1.5.0: whole folders zipped on the fly and unpacked on arrival, the scam warning on the
// accept screen and on the first unattended connection, session recordings, and Wake-on-LAN.
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { describe, it, expect, afterEach } from 'vitest';
import { RemoteDesk } from '../../src/remote/desk.js';
import { FileTransfers } from '../../src/remote/transfer.js';
import { Unattended } from '../../src/remote/unattended.js';
import { zipFolder, unpackFolder, treeDigest, walkFolder } from '../../src/remote/folder.js';
import { Recordings, videoKind, checkWebm } from '../../src/remote/record.js';
import { magicPacket, readMagicPacket, parseMac, wake, WolDevices, broadcastOf, ownInterfaces } from '../../src/remote/wol.js';
import { createInprocPair, flush } from './inproc-port.js';
import { tmpDir, waitFor } from '../helpers.js';

const VIEW = { view: true, control: false, kind: null, hotkey: false, indicator: false, reason: 'test' };
const dirs = [];
const tmp = (p) => { const d = tmpDir(p); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function makeTree(root) {
  const top = path.join(root, 'Trabalho final');
  fs.mkdirSync(path.join(top, 'fotos', 'viagem'), { recursive: true });
  fs.mkdirSync(path.join(top, 'vazia'), { recursive: true });
  fs.writeFileSync(path.join(top, 'resumo.txt'), 'Resumo da aula\n'.repeat(500));
  fs.writeFileSync(path.join(top, 'fotos', 'praia.jpg'), crypto.randomBytes(200_000));
  fs.writeFileSync(path.join(top, 'fotos', 'viagem', 'mapa ç.png'), crypto.randomBytes(3000));
  fs.writeFileSync(path.join(top, 'vazio.txt'), '');
  return top;
}

describe('folders', () => {
  it('zips a folder on the fly and unpacks it identical, empty folders and accented names included', async () => {
    const root = tmp('hd-fold-');
    const top = makeTree(root);
    const zip = path.join(root, 'out.zip');
    const z = await zipFolder(top, zip);
    expect(z).toMatchObject({ name: 'Trabalho final', files: 4, folders: 2 });
    expect(z.zipBytes).toBeLessThan(z.bytes + 4000);
    const dest = path.join(root, 'dest');
    const u = await unpackFolder(zip, dest);
    expect(u).toMatchObject({ files: 4, top: 'Trabalho final' });
    expect(await treeDigest(path.join(dest, 'Trabalho final'))).toEqual(await treeDigest(top));
    expect((await walkFolder(path.join(dest, 'Trabalho final'))).some((e) => e.rel === 'vazia/')).toBe(true);
  });

  it('refuses a damaged archive and names that would leave the folder', async () => {
    const root = tmp('hd-fold-');
    const top = makeTree(root);
    const zip = path.join(root, 'out.zip');
    await zipFolder(top, zip);
    const buf = fs.readFileSync(zip);
    // flip a byte inside the packed photo
    const i = buf.indexOf(Buffer.from('praia.jpg')) + 5000;
    buf[i] ^= 0xff;
    fs.writeFileSync(zip, buf);
    await expect(unpackFolder(zip, path.join(root, 'bad'))).rejects.toMatchObject({ code: 'bad_archive' });
    const { zip: mk } = await import('../../src/files/zip.js');
    // the writer refuses "..", so the name is patched in afterwards (local and central header)
    const evil = Buffer.from(mk([{ name: 'xx/evil.txt', data: new TextEncoder().encode('x') }]));
    let at = -1;
    while ((at = evil.indexOf('xx/evil', at + 1)) >= 0) evil.write('..', at, 'latin1');
    fs.writeFileSync(path.join(root, 'evil.zip'), evil);
    await expect(unpackFolder(path.join(root, 'evil.zip'), path.join(root, 'e'))).rejects.toMatchObject({ code: 'bad_archive' });
    expect(fs.existsSync(path.join(root, 'evil.txt'))).toBe(false);
  });

  it('a folder goes through the session: Accept, SHA-256 of the archive, unpacked next to the downloads', async () => {
    const pair = createInprocPair();
    const hostDesk = new RemoteDesk({ p2p: pair.host.port, support: VIEW });
    const viewDesk = new RemoteDesk({ p2p: pair.viewer.port, support: VIEW });
    const root = tmp('hd-fold-');
    const hostFiles = new FileTransfers({ p2p: pair.host.port, desk: hostDesk, downloadsDir: path.join(root, 'host-dl') });
    const viewFiles = new FileTransfers({ p2p: pair.viewer.port, desk: viewDesk, downloadsDir: path.join(root, 'viewer-dl') });
    const sid = pair.open();
    viewDesk.ask(sid, { files: true });
    await flush();
    hostDesk.answer(hostDesk.snapshot().requests[0].id, { allow: true, view: true, files: true });
    await flush();
    const top = makeTree(root);
    const zipPath = path.join(root, 'send.zip');
    const z = await zipFolder(top, zipPath);
    const incoming = [];
    hostFiles.on('incoming', (f) => incoming.push(f));
    await viewFiles.offer(sid, zipPath, { folder: { name: z.name, files: z.files, bytes: z.bytes } });
    await waitFor(() => incoming.length);
    expect(incoming[0]).toMatchObject({ name: 'Trabalho final.zip', folder: { name: 'Trabalho final', files: 4 } });
    await hostFiles.answer(incoming[0].id, true);
    const got = await waitFor(() => hostFiles.recent[0]);
    expect(got).toMatchObject({ folder: true, files: 4, name: 'Trabalho final' });
    expect(await treeDigest(got.path)).toEqual(await treeDigest(top));
    // the archive itself is gone, only the folder stays
    expect(fs.readdirSync(path.dirname(got.path)).filter((n) => n.endsWith('.zip') || n.endsWith('.part'))).toEqual([]);
    hostFiles.close(); viewFiles.close(); hostDesk.close(); viewDesk.close();
  });
});

describe('scam warning and recording flag', () => {
  it('every peer request carries the warning; the first unattended connection of a peer raises a notice once', async () => {
    const pair = createInprocPair();
    const unattended = new Unattended({});
    unattended.configure({ enabled: true, password: 'Correct-Horse-42', allow: { files: true }, peers: 'any' });
    const hostDesk = new RemoteDesk({ p2p: pair.host.port, support: VIEW, unattended });
    const viewDesk = new RemoteDesk({ p2p: pair.viewer.port, support: VIEW });
    const sid = pair.open();
    viewDesk.ask(sid, {});
    await flush();
    expect(hostDesk.snapshot().requests[0].warn).toBe('scam');
    hostDesk.answer(hostDesk.snapshot().requests[0].id, { allow: false });
    await flush();
    const notices = [];
    hostDesk.on('notice', (n) => notices.push(n));
    viewDesk.askUnattended(sid, { password: 'Correct-Horse-42' });
    await flush();
    expect(notices).toEqual([expect.objectContaining({ kind: 'scam_warning', via: 'unattended', name: 'Rita' })]);
    expect(hostDesk.snapshot().notices).toHaveLength(1);
    // a second unattended connection of the same peer: no new notice
    hostDesk.stop(sid);
    await flush();
    viewDesk.askUnattended(sid, { password: 'Correct-Horse-42' });
    await flush();
    expect(notices).toHaveLength(1);
    expect(hostDesk.dismissNotice(notices[0].id)).toEqual({ dismissed: true });
    // the viewer records: the host's share says so
    await waitFor(() => viewDesk.views.get(sid)?.state === 'granted');
    viewDesk.setRecording(sid, true);
    await flush();
    expect(hostDesk.snapshot().shares[0].recorded).toBe(true);
    hostDesk.close(); viewDesk.close();
  });
});

describe('recordings', () => {
  const webm = () => {
    // EBML header (DocType webm), Segment, Tracks, Cluster: the shape MediaRecorder writes
    const ebml = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02]);
    return Buffer.concat([ebml, Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), Buffer.from([0x16, 0x54, 0xae, 0x6b, 0x80]), Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x80]), crypto.randomBytes(500)]);
  };

  it('writes pieces in order for a live view only, and checks the video header at the end', async () => {
    const dir = tmp('hd-rec-');
    let live = true;
    const rec = new Recordings({ dir, allowed: (sid) => (live && sid === 'ss_1' ? { name: 'Hana PC' } : null) });
    await expect(rec.begin({ sessionId: 'ss_2' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(rec.begin({ sessionId: 'ss_1', mime: 'image/gif' })).rejects.toMatchObject({ code: 'bad_request' });
    const r = await rec.begin({ sessionId: 'ss_1', mime: 'video/webm;codecs=vp8' });
    expect(r.name).toMatch(/^remote-.*Hana PC\.webm$/);
    const all = webm();
    await Promise.all([rec.append(r.id, all.subarray(0, 40)), rec.append(r.id, all.subarray(40))]);
    expect((await rec.list())[0]).toMatchObject({ recording: true });
    const done = await rec.end(r.id);
    expect(done).toMatchObject({ valid: true, bytes: all.length, mime: 'video/webm' });
    expect(fs.readFileSync(done.path).equals(all)).toBe(true);
    expect(videoKind(all)).toBe('webm');
    expect(checkWebm(all).ok).toBe(true);
    expect(checkWebm(all.subarray(0, 50)).ok).toBe(false);
    expect(rec.path('../x.webm')).toBe(null);
    expect(rec.path(done.name)).toBe(done.path);
    await rec.remove(done.name);
    expect(await rec.list()).toEqual([]);
    live = false;
  });
});

describe('wake-on-lan', () => {
  it('builds the magic packet: 6 x FF then the MAC 16 times', () => {
    const p = magicPacket('aa-bb-cc-dd-ee-0f');
    expect(p.length).toBe(102);
    expect([...p.subarray(0, 6)]).toEqual([255, 255, 255, 255, 255, 255]);
    for (let i = 0; i < 16; i++) expect(p.subarray(6 + i * 6, 12 + i * 6).toString('hex')).toBe('aabbccddee0f');
    expect(readMagicPacket(p)).toBe('AA:BB:CC:DD:EE:0F');
    expect(parseMac('00:00:00:00:00:00')).toBe(null);
    expect(parseMac('zz:bb:cc:dd:ee:ff')).toBe(null);
    expect(() => magicPacket('nope')).toThrow(/hardware/);
    expect(broadcastOf('192.168.1.20', '255.255.255.0')).toBe('192.168.1.255');
    expect(ownInterfaces({ lo: [{ internal: true, family: 'IPv4', mac: '00:00:00:00:00:00' }], eth0: [{ family: 'IPv4', address: '10.0.0.5', netmask: '255.0.0.0', mac: '52:54:00:12:34:56' }] }))
      .toEqual([{ name: 'eth0', mac: '52:54:00:12:34:56', address: '10.0.0.5', broadcast: '10.255.255.255' }]);
  });

  it('sends it over UDP, captured on loopback', async () => {
    const sock = dgram.createSocket('udp4');
    await new Promise((r) => sock.bind(0, '127.0.0.1', r));
    const got = new Promise((r) => sock.once('message', (m) => r(m)));
    const res = await wake({ mac: '52:54:00:AB:CD:EF', address: '127.0.0.1', port: sock.address().port, repeat: 1 });
    expect(res).toMatchObject({ mac: '52:54:00:AB:CD:EF', bytes: 102, sent: 1 });
    expect(readMagicPacket(await got)).toBe('52:54:00:AB:CD:EF');
    sock.close();
  });

  it('keeps the device list in a file', () => {
    const file = path.join(tmp('hd-wol-'), 'wol.json');
    const w = new WolDevices({ file });
    const d = w.save({ name: 'Escritorio', mac: '52:54:00:ab:cd:ef', port: 7 });
    expect(d).toMatchObject({ name: 'Escritorio', mac: '52:54:00:AB:CD:EF', port: 7, address: null });
    expect(() => w.save({ mac: 'x' })).toThrow();
    expect(() => w.save({ mac: '52:54:00:ab:cd:ef', port: 70000 })).toThrow();
    expect(new WolDevices({ file }).all()).toHaveLength(1);
    expect(w.remove(d.id)).toEqual({ removed: true });
  });
});
