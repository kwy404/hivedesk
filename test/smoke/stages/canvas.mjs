// Smoke stage "canvas": the live build canvas (src/canvas) while the developer crew of the PACKAGED app builds a
// one page site with the model CI loads. It checks the real thing, not an animation:
//   1. the crew job ends done and the project folder has the page (an .html file) the crew wrote;
//   2. canvas.step frames came live while it built: write steps with the agent (name, role, color) and the file;
//   3. canvas.timeline of the job lists those steps, its agents and files (each written file of the folder is
//      there) and the entry page;
//   4. the canvas frame server (its own 127.0.0.1 origin) serves the entry page as it is on disk with the canvas
//      bridge added, and the version right after the first write of a file (/__v/<seq>/<path>, the replay);
//   5. a click on the canvas becomes a change request for an agent (canvas.ask with a CSS target): it is
//      accepted as a note or a new job with an agent chosen, and canvas.asked comes live.
import http from 'node:http';
import { tools, collect, waitUntil } from '../lib/stage.mjs';
import { startJob } from '../lib/crew.mjs';

const REQUEST = 'Crie um site de uma página só para a padaria Crumb: index.html com título, uma lista de três pães e o horário de funcionamento, e style.css com as cores da página.';

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', text: Buffer.concat(c).toString('utf8') })); }).on('error', reject);
  });
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  await ctx.client.connect();
  const steps = collect(ctx.client, (type, d) => (type === 'canvas.step' ? d : type === 'canvas.asked' ? { asked: d } : null));
  let job = null;
  try {
    const info = await cmd('canvas.info', {});
    detail.info = info;
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(info.origin || '')) fail('the canvas frame server is not listening on its own 127.0.0.1 origin', info);

    job = await startJob(ctx, REQUEST, { minutes: 35 });
    const end = await job.done;
    const files = (await ctx.client.getJson('/api/files')).files || [];
    const written = files.map((f) => f.path);
    detail.job = { id: job.jobId, status: end.status, seconds: end.seconds, summary: String(end.summary || end.error || '').slice(0, 300), files: written };
    if (end.status !== 'done') fail(`the crew job ended ${end.status}: ${end.error || end.summary || ''}`, detail.job);
    const html = written.filter((p) => /\.html?$/i.test(p));
    if (!html.length) fail('the crew wrote no HTML page', detail.job);

    /* live steps */
    const live = steps.list.filter((s) => s.step && (!s.step.jobId || s.step.jobId === job.jobId));
    const writes = live.filter((s) => s.step.kind === 'write');
    detail.live = { steps: live.length, writes: writes.length, kinds: [...new Set(live.map((s) => s.step.kind))], agents: [...new Set(live.map((s) => s.agent?.name).filter(Boolean))] };
    if (!writes.length) fail('no canvas write step came live while the crew wrote files', detail.live);
    if (writes.some((s) => !s.agent?.id || !/^#[0-9a-f]{6}$/i.test(s.agent.color || '') || !s.step.path)) fail('a live canvas step has no agent, color or file', writes.slice(0, 3));

    /* the timeline */
    const tl = await cmd('canvas.timeline', { jobId: job.jobId });
    const tlFiles = (tl.files || []).map((f) => f.path);
    detail.timeline = { steps: (tl.steps || []).length, agents: (tl.agents || []).map((a) => a.name || a.id), files: tlFiles, entry: tl.entry };
    if (!tl.job || tl.job.id !== job.jobId) fail('canvas.timeline does not know the job', detail.timeline);
    const missing = written.filter((p) => writes.some((s) => s.step.path === p) && !tlFiles.includes(p));
    if (missing.length) fail(`the timeline misses files the crew wrote: ${missing.join(', ')}`, detail.timeline);
    if (!tl.entry || !/\.html?$/i.test(tl.entry)) fail('the timeline has no entry page', detail.timeline);

    /* the frame server */
    const origin = tl.origin || info.origin;
    const page = await get(`${origin}/${tl.entry.replace(/^\/+/, '')}`);
    detail.frame = { status: page.status, type: page.type, bytes: page.text.length, bridge: page.text.includes('/__canvas/bridge.js') };
    if (page.status !== 200 || !/text\/html/.test(page.type)) fail(`the canvas frame did not serve ${tl.entry}`, detail.frame);
    if (!detail.frame.bridge) fail('the canvas frame page has no canvas bridge', detail.frame);
    const first = (tl.steps || []).find((s) => s.kind === 'write' && /\.html?$/i.test(s.path || ''));
    if (first) {
      const v = await get(`${origin}/__v/${first.seq}/${first.path}`);
      detail.frame.replay = { seq: first.seq, path: first.path, status: v.status, bytes: v.text.length };
      if (v.status !== 200 || !v.text.trim()) fail(`the replay of ${first.path} at step ${first.seq} is empty`, detail.frame.replay);
    }
    const bridge = await get(`${origin}/__canvas/bridge.js`);
    if (bridge.status !== 200 || !bridge.text.length) fail('the canvas bridge script is not served', { status: bridge.status });

    /* a click becomes a change request */
    const ask = await cmd('canvas.ask', { text: 'Deixe o título maior.', jobId: job.jobId, path: tl.entry, target: { css: 'h1', label: 'Título', text: 'Crumb' } });
    detail.ask = ask;
    if (!['note', 'job'].includes(ask.mode) || !ask.workerId) fail('canvas.ask did not hand the change to an agent', ask);
    const asked = await waitUntil(() => steps.list.find((s) => s.asked), 10000, 200);
    if (!asked && ctx.client.wsState === 'open') fail('canvas.asked did not come live');
    if (ask.mode === 'job' && ask.jobId) await cmd('job.cancel', { jobId: ask.jobId }).catch(() => {});
    ctx.log(`crew job done in ${end.seconds} s, ${written.length} files, ${writes.length} live write steps by ${detail.live.agents.join(', ')}, frame ${tl.entry} served with the bridge, change request to ${ask.workerId} (${ask.mode})`);
    return { ok: true, detail };
  } finally {
    steps.off();
    await job?.stop();
  }
}
