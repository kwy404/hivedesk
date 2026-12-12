// Smoke stage "wow-zairplane" (last of the wow stages, after they installed the voices): full airplane mode in
// the packaged app with the tiny real chat model. With airplane mode on, a download from the internet (a lesson
// link) must fail and be counted as blocked, "prepare" must refuse to download, and the self-check
// must really answer in the chat, speak and hear, and make a PDF and a Word file with the network blocked.
// Pictures and Wikipedia must work when they are installed, or be reported as missing (never as working).
// Airplane mode is turned off at the end, so the stages after this one have the network.
import { tools } from '../lib/stage.mjs';
import { ensureSpeech } from '../lib/speech.mjs';

export default async function stage(ctx) {
  const { log } = ctx;
  const { fail, cmd } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const sp = await ensureSpeech(ctx, { lang: 'en' });
  detail.speech = sp.skip || 'ready';
  try {
    let st = await cmd('wow.airplane.set', { on: true });
    if (!st.on) fail('airplane mode did not turn on', st);

    // the internet is blocked: a lesson link on another computer cannot be downloaded
    const before = (await cmd('wow.airplane.status', {})).blocked;
    let err = null;
    const c = await cmd('wow.course.make', { url: 'https://example.com/lesson.mp4', lang: 'en' });
    for (let i = 0; i < 60; i++) {
      const it = (await cmd('wow.course.get', { id: c.id })).course;
      if (it.state === 'error' || it.state === 'done') { err = it.error?.message || it.state; break; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    await cmd('wow.course.remove', { id: c.id }).catch(() => {});
    st = await cmd('wow.airplane.status', {});
    detail.blockedProbe = { error: err, blocked: st.blocked - before, recent: st.recent };
    if (!(st.blocked > before)) fail('a command that needs the internet was not blocked', detail);

    let refused = null;
    try { await cmd('wow.airplane.prepare', { yes: true, lang: 'en' }); } catch (e) { refused = e.code; }
    if (refused !== 'conflict') fail(`prepare downloaded with airplane mode on (${refused})`, detail);

    // the self-check
    const t0 = Date.now();
    const rep = await cmd('wow.airplane.check', { lang: 'en' }, 40 * 60 * 1000);
    detail.ms = Date.now() - t0;
    detail.results = Object.fromEntries(rep.results.map((r) => [r.id, `${r.state}${r.detail ? `: ${String(r.detail).slice(0, 80)}` : ''}${r.missing ? ` (${r.missing.what})` : ''}`]));
    detail.blockedDuringCheck = { count: rep.blocked, hosts: rep.hosts };
    const by = Object.fromEntries(rep.results.map((r) => [r.id, r]));
    for (const id of ['chat', 'files']) if (by[id]?.state !== 'ok') fail(`the ${id} check did not work offline`, detail);
    if (!sp.skip && by.voice?.state !== 'ok') fail('the voice check did not work offline', detail);
    // a virtual Mac's graphics chip cannot make pictures online or offline: the check says so, which is right
    const virtualGpu = by.image?.state === 'failed' && /virtual machine/.test(String(by.image.detail || ''));
    if (virtualGpu) detail.imageSkipped = 'virtual Mac GPU';
    for (const id of ['image', 'wiki']) if (!(id === 'image' && virtualGpu) && !['ok', 'missing'].includes(by[id]?.state)) fail(`the ${id} check failed offline`, detail);
  } finally {
    await cmd('wow.airplane.set', { on: false }).catch(() => {});
  }
  const off = await cmd('wow.airplane.status', {});
  if (off.on || off.guard) fail('airplane mode did not turn off', off);
  log(`wow-zairplane: ${Object.entries(detail.results).map(([k, v]) => `${k} ${v.split(':')[0]}`).join(', ')}`);
  return { ok: true, detail };
}
