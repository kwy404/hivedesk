// Smoke stage "groups": group chat between two PACKAGED engines, peer to peer, with no server and no internet.
// It starts a second engine from the same package (its own home folder, like test/smoke/stages/continuity.mjs)
// and links the two over the p2p LAN transport on 127.0.0.1 (the same encrypted sessions the relays carry):
//   join      the first engine makes a group and an invite; the second joins with the six words
//   text      a message each way, with the right display names on both sides
//   picture   a ~300 KB PNG from the second engine reaches the first, SHA-256 checked over GET /api/groups/file
//   away      the second engine stops; the first writes two messages; the second starts again from its folder,
//             writes one while still offline, then reconnects: both hold the same history, every message once
//   rejoin    the second leaves (notice on the first), the first writes, the second joins again with new words
//             and gets what it missed; both histories are equal and free of duplicates
// Fails with the step that broke; never skips (nothing here needs special hardware or the network).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { startEngine, freePort, engineClient } from '../lib/engine.mjs';
import { crc32, checkPng } from '../lib/validate.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** A PNG of random pixels (it does not compress, so 320 x 320 is about 300 KB). */
function noisePng(w, h) {
  const raw = crypto.randomBytes((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export default async function stage(ctx) {
  const { log, fail } = ctx;
  const host = ctx.client;
  const detail = { steps: [] };
  const step = (name, extra = {}) => { detail.steps.push({ name, ...extra }); log(`${name}${Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : ''}`); };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-group2-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-group2-dir-'));
  const engines = [];

  /** Starts (or restarts) the second engine on its home folder. */
  async function second(label) {
    const port = await freePort();
    const e = startEngine({
      node: ctx.node, app: ctx.app, args: ['--no-download', '--no-open', '--yes', '--dir', project, '--port', String(port)],
      env: { ...process.env, HIVEDESK_HOME: home }, logFile: path.join(ctx.out, `engine-group2-${label}.log`), timeoutMs: 180000
    });
    engines.push(e);
    const appUrl = new URL(await e.url);
    const client = engineClient(`${appUrl.protocol}//${appUrl.host}`, appUrl.searchParams.get('t') || '', { log });
    return { e, client };
  }

  /** Polls fn until it returns something truthy; a step that called fail() stops at once, other errors retry. */
  const stop = new WeakSet();
  const hard = (msg, d) => { const e = fail(msg, d); stop.add(e); return e; };
  async function until(what, fn, ms = 30000) {
    const end = Date.now() + ms;
    let lastError;
    while (Date.now() < end) {
      let v = null;
      try { v = await fn(); } catch (err) { if (stop.has(err)) throw err; lastError = err.message; }
      if (v) return v;
      await sleep(200);
    }
    throw fail(`timed out: ${what}`, lastError ? { lastError } : undefined);
  }
  const history = async (c, g) => (await c.command('groups.messages', { g })).messages;
  const texts = (list) => list.filter((m) => m.kind === 'text' && !m.deleted).map((m) => m.text);
  const ids = (list) => list.map((m) => m.id);

  let lanPort = null;
  try {
    // ---- the first engine listens on the loopback address only, the second joins by words
    lanPort = await freePort();
    const lan = await host.command('p2p.lan.listen', { host: '127.0.0.1', port: lanPort });
    const address = `127.0.0.1:${lan.port}`;
    let pc2 = await second('a');
    // display names come from each computer's profile
    await host.command('profile.set', { name: 'Ana' });
    await pc2.client.command('profile.set', { name: 'Bia' });
    step('second engine up');

    const { group } = await host.command('groups.create', { name: 'Grupo de estudo (smoke)' });
    const g = group.id;
    const inv = await host.command('groups.invite', { g });
    if (!Array.isArray(inv.words) || inv.words.length !== 6) throw fail('the invite has no six words', inv);
    const j = await pc2.client.command('groups.join', { words: inv.words.join(' '), address });
    const joined = await until('the second engine joined the group', async () => {
      const s = await pc2.client.command('groups.join.status', { joinId: j.joinId });
      if (s.phase === 'failed') throw hard('joining failed', s);
      return s.phase === 'joined' ? s : null;
    });
    if (joined.g !== g) throw fail('joined another group', joined);
    await until('both see two members', async () => {
      const a = (await host.command('groups.list')).groups.find((x) => x.id === g);
      const b = (await pc2.client.command('groups.list')).groups.find((x) => x.id === g);
      return a?.members.length === 2 && b?.members.length === 2 && b.name === group.name;
    });
    step('joined', { members: 2 });

    // ---- text both ways, with the names from the profiles
    const t1 = 'Oi! Amanha revisamos bioquimica?';
    const t2 = 'Combinado, as 10h na biblioteca.';
    await host.command('groups.send', { g, text: t1 });
    await until('the first message reached the second engine', async () => texts(await history(pc2.client, g)).includes(t1));
    await pc2.client.command('groups.send', { g, text: t2 });
    await until('the reply reached the first engine', async () => texts(await history(host, g)).includes(t2));
    const onHost = (await history(host, g)).find((m) => m.text === t2);
    const onPc2 = (await history(pc2.client, g)).find((m) => m.text === t1);
    if (onHost.mine || onPc2.mine || onHost.name !== 'Bia' || onPc2.name !== 'Ana') throw fail('the messages do not carry who wrote them', { onHost, onPc2 });
    step('text both ways', { names: [onPc2.name, onHost.name] });

    // ---- a picture
    const png = noisePng(320, 320);
    checkPng(png);
    const sent = await pc2.client.command('groups.file', { g, name: 'lousa.png', mime: 'image/png', data: png.toString('base64') }, { timeoutMs: 60000 });
    const fileId = sent.message.file.fileId;
    await until('the picture arrived on the first engine', async () => (await history(host, g)).find((m) => m.file?.fileId === fileId)?.file?.have, 60000);
    const got = await host.getBytes(`/api/groups/file?g=${encodeURIComponent(g)}&id=${encodeURIComponent(fileId)}`);
    if (sha(got.bytes) !== sha(png)) throw fail('the picture differs from what was sent', { sent: png.length, got: got.bytes.length });
    if (!/^image\/png/.test(got.type)) throw fail('the picture is not served as a picture', { type: got.type });
    step('picture', { bytes: got.bytes.length, sha256: sha(png).slice(0, 16) });

    // ---- away and back: both write while apart
    await pc2.e.stop();
    step('second engine stopped');
    await until('the first engine sees the second offline', async () => !(await host.command('groups.list')).groups.find((x) => x.id === g).members.find((m) => !m.me).online, 30000);
    const away = ['Enquanto voce estava fora: 1', 'Enquanto voce estava fora: 2'];
    for (const t of away) await host.command('groups.send', { g, text: t });
    pc2 = await second('b');
    const offline = 'Escrevi isto sem conexao.';
    await pc2.client.command('groups.send', { g, text: offline });
    await pc2.client.command('groups.connect', {});
    const want = [t1, t2, ...away, offline];
    await until('the histories merged after the second engine came back', async () => {
      const [a, b] = [await history(host, g), await history(pc2.client, g)];
      return want.every((t) => texts(a).includes(t) && texts(b).includes(t)) && ids(a).join() === ids(b).join();
    }, 60000);
    const merged = await history(host, g);
    if (new Set(ids(merged)).size !== merged.length) throw fail('the merged history has duplicates');
    step('merged after coming back', { records: merged.length });

    // ---- leave, then join again with new words
    await pc2.client.command('groups.leave', { g });
    await until('the leave notice reached the first engine', async () => (await history(host, g)).some((m) => m.kind === 'leave'));
    const missed = 'Voce saiu, mas pode voltar.';
    await host.command('groups.send', { g, text: missed });
    const inv2 = await host.command('groups.invite', { g });
    const j2 = await pc2.client.command('groups.join', { words: inv2.words.join(' '), address });
    await until('the second engine joined again', async () => (await pc2.client.command('groups.join.status', { joinId: j2.joinId })).phase === 'joined');
    await until('what it missed arrived and both histories are equal', async () => {
      const [a, b] = [await history(host, g), await history(pc2.client, g)];
      return texts(b).includes(missed) && ids(a).join() === ids(b).join();
    }, 60000);
    const final = await history(pc2.client, g);
    const joins = final.filter((m) => m.kind === 'join').length;
    if (joins !== 2 || new Set(ids(final)).size !== final.length) throw fail('rejoining left a wrong history', { joins, records: final.length });
    if (!final.some((m) => m.file?.fileId === fileId && m.file.have)) throw fail('the picture is missing after rejoining');
    step('left and joined again', { records: final.length, joins });

    detail.ok = true;
    return { ok: true, detail };
  } finally {
    for (const e of engines) await e.stop().catch(() => {});
    if (lanPort) await host.command('p2p.lan.stop', {}).catch(() => {});
    for (const d of [home, project]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* the runner cleans its temp */ } }
  }
}
