// Session recording in the viewer window: MediaRecorder on the remote screen's video (and audio, when the
// host shares it) writes WebM pieces that go to the engine in order (POST /api/remote/record?id=), which keeps
// them in one file under <home>/remote/recordings (src/remote/record.js). The host is told that the session
// is being recorded. Nothing leaves this computer.
//
// startRecording(stream, { sessionId }) -> { id, name, stop(): Promise<{ path, bytes, valid }>, state() }

import * as net from '../js/net.js';

const TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];

/** The first recording type this browser supports, or ''. */
export function pickType(can = (t) => (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported ? MediaRecorder.isTypeSupported(t) : false)) {
  return TYPES.find((t) => { try { return can(t); } catch { return false; } }) || '';
}

async function defaultUpload(id, blob) {
  const res = await fetch(net.withToken(`/api/remote/record?id=${encodeURIComponent(id)}`), {
    method: 'POST',
    headers: { 'x-hivedesk-upload': '1', 'content-type': 'application/octet-stream', ...(net.token ? { authorization: `Bearer ${net.token}` } : {}) },
    body: blob
  });
  if (!res.ok) {
    let msg = String(res.status);
    try { msg = (await res.json()).error.message; } catch { /* status only */ }
    throw new Error(msg);
  }
}

/**
 * Records a MediaStream into a file on this computer.
 * @param {MediaStream} stream
 * @param {{ sessionId: string, timeslice?: number, command?: Function, upload?: Function, Recorder?: any, type?: string }} o
 */
export async function startRecording(stream, o) {
  const command = o.command || ((type, data) => net.command(type, data));
  const upload = o.upload || defaultUpload;
  const Rec = o.Recorder || globalThis.MediaRecorder;
  if (!Rec) throw Object.assign(new Error('this window cannot record video'), { code: 'unsupported' });
  const type = o.type ?? pickType();
  const started = await command('remote.record.start', { sessionId: o.sessionId, mime: type || 'video/webm' });
  const rec = new Rec(stream, type ? { mimeType: type, videoBitsPerSecond: 2_500_000 } : {});
  let chain = Promise.resolve();
  let failed = null;
  let pieces = 0;
  rec.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return;
    pieces++;
    chain = chain.then(() => upload(started.id, e.data)).catch((err) => { failed = failed || err; });
  };
  const stopped = new Promise((resolve) => { rec.onstop = resolve; });
  rec.start(o.timeslice || 1000);
  // A track that ends (the host stopped sharing) ends the recording too.
  for (const tr of stream.getTracks?.() || []) tr.addEventListener?.('ended', () => { if (rec.state !== 'inactive') rec.stop(); });
  let result = null;
  return {
    id: started.id,
    name: started.name,
    state: () => (result ? 'done' : rec.state),
    async stop() {
      if (result) return result;
      if (rec.state !== 'inactive') rec.stop();
      await stopped;
      await chain;
      result = await command('remote.record.stop', { id: started.id });
      if (failed) result = { ...result, error: String(failed.message || failed) };
      result.pieces = pieces;
      return result;
    }
  };
}
