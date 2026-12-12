// Smoke stage "remote2": remote screen extras between TWO packaged engines, no cloud. It starts a second engine
// from the same package (the host, its own home and downloads folder), and the driver's engine is the viewer.
// The two meet over the real p2p control plane on localhost (p2p.lan.listen, remote.connect by the 10 digit
// address), the same path two computers on a LAN use. Then:
//   scam        an attended request carries the "banks never ask" warning on the accept screen (warn: 'scam'),
//               it is declined; the first unattended connection (strong password) raises the scam warning notice
//               on the host, once
//   folder      the viewer sends a folder (nested folders, an empty folder, accented names, a 300 KB binary):
//               zipped on the fly, Accept on the host, SHA-256 of the archive checked by the transfer, unpacked on
//               arrival; every file on the host is byte identical (SHA-256 per file) and the archive is gone
//   wol         a Wake-on-LAN magic packet for a saved device is sent to a UDP socket on loopback; the bytes are
//               6 x FF and the MAC 16 times
//   recording   the app page in Chrome records a moving canvas with the app's own recorder (ui/remote/record.js,
//               MediaRecorder) into the viewer's recordings; the host's share says it is being recorded; the file
//               is a valid video (WebM: EBML header, Segment, Tracks, Cluster; or MP4 boxes with checkMp4)
// Fails with the step that broke. The recording step needs the app page: remote2 belongs in BROWSER_STAGES of real.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { startEngine, freePort, engineClient } from '../lib/engine.mjs';
import { checkMp4 } from '../lib/validate.mjs';
import { openPage } from '../lib/stage.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PASSWORD = 'Morning-Ferry-97!x';
const MAC = '52:54:00:5E:00:2A';

async function until(fn, ms, every = 200) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(every);
  }
  return null;
}

export default async function stage(ctx) {
  const { log, fail } = ctx;
  const mod = async (rel) => {
    const inApp = path.join(ctx.app, rel);
    return import(pathToFileURL(fs.existsSync(inApp) ? inApp : path.join(ctx.repo, rel)).href);
  };
  const { treeDigest } = await mod('src/remote/folder.js');
  const { checkWebm, videoKind } = await mod('src/remote/record.js');
  const { readMagicPacket } = await mod('src/remote/wol.js');
  const viewer = ctx.client;
  const detail = { steps: [] };
  const step = (name, extra = {}) => { detail.steps.push({ name, ...extra }); log(`${name} ${JSON.stringify(extra)}`); };

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-host2-'));
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-host2-dl-'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-host2-src-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-host2-dir-'));
  const port = await freePort();
  const engine = startEngine({
    node: ctx.node, app: ctx.app, args: ['--no-download', '--no-open', '--yes', '--dir', project, '--port', String(port)],
    env: { ...process.env, HIVEDESK_HOME: home, HIVEDESK_REMOTE_DOWNLOADS: downloads }, logFile: path.join(ctx.out, 'engine-host2.log'), timeoutMs: 180000
  });
  let sessionId = null;
  let udp = null;
  try {
    const appUrl = new URL(await engine.url);
    const host = engineClient(`${appUrl.protocol}//${appUrl.host}`, appUrl.searchParams.get('t') || '', { log });
    step('second engine up', { url: appUrl.host });

    // ---- meet: the host listens on localhost and on its address
    const hs = await host.command('remote.state');
    if (!hs.available) throw fail(`remote screen is not available on the host engine: ${hs.reason}`, hs);
    const vs = await viewer.command('remote.state');
    if (!vs.available) throw fail(`remote screen is not available on the viewer engine: ${vs.reason}`, vs);
    const lan = await host.command('p2p.lan.listen', { host: '127.0.0.1', port: 0 });
    await host.command('remote.listen', { on: true });
    const lanAddr = `127.0.0.1:${lan.port}`;
    step('host listening', { address: hs.addressText, lan: lanAddr });

    // ---- scam: an attended request shows the warning; declined
    const first = await viewer.command('remote.connect', { address: hs.address, lan: lanAddr, files: true });
    const req = await until(async () => (await host.command('remote.state')).requests.find((r) => r.wants === 'view'), 30000);
    if (!req) throw fail('the host never showed the attended request');
    if (req.warn !== 'scam') throw fail('the accept screen of an attended request does not carry the scam warning', req);
    await host.command('remote.answer', { requestId: req.id, allow: false });
    step('attended request warns and is declined', { sessionId: first.sessionId, warn: req.warn });

    // ---- unattended: strong password, files allowed; the first connection raises the scam notice
    await host.command('remote.unattended.set', { enabled: true, password: PASSWORD, allow: { files: true, clipboard: true }, minutes: 15, peers: 'any' });
    const second = await viewer.command('remote.connect', { address: hs.address, lan: lanAddr, password: PASSWORD, files: true });
    sessionId = second.sessionId;
    const view = await until(async () => (await viewer.command('remote.state')).views.find((v) => v.sessionId === sessionId && v.state === 'granted'), 30000);
    if (!view) throw fail('the unattended connection was not granted', { views: (await viewer.command('remote.state')).views });
    if (!view.files) throw fail('the unattended grant does not allow files', view);
    const notice = await until(async () => (await host.command('remote.state')).notices?.find((n) => n.kind === 'scam_warning'), 10000);
    if (!notice) throw fail('no scam warning on the host after the first unattended connection');
    if (notice.via !== 'unattended') throw fail('the scam notice is not tied to the unattended connection', notice);
    step('first unattended connection warns', { notice: { kind: notice.kind, via: notice.via, name: notice.name } });

    // ---- folder: zipped on the fly, accepted, unpacked identical
    const top = path.join(work, 'Relatório final');
    fs.mkdirSync(path.join(top, 'fotos', 'viagem 2024'), { recursive: true });
    fs.mkdirSync(path.join(top, 'vazia'), { recursive: true });
    fs.writeFileSync(path.join(top, 'resumo.txt'), 'A Revolução Francesa começou em 1789.\n'.repeat(3000));
    fs.writeFileSync(path.join(top, 'fotos', 'praia.bin'), crypto.randomBytes(300_000));
    fs.writeFileSync(path.join(top, 'fotos', 'viagem 2024', 'mapa.bin'), crypto.randomBytes(12_345));
    fs.writeFileSync(path.join(top, 'vazio.txt'), '');
    const want = await treeDigest(top);
    const offer = await viewer.command('remote.folder.offer', { sessionId, path: top });
    if (!offer?.folder || offer.folder.files !== 4) throw fail('the folder offer does not count 4 files', offer);
    const incoming = await until(async () => (await host.command('remote.state')).incoming.find((i) => i.id === offer.id), 20000);
    if (!incoming) throw fail('the host never saw the folder offer');
    await host.command('remote.file.answer', { id: offer.id, accept: true });
    const got = await until(async () => (await host.command('remote.received')).received.find((r) => r.id === offer.id), 60000, 300);
    if (!got) throw fail('the folder did not arrive', { transfers: (await host.command('remote.state')).transfers });
    if (!got.folder) throw fail('the host received a file, not a folder', got);
    if (got.sha256 !== offer.sha256) throw fail('the archive checksum differs', { sent: offer.sha256, got: got.sha256 });
    const have = await treeDigest(got.path);
    const diff = Object.keys({ ...want, ...have }).filter((k) => want[k] !== have[k]);
    if (diff.length) throw fail('the folder on the host differs from the one sent', { diff, want, have });
    const left = fs.readdirSync(path.dirname(got.path)).filter((n) => /\.(zip|part)$/.test(n));
    if (left.length) throw fail('the archive was left next to the unpacked folder', { left });
    step('folder arrived identical', { name: got.name, files: got.files, bytes: got.size, zipBytes: offer.folder.zipBytes, sha256: offer.sha256.slice(0, 16) });

    // ---- wake-on-lan: a saved device, the packet captured on loopback
    udp = dgram.createSocket('udp4');
    await new Promise((r) => udp.bind(0, '127.0.0.1', r));
    const packet = new Promise((resolve) => udp.once('message', (m) => resolve(m)));
    const saved = (await viewer.command('remote.wol.save', { device: { name: 'Smoke desktop', mac: MAC, address: '127.0.0.1', port: udp.address().port } })).device;
    const woke = await viewer.command('remote.wol.wake', { id: saved.id });
    const pkt = await Promise.race([packet, sleep(10000).then(() => null)]);
    if (!pkt) throw fail('no magic packet arrived on loopback', woke);
    const ffs = [...pkt.subarray(0, 6)].every((b) => b === 0xff);
    const mac = readMagicPacket(pkt);
    if (pkt.length !== 102 || !ffs || mac !== MAC) throw fail('the magic packet is wrong', { length: pkt.length, ffs, mac, hex: pkt.toString('hex').slice(0, 64) });
    await viewer.command('remote.wol.remove', { id: saved.id }).catch(() => {});
    step('wake-on-lan packet', { bytes: pkt.length, mac });

    // ---- recording: the app's recorder in the viewer page
    const { page, why } = await openPage(ctx);
    if (!page) throw fail(`the recording step needs the app page: ${why}`);
    const started = await page.evaluate(async (sid) => {
      const c = document.createElement('canvas');
      c.width = 320; c.height = 200;
      const g = c.getContext('2d');
      let n = 0;
      window.__hdRecTimer = setInterval(() => { n++; g.fillStyle = `hsl(${(n * 12) % 360} 70% 50%)`; g.fillRect(0, 0, 320, 200); g.fillStyle = '#fff'; g.fillRect((n * 7) % 300, 80, 20, 20); }, 50);
      const stream = c.captureStream(20);
      const { startRecording } = await import('/remote/record.js');
      window.__hdRec = await startRecording(stream, { sessionId: sid, timeslice: 500 });
      return { id: window.__hdRec.id, name: window.__hdRec.name };
    }, sessionId);
    const marked = await until(async () => (await host.command('remote.state')).shares.find((s) => s.sessionId === sessionId && s.recorded), 10000);
    if (!marked) throw fail('the host is not told that the session is being recorded');
    await sleep(3000);
    const rec = await page.evaluate(async () => { const r = await window.__hdRec.stop(); clearInterval(window.__hdRecTimer); return r; });
    if (!rec?.name || rec.error) throw fail('the recording did not finish', rec);
    const bytes = (await viewer.getBytes(`/api/remote/recording?name=${encodeURIComponent(rec.name)}`)).bytes;
    const buf = Buffer.from(bytes);
    fs.writeFileSync(path.join(ctx.out, `recording${path.extname(rec.name)}`), buf);
    const kind = videoKind(buf.subarray(0, 64));
    const check = kind === 'mp4' ? checkMp4(buf) : checkWebm(buf);
    if (!check.ok) throw fail(`the recording is not a valid video: ${check.error}`, { kind, bytes: buf.length, rec });
    if (!rec.valid) throw fail('the engine did not see a video header in the recording', rec);
    const unmarked = await until(async () => (await host.command('remote.state')).shares.find((s) => s.sessionId === sessionId && !s.recorded), 10000);
    step('session recording is a valid video', { name: rec.name, kind, bytes: buf.length, pieces: rec.pieces, hostToldOff: !!unmarked });

    detail.ok = true;
    return { ok: true, detail };
  } finally {
    try { udp?.close(); } catch { /* closed */ }
    if (sessionId) await viewer.command('remote.stop', { sessionId }).catch(() => {});
    await engine.stop().catch(() => {});
    for (const d of [home, downloads, work, project]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* the runner cleans its temp */ } }
  }
}
