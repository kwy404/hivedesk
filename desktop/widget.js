// The floating assistant: when the main window is minimized or closed to the tray, the assistant orb stays
// on screen as a small always on top window (ui/live/widget.html) with a mic, a text box and quick actions.
// It can be dragged, snaps to the nearest screen edge, remembers where it was, and the global hotkey of
// live mode (ctrl+alt+h by default, Windows) shows or hides it.
//
// It is a second instance of the same window runtime (desktop/native.js launchNative) with its own small
// app folder: borderless, transparent where the runtime supports it, always on top, no taskbar button.
// Units: on Windows the runtime moves windows in physical pixels, elsewhere in points (see workarea.js),
// so a drag of CSS pixels is multiplied by devicePixelRatio on Windows only.
import fs from 'node:fs';
import path from 'node:path';
import { launchNative } from './native.js';
import { pickDisplay, validRect } from './workarea.js';
import { VERSION } from '../src/version.js';

export const SIZES = Object.freeze({ small: Object.freeze({ width: 84, height: 84 }), open: Object.freeze({ width: 320, height: 400 }) });
export const SNAP = 72;
export const MARGIN = 12;

/**
 * Where the widget lands after a drag: on the nearest side edge of its display's work area when it is
 * within `threshold` of it (left or right; top or bottom too when that one is nearer), always kept fully
 * inside the work area. Pure (unit tested).
 * @param {{ x: number, y: number, width: number, height: number }} rect
 * @param {Array<{ work: object, monitor?: object }>} displays
 * @returns {{ x: number, y: number, edge: 'left' | 'right' | 'top' | 'bottom' | null }}
 */
export function snapToEdge(rect, displays, { threshold = SNAP, margin = MARGIN, scale = 1 } = {}) {
  const list = (displays || []).filter((d) => validRect(d?.work));
  if (!list.length) return { x: Math.round(rect.x), y: Math.round(rect.y), edge: null };
  const d = pickDisplay(list.map((x) => ({ monitor: x.monitor || x.work, work: x.work, primary: !!x.primary, scale: x.scale || 1 })), rect) || list[0];
  const w = d.work;
  const m = Math.round(margin * scale);
  const th = threshold * scale;
  const clampX = (x) => Math.max(w.x + m, Math.min(w.x + w.width - rect.width - m, x));
  const clampY = (y) => Math.max(w.y + m, Math.min(w.y + w.height - rect.height - m, y));
  let x = clampX(rect.x);
  let y = clampY(rect.y);
  const gaps = [
    ['left', rect.x - w.x],
    ['right', w.x + w.width - (rect.x + rect.width)],
    ['top', rect.y - w.y],
    ['bottom', w.y + w.height - (rect.y + rect.height)]
  ].sort((a, b) => a[1] - b[1]);
  const [edge, gap] = gaps[0];
  if (gap > th) return { x: Math.round(x), y: Math.round(y), edge: null };
  if (edge === 'left') x = w.x + m;
  else if (edge === 'right') x = w.x + w.width - rect.width - m;
  else if (edge === 'top') y = w.y + m;
  else y = w.y + w.height - rect.height - m;
  return { x: Math.round(x), y: Math.round(y), edge };
}

/** Where the widget opens the first time: the lower right corner of the primary work area. */
export function defaultPlace(displays, size = SIZES.small, scale = 1) {
  const d = (displays || []).find((x) => x.primary && validRect(x.work)) || (displays || []).find((x) => validRect(x?.work));
  if (!d) return { x: 40, y: 40 };
  const m = Math.round(MARGIN * 2 * scale);
  return { x: d.work.x + d.work.width - size.width - m, y: d.work.y + d.work.height - size.height - m * 4 };
}

/**
 * When the widget grows into its card, it opens toward the inside of the screen (a widget on the right
 * edge grows to the left, one at the bottom grows up). Pure.
 */
export function growRect(pos, from, to, displays) {
  const d = (displays || []).find((x) => validRect(x?.work) && pos.x >= x.work.x - from.width && pos.x < x.work.x + x.work.width) || (displays || [])[0];
  let x = pos.x;
  let y = pos.y;
  if (d && validRect(d.work)) {
    const midX = d.work.x + d.work.width / 2;
    const midY = d.work.y + d.work.height / 2;
    if (pos.x + from.width / 2 > midX) x = pos.x + from.width - to.width;
    if (pos.y + from.height / 2 > midY) y = pos.y + from.height - to.height;
    x = Math.max(d.work.x, Math.min(d.work.x + d.work.width - to.width, x));
    y = Math.max(d.work.y, Math.min(d.work.y + d.work.height - to.height, y));
  }
  return { x: Math.round(x), y: Math.round(y), width: to.width, height: to.height };
}

/** The widget's saved place and options (desktop/widget.json in the hivedesk home). */
export class WidgetStore {
  constructor(dir) { this.file = path.join(dir, 'widget.json'); }
  load() {
    try {
      const s = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { enabled: s.enabled !== false, x: Number.isFinite(s.x) ? s.x : undefined, y: Number.isFinite(s.y) ? s.y : undefined, edge: s.edge || null };
    } catch { return { enabled: true }; }
  }
  save(patch) {
    const next = { ...this.load(), ...patch };
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(next, null, 2)); } catch { /* not saved this time */ }
    return next;
  }
}

/** The runtime config of the widget window. */
export function widgetConfig({ url, pos, size = SIZES.small, version = VERSION }) {
  return {
    applicationId: 'io.github.kwy404.hivedesk.widget', version, defaultMode: 'window', port: 0,
    documentRoot: '/resources/', url, enableServer: true, enableNativeAPI: true,
    tokenSecurity: 'one-time', logging: { enabled: false, writeToLogFile: false },
    nativeAllowList: ['window.*'], globalVariables: {},
    modes: {
      window: {
        title: 'hivedesk', icon: '/resources/icons/appIcon.png',
        width: size.width, height: size.height, x: pos.x, y: pos.y,
        borderless: true, transparent: true, alwaysOnTop: true, resizable: false, maximizable: false,
        skipTaskbar: true, exitProcessOnClose: false, useSavedState: false, enableInspector: false, center: false, hidden: true
      }
    },
    cli: { binaryName: 'hivedesk-widget', resourcesPath: '/resources/' }
  };
}

/**
 * @param {{ home: string, binary: () => string | null, url: string, platform?: string, version?: string,
 *   displays?: () => Promise<any[] | null>, launch?: typeof launchNative, log?: (s: string) => void,
 *   onVisible?: (visible: boolean) => void }} o
 */
export function createWidget(o) {
  const platform = o.platform || process.platform;
  const log = o.log || (() => {});
  const store = new WidgetStore(path.join(o.home, 'desktop'));
  const launch = o.launch || launchNative;
  let win = null;
  let starting = null;
  let visible = false;
  let open = false;
  let pinned = false;
  let drag = null;
  let pageScreen = null; // { x, y, width, height } of the screen the page is on (points; macOS and Linux)
  let dpr = 1;

  async function displays() {
    if (o.displays) {
      const list = await o.displays().catch(() => null);
      if (list && list.length) return list;
    }
    return pageScreen ? [{ monitor: pageScreen, work: pageScreen, primary: true, scale: 1 }] : [];
  }
  const scale = () => (platform === 'win32' ? dpr : 1);
  const size = () => (open ? SIZES.open : SIZES.small);
  const physical = (s) => ({ width: Math.round(s.width * scale()), height: Math.round(s.height * scale()) });

  async function ensure() {
    if (win && !win.closed) return win;
    if (starting) return starting;
    starting = (async () => {
      const binary = o.binary();
      if (!binary) throw Object.assign(new Error('no window runtime'), { code: 'unsupported' });
      const saved = store.load();
      const list = await displays();
      const pos = Number.isFinite(saved.x) ? { x: saved.x, y: saved.y } : defaultPlace(list, physical(SIZES.small), scale());
      if (!Number.isFinite(saved.x)) store.save({ x: pos.x, y: pos.y });
      const w = await launch({
        binary, appDir: path.join(o.home, 'desktop', 'widget-app'),
        config: widgetConfig({ url: o.url, pos, size: SIZES.small, version: o.version })
      });
      w.on('exit', () => { if (win === w) { win = null; setVisible(false); } });
      w.on('windowClose', () => { hide().catch(() => {}); });
      win = w;
      return w;
    })();
    try { return await starting; } finally { starting = null; }
  }

  function setVisible(v) {
    if (visible === v) return;
    visible = v;
    try { o.onVisible?.(v); } catch { /* the listener must not break the widget */ }
  }

  async function show({ pin = false } = {}) {
    if (pin) pinned = true;
    if (!store.load().enabled && !pin) return false;
    const w = await ensure();
    for (const m of ['window.show', 'window.setAlwaysOnTop']) {
      try { await w.call(m, m === 'window.setAlwaysOnTop' ? { onTop: true } : {}); } catch (err) { log(`widget ${m}: ${err.message}`); }
    }
    setVisible(true);
    return true;
  }

  async function hide({ unpin = true } = {}) {
    if (unpin) pinned = false;
    if (open) await expand(false);
    if (win && !win.closed) { try { await win.call('window.hide'); } catch { /* hidden */ } }
    setVisible(false);
    return true;
  }

  async function position() {
    const [p, s] = await Promise.all([win.call('window.getPosition'), win.call('window.getSize')]);
    return { x: p.x, y: p.y, width: s.width, height: s.height };
  }

  /** Grows into the card (mic, text box, quick actions) or back to the orb. */
  async function expand(on) {
    if (!win || win.closed || open === !!on) return;
    const from = await position().catch(() => null);
    if (!from) return;
    const list = await displays();
    const to = physical(on ? SIZES.open : SIZES.small);
    // the small orb remembers its own place; the card grows from it toward the inside of the screen
    const r = on ? growRect(from, from, to, list) : { ...(store.load().x != null ? { x: store.load().x, y: store.load().y } : { x: from.x, y: from.y }), ...to };
    open = !!on;
    try {
      await win.call('window.setSize', { width: r.width, height: r.height, resizable: false });
      await win.call('window.move', { x: r.x, y: r.y });
    } catch (err) { log(`widget size: ${err.message}`); }
  }

  return {
    get visible() { return visible; },
    get pinned() { return pinned; },
    get open() { return open; },
    show, hide, expand,
    async toggle() { return visible ? hide() : show({ pin: true }); },
    /** The page says where it is (screen in CSS pixels and its devicePixelRatio). */
    report({ screen, ratio } = {}) {
      if (Number.isFinite(ratio) && ratio > 0) dpr = ratio;
      if (validRect(screen)) pageScreen = screen;
    },
    async dragStart() {
      if (!win || win.closed) return;
      drag = await position().catch(() => null);
    },
    async dragTo(dx, dy) {
      if (!drag || !win || win.closed || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      const k = scale();
      await win.call('window.move', { x: Math.round(drag.x + dx * k), y: Math.round(drag.y + dy * k) }).catch(() => {});
    },
    async dragEnd() {
      if (!drag || !win || win.closed) { drag = null; return null; }
      drag = null;
      const now = await position().catch(() => null);
      if (!now) return null;
      const snap = snapToEdge(now, await displays(), { scale: scale() });
      await win.call('window.move', { x: snap.x, y: snap.y }).catch(() => {});
      if (!open) store.save({ x: snap.x, y: snap.y, edge: snap.edge });
      return snap;
    },
    setEnabled(on) { store.save({ enabled: !!on }); if (!on && !pinned) hide().catch(() => {}); },
    settings: () => store.load(),
    async close() { const w = win; win = null; if (w) await w.exit().catch(() => {}); }
  };
}
