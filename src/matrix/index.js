// The Matrix plug-in of the engine: autonomous missions in the background with a team of sub-agents, the mission
// control commands, questions before irreversible actions, and scheduled missions. Same shape as src/voice/index.js.
//
// Commands (local user only):
//   matrix.start     { goal }                 { mission }       starts at once, progress comes as live frames
//   matrix.list      {}                       { missions }
//   matrix.get       { id }                   { mission }       every step output and the whole log
//   matrix.pause     { id }  matrix.resume { id }  matrix.cancel { id }  matrix.remove { id }
//   matrix.confirm   { confirmId, yes }       the answer to a question
//   matrix.pending   {}                       { questions }
//   matrix.file      { id, name }             { name, text, bytes } a file the mission made (text, up to 1 MB)
//   matrix.resources {}                       { running, memory, turns, tokens, cpus, load }
//   matrix.schedule.list {} | .add { goal, every, time, weekday? } | .update { id, ... } | .remove { id }
// Route: GET /api/matrix/file?id=&name=[&download=1]
// Live frames: matrix.mission (summary), matrix.log { id, entry }, matrix.ended, matrix.removed, matrix.confirm,
//   matrix.confirm.closed, matrix.schedules.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMissions, MatrixError } from './missions.js';
import { createSchedules } from './schedule.js';
import { createConfirmHub } from '../mcp/confirm.js';

const MAX_TEXT = 1024 * 1024;
const MIME = { md: 'text/markdown', txt: 'text/plain', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', csv: 'text/csv', svg: 'image/svg+xml', xml: 'application/xml' };

/**
 * The engine side without the server.
 * @param {{ home: string, scheduler?: { turn: Function }, turn?: Function, mcp?: object | null, control?: object | null,
 *           bus?: { live: Function }, now?: () => number, concurrency?: number, tickMs?: number, confirmTimeoutMs?: number }} o
 */
export function createMatrix(o) {
  const live = (type, data) => { try { o.bus?.live(type, data); } catch { /* a viewer must not break Matrix */ } };
  const hub = createConfirmHub({ live, frame: 'matrix.confirm', prefix: 'x', timeoutMs: o.confirmTimeoutMs ?? 30 * 60_000 });
  const turn = o.turn || ((req) => o.scheduler.turn(req));
  // The MCP plug-in object (src/mcp/index.js) or a bare manager: either has listEnabledTools/callTool.
  const mcp = o.mcp ? (o.mcp.manager || o.mcp) : null;
  const missions = createMissions({ home: o.home, turn, mcp, control: o.control || null, confirm: (req, x) => hub.ask(req, x), live, now: o.now, concurrency: o.concurrency });
  const schedules = createSchedules({ home: o.home, start: (d) => missions.start(d), now: o.now, live, tickMs: o.tickMs });
  return {
    missions, schedules, hub,
    readFile(id, name) {
      const f = missions.filePath(id, name);
      const st = fs.statSync(f);
      if (st.size > MAX_TEXT) return { name, bytes: st.size, text: null, tooBig: true };
      return { name, bytes: st.size, text: fs.readFileSync(f, 'utf8') };
    },
    resources() { return { ...missions.resources(), cpus: os.cpus()?.length || 1, load: os.loadavg()[0], freeMemory: os.freemem(), totalMemory: os.totalmem() }; },
    async close() { schedules.stop(); hub.clear(); await missions.close(); }
  };
}

function localOnly(type, fn) {
  return async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw new MatrixError('forbidden', `${type} is for the person at this computer`);
    try { return await fn(d && typeof d === 'object' ? d : {}); } catch (err) {
      if (err instanceof MatrixError) throw err;
      throw new MatrixError(typeof err?.code === 'string' && /^[a-z][a-z_]{1,40}$/.test(err.code) ? err.code : 'internal', String(err?.message || err));
    }
  };
}

/** The plug-in entry. mcp: the object src/mcp/index.js returns; control: the object src/control/plugin.js returns. */
export default function matrixPlugin({ bus, scheduler, server, config = {}, mcp = null, control = null } = {}) {
  if (!config.home) return null;
  const mx = createMatrix({ home: config.home, scheduler, bus, mcp, control });
  const cmd = (type, fn) => server.command(type, localOnly(type, fn), { local: true });
  cmd('matrix.start', (d) => ({ mission: mx.missions.start(d) }));
  cmd('matrix.list', () => ({ missions: mx.missions.list() }));
  cmd('matrix.get', (d) => ({ mission: mx.missions.get(d.id) }));
  cmd('matrix.pause', (d) => ({ mission: mx.missions.pause(d.id) }));
  cmd('matrix.resume', (d) => ({ mission: mx.missions.resume(d.id) }));
  cmd('matrix.cancel', (d) => ({ mission: mx.missions.cancel(d.id) }));
  cmd('matrix.remove', (d) => mx.missions.remove(d.id));
  cmd('matrix.confirm', (d) => mx.hub.answer(d.confirmId, d.yes === true));
  cmd('matrix.pending', () => ({ questions: mx.hub.list() }));
  cmd('matrix.file', (d) => mx.readFile(d.id, d.name));
  cmd('matrix.resources', () => mx.resources());
  cmd('matrix.schedule.list', () => ({ schedules: mx.schedules.list() }));
  cmd('matrix.schedule.add', (d) => ({ schedule: mx.schedules.add(d) }));
  cmd('matrix.schedule.update', (d) => ({ schedule: mx.schedules.update(String(d.id || ''), d) }));
  cmd('matrix.schedule.remove', (d) => mx.schedules.remove(String(d.id || '')));

  server.route('GET', '/api/matrix/file', (req, res, url) => {
    const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:" };
    let file;
    try { file = mx.missions.filePath(url.searchParams.get('id'), url.searchParams.get('name')); } catch {
      res.writeHead(404, { 'content-type': 'application/json', ...head });
      return res.end('{"error":{"code":"not_found"}}');
    }
    const name = path.basename(file);
    const ext = name.split('.').pop().toLowerCase();
    const st = fs.statSync(file);
    const download = url.searchParams.get('download') === '1';
    res.writeHead(200, {
      // Mission files are shown as text unless downloaded, so a made up page never runs scripts here.
      'content-type': download ? (MIME[ext] || 'application/octet-stream') : 'text/plain; charset=utf-8', 'content-length': st.size, ...head,
      ...(download ? { 'content-disposition': `attachment; filename="${name.replace(/[^\w.() -]+/g, '_')}"` } : {})
    });
    fs.createReadStream(file).pipe(res);
  });
  mx.schedules.start();
  return mx;
}
