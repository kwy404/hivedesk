// The live mode plug-in of the engine (same shape as src/voice/index.js voicePlugin).
//
// Commands (local user only; a guest of a shared session never reaches them):
//   live.start    { lang? }                    turns live mode on: watch the screen, overlay, "live" badge
//   live.stop     {}                           stops everything at once (also the stop hotkey and the tray)
//   live.say      { text, lang?, mode? }       what the user said (speech to text in the UI) or typed.
//                                              mode 'teach' (show me how) or 'do' (do it for me); without
//                                              mode it is guessed from the words. Answers { accepted, mode }.
//   live.status   {}                           state, frame rate, overlay support per OS, settings
//   live.voice    { on }                       the user started or stopped talking (the tutor goes quiet)
//   live.spoken   { id }                       the UI finished saying live.say frame id
//   live.settings { hotkeys?, handsFree?, wake?, autostart? }
//   live.action   { id }                       the floating assistant asks the main window to do something
//                                              ('screenshot', 'talk', 'stop', 'open'): sent on as live.hotkey
//   live.hotkeys  {}                           registers the global hotkeys now -> { windows, linux: { ok, ids, failed, reason } }
//   live.selection {}                          the text selected in the app in front -> { text, via, reason? }
// The quick ask hotkey (ask, Ctrl+Alt+Space) reads the selected text of the app in front first and sends it
// along: live.hotkey { id: 'ask', selection, via }.
// Live frames (bus.live): live.state, live.transcript, live.step, live.say { id, text, lang }, live.hush,
//   live.listen { for }, live.annotate { image, width, height, display, cmds, mascot }, live.confirm,
//   live.control, live.hotkey { id }, live.refused, live.error.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOverlay } from './overlay.js';
import { createLiveSession, pace } from './session.js';
import { createVoiceControl, classifyIntent } from './voicecontrol.js';
import { DEFAULT_HOTKEYS, parseHotkey } from './protocol.js';
import { setAutostart, autostartOn } from './autostart.js';
import { LANGS, sayer } from './strings.js';
import { createLinuxHotkeys } from './hotkeys.js';
import { readSelection } from './selection.js';

export class LiveError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** What the floating assistant may ask the main window to do (live.action). */
export const WIDGET_ACTIONS = Object.freeze(['screenshot', 'talk', 'stop', 'open']);
const DEFAULT_SETTINGS = Object.freeze({ hotkeys: DEFAULT_HOTKEYS, handsFree: true, wake: false, autostart: false });

/** Loads the control and vision modules of the other helpers when they are there. */
async function loadDeps(given = {}) {
  const tryImport = async (p) => { try { return await import(p); } catch { return {}; } };
  const screen = given.captureScreen ? {} : await tryImport('../control/screen.js');
  const input = given.createInput ? {} : await tryImport('../control/input.js');
  const gate = given.classifyAction ? {} : await tryImport('../control/gate.js');
  const loop = given.runControl ? {} : await tryImport('../control/loop.js');
  const decide = given.decideWithVision ? {} : await tryImport('../control/decide.js');
  const vision = given.createVision ? {} : await tryImport('../vision/index.js');
  const files = given.tools ? {} : await tryImport('../control/organize.js');
  return {
    captureScreen: given.captureScreen || screen.captureScreen,
    listDisplays: given.listDisplays || screen.listDisplays,
    createInput: given.createInput || input.createInput,
    classifyAction: given.classifyAction || gate.classifyAction,
    runControl: given.runControl || loop.runControl,
    decideWithVision: given.decideWithVision || decide.decideWithVision,
    createVision: given.createVision || vision.createVision,
    tools: given.tools || null,
    createFileTools: files.createFileTools || null
  };
}

/**
 * The engine side of live mode, without the WebSocket server (unit tested).
 * @param {{ home: string, bus: any, deps?: object, overlay?: any, platform?: string, hardware?: object, timers?: object, log?: Function, speakMs?: (text: string) => number }} o
 */
export function createLiveEngine(o) {
  const log = o.log || (() => {});
  const file = path.join(o.home, 'live.json');
  const live = (type, data) => { try { o.bus.live(type, data); } catch (err) { log(`live frame: ${err.message}`); } };
  let settings = (() => {
    try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return { ...DEFAULT_SETTINGS, ...s, hotkeys: { ...DEFAULT_HOTKEYS, ...(s.hotkeys || {}) } }; } catch { return { ...DEFAULT_SETTINGS }; }
  })();
  let depsP = null;
  const deps = () => (depsP ||= loadDeps(o.deps));
  let vision = null;
  let input = null;
  let session = null;
  let control = null;
  let lang = 'en';
  let sayId = 0;
  const speaking = new Map();
  let listener = null;
  const speakMs = o.speakMs || ((t) => Math.min(30000, 1500 + t.length * 75));

  let lastFrame = null;
  const overlay = o.overlay || createOverlay({
    platform: o.platform,
    listDisplays: async () => (await deps()).listDisplays?.() || [],
    hotkeys: settings.hotkeys,
    onHotkey: (id) => onHotkey(id),
    onFallback: ({ cmds, mascot }) => {
      // no native overlay: draw the same commands on the last screenshot, inside the app
      const f = session?.lastFrame || lastFrame;
      if (!f?.png || (!cmds.length && mascot?.state !== 'pointing')) return;
      live('live.annotate', { image: `data:image/png;base64,${f.png.toString('base64')}`, width: f.width, height: f.height, display: f.display || { x: 0, y: 0, w: f.width, h: f.height }, cmds, mascot });
    },
    log
  });

  // Linux X11 has no hotkeys in its overlay helper: a small grab helper does it (src/live/hotkeys.js).
  const platform = o.platform || process.platform;
  const makeKeys = typeof o.linuxHotkeys === 'function' ? o.linuxHotkeys : (platform === 'linux' && !o.overlay ? (x) => createLinuxHotkeys({ ...x, log }) : null);
  const linuxKeys = makeKeys ? makeKeys({ onHotkey: (id) => onHotkey(id) }) : null;
  const selection = o.readSelection || readSelection;

  function onHotkey(id) {
    if (id === 'ask') {
      // the selected text of the app in front, read before the main window takes the focus
      Promise.resolve().then(() => selection()).catch(() => ({ text: '', via: null, reason: 'failed' }))
        .then((sel) => live('live.hotkey', { id, selection: sel.text || '', via: sel.via || null, ...(sel.reason ? { reason: sel.reason } : {}) }));
      return;
    }
    live('live.hotkey', { id });
    if (id === 'stop') stop();
    else if (id === 'talk' && (!session || session.state === 'off')) start({ lang }).catch((err) => live('live.error', { code: err.code || 'start_failed', message: err.message }));
  }

  /** Speaks through the UI (Piper or the system voice there); resolves when the UI says it is done. */
  function speak(text) {
    const id = ++sayId;
    live('live.say', { id, text, lang });
    return new Promise((resolve) => {
      const t = setTimeout(() => { speaking.delete(id); resolve(); }, speakMs(text));
      t.unref?.();
      speaking.set(id, () => { clearTimeout(t); speaking.delete(id); resolve(); });
    });
  }
  function stopSpeaking() {
    live('live.hush', {});
    for (const done of [...speaking.values()]) done();
  }

  /** The next thing the user says (for a yes or no). */
  function listen({ timeoutMs = 15000 } = {}) {
    if (listener) listener.resolve('');
    live('live.listen', { for: 'confirm' });
    return new Promise((resolve) => {
      const t = setTimeout(() => { if (listener?.resolve === done) listener = null; resolve(''); }, timeoutMs);
      t.unref?.();
      const done = (text) => { clearTimeout(t); if (listener?.resolve === done) listener = null; resolve(text); };
      listener = { resolve: done };
    });
  }

  async function capture() {
    const d = await deps();
    if (!d.captureScreen) throw new LiveError('no_capture', 'screen capture is not available in this build');
    lastFrame = await d.captureScreen();
    return lastFrame;
  }

  async function ensureVision() {
    if (vision) return vision;
    const d = await deps();
    if (o.vision) { vision = o.vision; return vision; }
    if (!d.createVision) throw new LiveError('no_vision', 'the vision model is not available in this build');
    vision = d.createVision({ home: o.home, bus: o.bus, log });
    return vision;
  }

  // Bumps on every stop: a start still loading the vision model when the person stops does not come back on.
  let stopGen = 0;
  async function start(d = {}) {
    if (LANGS.includes(d.lang)) lang = d.lang;
    if (session && session.state !== 'off') return status();
    const gen = stopGen;
    const v = await ensureVision();
    if (gen !== stopGen) return status();
    const p = pace(o.hardware || { cpus: os.cpus().length, ramBytes: os.totalmem() });
    session = createLiveSession({
      capture, vision: v, overlay, speak, stopSpeaking, lang, weak: p.weak, fps: p.fps,
      emit: live, timers: o.timers, log
    });
    await session.start();
    if (gen !== stopGen) { session.stop(); return status(); }
    if (settings.hotkeys) overlay.setHotkeys?.(settings.hotkeys)?.catch?.(() => {});
    badge();
    return status();
  }

  /** The pill at the top of the screen: "controlling the PC" while control runs, "Live" while live mode is on. */
  function badge() {
    const s = sayer(lang);
    const on = !!control?.running || (session && session.state !== 'off');
    Promise.resolve(overlay.badge?.(on, control?.running ? s('live.ctl.bar') : s('live.ui.badge'))).catch(() => {});
  }

  function stop() {
    stopGen++;
    control?.stop();
    session?.stop();
    stopSpeaking();
    if (listener) listener.resolve('');
    overlay.clear();
    overlay.mascot({ hide: true });
    Promise.resolve(overlay.badge?.(false)).catch(() => {});
    live('live.state', { state: 'off' });
    return status();
  }

  async function ensureControl() {
    if (control) return control;
    const d = await deps();
    const v = await ensureVision();
    if (!input && d.createInput) { try { input = d.createInput(); input.onStop?.(() => stop()); } catch (err) { log(`live input: ${err.message}`); } }
    const tools = d.tools || (d.createFileTools ? d.createFileTools({ home: o.userHome, liveHome: o.home, lang: () => lang }) : null);
    const emit = (type, data) => {
      live(type, data);
      if (type === 'live.control' && (data.phase === 'start' || data.phase === 'end')) setTimeout(badge, 0);
    };
    control = createVoiceControl({
      runControl: d.runControl, decide: d.decideWithVision ? d.decideWithVision(v) : null, input, capture,
      tools, classifyAction: d.classifyAction, speak, listen, overlay, emit, lang, log
    });
    return control;
  }

  /** What the user said. Runs in the background; answers at once with the mode. */
  async function heard(d = {}) {
    const text = String(d.text || '').trim().slice(0, 2000);
    if (LANGS.includes(d.lang)) lang = d.lang;
    if (listener) { listener.resolve(text); return { accepted: true, mode: 'answer' }; }
    if (!text) { session?.voice(false); return { accepted: false, mode: null }; }
    const mode = d.mode === 'do' || d.mode === 'teach' ? d.mode : classifyIntent(text);
    if (mode === 'do') {
      const c = await ensureControl();
      session?.voice(false);
      c.run(text).catch((err) => live('live.error', { code: 'control_failed', message: err.message }));
      return { accepted: true, mode };
    }
    if (!session || session.state === 'off') await start({ lang });
    session.heard(text).catch((err) => live('live.error', { code: 'tutor_failed', message: err.message }));
    return { accepted: true, mode };
  }

  function status() {
    const sup = overlay.support?.() || null;
    return {
      ...(session ? session.status() : { state: 'off' }),
      control: !!control?.running,
      overlay: { native: sup ? !!sup.native : null, kind: sup?.kind || null, reason: sup?.reason || null, hotkeys: !!sup?.hotkeys },
      settings,
      lang
    };
  }

  async function setSettings(d = {}) {
    const next = { ...settings };
    if (d.hotkeys && typeof d.hotkeys === 'object') {
      const hk = { ...settings.hotkeys };
      for (const k of Object.keys(DEFAULT_HOTKEYS)) {
        if (d.hotkeys[k] == null) continue;
        if (!parseHotkey(d.hotkeys[k])) throw new LiveError('bad_request', `not a valid hotkey: ${d.hotkeys[k]}`);
        hk[k] = String(d.hotkeys[k]).toLowerCase();
      }
      next.hotkeys = hk;
    }
    if (typeof d.handsFree === 'boolean') next.handsFree = d.handsFree;
    if (typeof d.wake === 'boolean') next.wake = d.wake;
    if (typeof d.autostart === 'boolean' && d.autostart !== settings.autostart) {
      const r = await (o.setAutostart || setAutostart)(d.autostart);
      if (!r.ok) throw new LiveError('internal', r.error || 'could not change the start with the system option');
      next.autostart = d.autostart;
    }
    settings = next;
    fs.mkdirSync(o.home, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    overlay.setHotkeys?.(settings.hotkeys)?.catch?.(() => {});
    linuxKeys?.set(settings.hotkeys).catch(() => {});
    return status();
  }

  /** Registers the global hotkeys early (Windows), so the widget hotkey works before live mode starts. */
  async function hotkeys() {
    const linux = linuxKeys ? await linuxKeys.set(settings.hotkeys).catch((err) => ({ ok: false, ids: [], failed: [], reason: err.message })) : null;
    const windows = (await overlay.available().catch(() => false)) ? !!(await (overlay.setHotkeys?.(settings.hotkeys) ?? false)) : false;
    return { windows, linux, hotkeys: settings.hotkeys };
  }

  return {
    start, stop, heard, status, setSettings, hotkeys, overlay,
    spoken: (d = {}) => { speaking.get(Number(d.id))?.(); return {}; },
    voice: (d = {}) => { session?.voice(!!d.on); return {}; },
    autostartOn: () => autostartOn(),
    /** A quick action of the floating assistant for the main window, sent on like a hotkey. */
    action: (d = {}) => {
      const id = String(d.id || '');
      if (!WIDGET_ACTIONS.includes(id)) throw new LiveError('bad_request', `unknown action: ${id}`);
      if (id === 'stop') stop();
      live('live.hotkey', { id });
      return {};
    },
    selection: () => selection(),
    close() { stop(); overlay.close(); linuxKeys?.close(); if (vision !== o.vision) vision?.close?.(); input?.close?.(); }
  };
}

function localOnly(d) {
  if (d && typeof d === 'object' && d.as) throw new LiveError('forbidden', 'live mode is for the person at this computer');
}

/** Registers the commands on the engine's server. */
export function registerLive({ server, engine, CommandErr = LiveError }) {
  const wrap = (fn) => async (d) => {
    localOnly(d);
    try { return await fn(d || {}); } catch (err) {
      throw new CommandErr(['bad_request', 'not_found', 'conflict', 'forbidden', 'timeout', 'no_vision', 'no_capture'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  };
  server.command('live.start', wrap((d) => engine.start(d)));
  server.command('live.stop', wrap(() => engine.stop()));
  server.command('live.say', wrap((d) => engine.heard(d)));
  server.command('live.status', wrap(async () => { try { await engine.overlay?.available?.(); } catch { /* unknown stays null */ } return engine.status(); }));
  server.command('live.voice', wrap((d) => engine.voice(d)));
  server.command('live.spoken', wrap((d) => engine.spoken(d)));
  server.command('live.settings', wrap((d) => engine.setSettings(d)));
  server.command('live.action', wrap((d) => engine.action(d)));
  server.command('live.hotkeys', wrap(() => engine.hotkeys()));
  server.command('live.selection', wrap(() => engine.selection()));
}

/** The plug-in entry: same shape as src/voice/index.js. */
export default function livePlugin({ bus, server, config = {}, vision = null }) {
  if (!config.home) return null;
  const engine = createLiveEngine({ home: path.join(config.home, 'live'), bus, vision });
  registerLive({ server, engine });
  // the desktop app registers the global hotkeys at once (the widget hotkey works before live mode)
  if (process.env.HIVEDESK_DESKTOP === '1') engine.hotkeys().catch(() => {});
  return engine;
}
