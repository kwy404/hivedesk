// The "Olha essa tela" plug-in (loaded by src/index.js after vision and live).
//
// Commands (the person at this computer only; never a guest, a peer or the crew):
//   look.screen { target?: 'screen'|'window'|'region', region?: {x,y,w,h}, question?, lang?, draw? }
//               -> { id, kind, title, opinion, verdict, points, overlay, drawn, via, target, image? } | { refused } | error private
//   look.watch.start { talk?: 'quiet'|'normal'|'chatty', lang? }   "assiste comigo", visibly on
//   look.watch.stop  {}
//   look.status      {}  -> { vision, ocr, overlay, watch, talk }
//   look.clear       {}  removes the marks from the screen
// The global hotkey (Ctrl+Alt+O), the floating assistant button and the tray item arrive as live.hotkey
// { id: 'look' }: the window in front at that moment is looked at at once, and the answer goes to the main
// window as look.done { result | error }.
// Live frames: look.state, look.result, look.done, look.watch, look.comment.
import { createLook, LookError, TALK } from './engine.js';
import { frontWindow } from './window.js';

const PASS = ['bad_request', 'forbidden', 'private', 'needs_vision', 'no_model', 'no_capture', 'conflict'];

/** Registers the commands. */
export function registerLook({ server, engine, bus }) {
  const wrap = (fn) => async (d, _client, ctx) => {
    if (d && typeof d === 'object' && d.as) throw new LookError('forbidden', 'only the person at this computer');
    const kind = ctx?.origin?.kind;
    if (kind && kind !== 'user' && kind !== 'system') throw new LookError('forbidden', 'only the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      throw new LookError(PASS.includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  };
  let busy = false;
  const look = async (d) => {
    if (busy) throw new LookError('conflict', 'already looking');
    busy = true;
    try { return await engine.look(d); } finally { busy = false; }
  };
  server.command('look.screen', wrap(async (d) => {
    let r;
    try { r = await look({ target: d.target, region: d.region, question: d.question, lang: d.lang, draw: d.draw }); } catch (err) {
      if (d.announce) bus?.live?.('look.done', { error: { code: err.code || 'failed', message: String(err.message || err) }, via: 'tray' });
      throw err;
    }
    // a look started from the tray reaches the main window as a frame too
    if (d.announce) bus?.live?.('look.done', { result: r, via: 'tray' });
    return r;
  }));
  server.command('look.watch.start', wrap((d) => engine.watchStart(d)));
  server.command('look.watch.stop', wrap(() => engine.watchStop()));
  server.command('look.status', wrap(() => engine.status()));
  server.command('look.clear', wrap(() => engine.clear()));
  return { look };
}

/** The plug-in entry. */
export default function lookPlugin({ bus, scheduler, server, vision = null, live = null }) {
  const osinfo = import('../wow/osinfo.js').catch(() => ({}));
  const screen = import('../control/screen.js').catch(() => ({}));
  const engine = createLook({
    capture: async (opts) => {
      const m = await screen;
      if (!m.captureScreen) throw new LookError('no_capture', 'screen capture is not available in this build');
      try { return await m.captureScreen(opts); } catch (err) { throw new LookError(err.code === 'no_capture' ? 'no_capture' : 'internal', String(err.message || err)); }
    },
    scale: async () => { const m = await screen; const d = await m.listDisplays?.().catch(() => []); return (d || []).find((x) => x.primary)?.scale || 1; },
    window: async () => { const m = await osinfo; return m.activeWindow ? m.activeWindow() : null; },
    front: () => frontWindow(),
    ocr: async (png) => { const m = await osinfo; if (!m.systemOcr?.()) throw Object.assign(new Error('no OCR'), { code: 'no_ocr' }); return m.ocrPng(png); },
    vision,
    turn: scheduler ? (req) => scheduler.turn(req) : null,
    overlay: live?.overlay || null,
    live: (type, data) => { try { bus.live(type, data); } catch { /* no window */ } }
  });
  const { look } = registerLook({ server, engine, bus });
  // the hotkey, the floating assistant and the tray: the window in front right now
  const off = bus?.onLive?.((type, data) => {
    if (type !== 'live.hotkey' || data?.id !== 'look') return;
    look({ target: data.target === 'screen' ? 'screen' : 'window', lang: data.lang })
      .then((result) => bus.live('look.done', { result, via: 'hotkey' }))
      .catch((err) => bus.live('look.done', { error: { code: err.code || 'failed', message: String(err.message || err) }, via: 'hotkey' }));
  });
  return { ...engine, talk: Object.keys(TALK), close() { off?.(); engine.close(); } };
}
