// A developer crew job for the smoke stages (canvas, chatdev): job.create on the engine's project folder, every
// approval and proposed brief answered yes (as a person who trusts the crew would), then the job's end read from
// /api/state. Returns { jobId, done: Promise<job>, stop() }.
import { collect, sleep } from './stage.mjs';

const ENDED = ['done', 'failed', 'cancelled'];

export async function startJob(ctx, request, { minutes = 30, lang = 'pt-BR' } = {}) {
  const { client } = ctx;
  await client.connect();
  let jobId = null;
  const answered = new Set();
  // approvals and briefs come as bus events (kind 'event')
  const watch = collect(client, (type, d) => {
    if (type === 'approval.requested' && d?.approval?.id && !answered.has(d.approval.id)) {
      answered.add(d.approval.id);
      client.command('approval.resolve', { approvalId: d.approval.id, approved: true, note: 'smoke' }).catch(() => {});
      return { type, id: d.approval.id };
    }
    if (type === 'brief.proposed' && jobId && !answered.has(`brief:${jobId}`)) {
      answered.add(`brief:${jobId}`);
      client.command('brief.approve', { jobId, use: 'refined' }).catch(() => {});
      return { type };
    }
    return null;
  });
  const r = await client.command('job.create', { request, refine: false, approval: false, lang });
  jobId = r.jobId;
  const t0 = Date.now();
  const done = (async () => {
    const end = Date.now() + minutes * 60 * 1000;
    let last = null;
    while (Date.now() < end) {
      const st = await client.getJson('/api/state').catch(() => null);
      const job = st?.jobs?.find((j) => j.id === jobId);
      if (job) last = job;
      if (job?.status === 'awaiting_brief' && !answered.has(`brief:${jobId}`)) {
        answered.add(`brief:${jobId}`);
        await client.command('brief.approve', { jobId, use: 'refined' }).catch(() => {});
      }
      for (const a of st?.approvals || []) {
        if (a?.id && !answered.has(a.id)) { answered.add(a.id); await client.command('approval.resolve', { approvalId: a.id, approved: true, note: 'smoke' }).catch(() => {}); }
      }
      if (job && ENDED.includes(job.status)) return { ...job, seconds: Math.round((Date.now() - t0) / 1000) };
      await sleep(2000);
    }
    throw Object.assign(new Error(`the crew job did not end within ${minutes} minutes (last status ${last?.status || 'unknown'})`), { detail: { job: last } });
  })();
  done.catch(() => {});
  return {
    jobId,
    done,
    approvals: () => watch.list.filter((x) => x.type === 'approval.requested').length,
    stop: async () => { watch.off(); },
    cancel: () => client.command('job.cancel', { jobId }).catch(() => {})
  };
}
