// Smoke stage "absurd-phone": the phone as the remote control of the PC agent, against the PACKAGED engine with the
// tiny real chat model and no cloud. The stage plays the phone with the package's own phone protocol client
// (ui/phone/core/client.js) over the engine's phone pipe, the path the WebRTC data channel takes, so every message is
// the end to end encrypted session.
//   pair       invite, handshake, the six words, Accept with status only
//   denied     agent.status without the "tasks for the computer" permission is refused (not_granted)
//   off        with the permission but the switch off on the computer (the default), tasks are refused (disabled)
//   ask        the person turns it on; the phone sends a question; the computer's model answers; the phone reads
//              the answer with agent.status
//   tonight    a task sent "for tonight" lands in the overnight queue on the computer
//   stop       the phone's Stop ends a running task
//   view       the phone gets a PNG of the screen (skipped only when this runner cannot take a screen shot)
//   private    the text of the tasks never travels in clear on the pipe (only ciphertext frames)
// The phone is forgotten at the end.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { tools, sleep } from '../lib/stage.mjs';
import { checkPng } from '../lib/validate.mjs';

const QUESTION = 'What is the capital of France? Answer in one word.';
const TONIGHT = 'Tidy the notes about the zebra project';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  if (typeof globalThis.WebSocket !== 'function') fail('this Node.js has no WebSocket (Node 22 or later is needed for the phone pipe)');
  const dir = path.join(out, 'absurd-phone');
  fs.mkdirSync(dir, { recursive: true });
  const mod = async (rel) => {
    const inApp = path.join(ctx.app, rel);
    return import(pathToFileURL(fs.existsSync(inApp) ? inApp : path.join(ctx.repo, rel)).href);
  };
  const { PhoneClient } = await mod('ui/phone/core/client.js');
  const { readInviteHash, deriveInvite } = await mod('ui/phone/core/invite.js');
  const { newIdentityKey, deviceIdOf } = await mod('ui/phone/core/crypto.js');
  const { identityOf } = await mod('ui/phone/core/handshake.js');
  const detail = { steps: [] };
  const step = (name, extra = {}) => { detail.steps.push({ name, ...extra }); log(`${name} ${JSON.stringify(extra)}`); };
  await client.connect();
  const wire = [];
  let phone = null;
  let deviceId = null;
  let offPipe = null;
  try {
    const inv = await cmd('phone.invite.create');
    const { secret, pin } = readInviteHash(new URL(inv.url).hash);
    const d = await deriveInvite(secret);
    const { pipeId } = await ctx.client.wsCommand('phone.pipe.open');
    let chain = Promise.resolve();
    const link = {
      send: (text) => { wire.push(String(text)); chain = chain.then(() => ctx.client.wsCommand('phone.pipe.in', { pipeId, data: text })).catch((err) => log(`pipe in: ${err.message}`)); return true; },
      close: (reason) => { ctx.client.wsCommand('phone.pipe.close', { pipeId, reason: String(reason || 'closed') }).catch(() => {}); },
      onmessage: null,
      onclose: null
    };
    offPipe = client.on((type, data) => {
      if (data?.pipeId !== pipeId) return;
      if (type === 'phone.pipe.out') { wire.push(String(data.data)); link.onmessage?.(data.data); } else if (type === 'phone.pipe.closed') link.onclose?.(data.reason);
    });
    const k = await newIdentityKey();
    phone = new PhoneClient({ identity: identityOf(k.alg, k.privateKey, k.publicRaw), deviceId: await deviceIdOf(k.alg, k.publicRaw), name: 'Smoke agent phone' });
    const pairing = await phone.pair(link, { topicId: d.topicId, psk: d.psk, pin });
    let req = null;
    for (let i = 0; i < 100 && !req; i++) { req = (await cmd('phone.status')).requests?.[0] || null; if (!req) await sleep(100); }
    if (!req) fail('the computer never showed the pairing request');
    const welcome = new Promise((resolve) => phone.on('welcome', resolve));
    await cmd('phone.pair.answer', { requestId: req.requestId, accept: true, sasMatches: true, grants: { 'phone.status': true } });
    if (!(await pairing.decision).accepted) fail('the computer did not accept the phone');
    await Promise.race([welcome, sleep(15000).then(() => fail('no welcome after Accept'))]);
    deviceId = req.device.deviceId;
    step('paired');

    const denied = await phone.cmd('agent.status', {}).then(() => null, (e) => e);
    if (!denied || denied.code !== 'not_granted') fail(`agent.status without the permission gave ${denied?.code || 'an answer'}, not not_granted`);
    step('refused without the permission', { code: denied.code });

    await cmd('phone.grants', { deviceId, grants: { 'phone.agent': true } });
    for (let i = 0; i < 50 && !phone.grants.includes('phone.agent'); i++) await sleep(100);
    if (!phone.grants.includes('phone.agent')) fail('the phone was not told about the new permission', { grants: phone.grants });
    await cmd('phoneagent.set', { enabled: false });
    const off = await phone.cmd('agent.task', { text: QUESTION, kind: 'ask' }).then(() => null, (e) => e);
    if (!off || off.code !== 'disabled') fail(`a task was accepted while the switch is off (${off?.code || 'accepted'})`);
    step('refused while off', { code: off.code });

    await cmd('phoneagent.set', { enabled: true });
    const sent = await phone.cmd('agent.task', { text: QUESTION, kind: 'ask' });
    if (!sent.id) fail('the task was not started', sent);
    let st = null;
    const t0 = Date.now();
    for (;;) {
      st = await phone.cmd('agent.status', {});
      if (st.task?.id === sent.id && st.task.state !== 'running') break;
      if (Date.now() - t0 > 10 * 60 * 1000) fail('the question was not answered in 10 minutes', st);
      await sleep(1500);
    }
    if (st.task.state !== 'done' || String(st.task.result || '').trim().length < 2) fail(`the question ended as ${st.task.state} ${st.task.error || ''}`, st.task);
    step('answered on the computer, read on the phone', { result: String(st.task.result).slice(0, 80), parisMentioned: /paris/i.test(st.task.result) });

    const q = await phone.cmd('agent.task', { text: TONIGHT, kind: 'tonight' });
    if (!q.queued) fail('the "tonight" task was not queued', q);
    const list = await cmd('overnight.list');
    const mine = (list.tasks || []).find((t) => t.text === TONIGHT);
    if (!mine) fail('the task is not in the overnight queue on the computer', { tasks: list.tasks });
    await cmd('overnight.remove', { id: mine.id }).catch(() => {});
    step('queued for tonight');

    const long = await phone.cmd('agent.task', { text: 'Write a very long story about the sea, at least 400 words.', kind: 'ask' });
    const stop = await phone.cmd('agent.stop', {});
    const after = await phone.cmd('agent.status', {});
    if (after.task?.id !== long.id) fail('the long task is not the current one', { task: after.task });
    if (!stop.stopped && after.task.state === 'done') step('the model finished before Stop arrived', { ms: after.task.ended - after.task.started });
    else if (!stop.stopped || after.task.state !== 'stopped') fail('Stop from the phone did not end the task', { stop, task: after.task });
    else step('stopped from the phone');

    const view = await phone.cmd('agent.view', { width: 480 }).then((v) => v, (e) => e);
    if (view instanceof Error) {
      if (!['unavailable', 'internal', 'no_capture'].includes(view.code)) fail(`the screen view failed: ${view.code} ${view.message}`);
      detail.view = `skipped: this runner cannot take a screen shot (${view.code})`;
    } else {
      const png = Buffer.from(view.png, 'base64');
      const v = checkPng(png);
      if (!v.ok || png.length > 1024 * 1024) fail(`the screen view is not a small valid PNG: ${v.error || png.length}`);
      fs.writeFileSync(path.join(dir, 'view.png'), png);
      detail.view = { width: view.width, height: view.height, bytes: png.length };
    }
    step('screen view', { view: detail.view });

    const clear = wire.filter((f) => f.includes(QUESTION) || f.includes(TONIGHT));
    if (clear.length) fail('the text of a task travelled in clear on the phone pipe', { frames: clear.length });
    step('private', { frames: wire.length });
  } finally {
    offPipe?.();
    try { phone?.close?.(); } catch { /* closed */ }
    await cmd('phoneagent.set', { enabled: false }).catch(() => {});
    if (deviceId) await cmd('phone.revoke', { deviceId }).catch(() => {});
  }
  return { ok: true, detail };
}
