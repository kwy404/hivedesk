// The floating assistant window of the desktop shell (desktop/widget.js), with a fake window runtime.
import { describe, it, expect, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { snapToEdge, defaultPlace, growRect, WidgetStore, widgetConfig, createWidget, SIZES, MARGIN } from '../../desktop/widget.js';

const tmps = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-widget-')); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const ONE = [{ monitor: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 }, primary: true, scale: 1 }];
const TWO = [...ONE, { monitor: { x: 1920, y: 0, width: 1280, height: 1024 }, work: { x: 1920, y: 0, width: 1280, height: 984 }, primary: false, scale: 1 }];

describe('where the widget lands', () => {
  it('snaps to the nearest edge when close to it', () => {
    expect(snapToEdge({ x: 1800, y: 500, width: 84, height: 84 }, ONE)).toEqual({ x: 1920 - 84 - MARGIN, y: 500, edge: 'right' });
    expect(snapToEdge({ x: 30, y: 400, width: 84, height: 84 }, ONE)).toEqual({ x: MARGIN, y: 400, edge: 'left' });
    expect(snapToEdge({ x: 900, y: 1000, width: 84, height: 84 })).toEqual({ x: 900, y: 1000, edge: null });
    expect(snapToEdge({ x: 900, y: 940, width: 84, height: 84 }, ONE).edge).toBe('bottom');
  });
  it('stays where it was dropped in the middle, but always inside the work area', () => {
    expect(snapToEdge({ x: 800, y: 400, width: 84, height: 84 }, ONE)).toEqual({ x: 800, y: 400, edge: null });
    expect(snapToEdge({ x: 2500, y: -50, width: 84, height: 84 }, ONE).y).toBe(MARGIN);
  });
  it('uses the display it is on and scales the margin on high DPI', () => {
    const s = snapToEdge({ x: 3150, y: 300, width: 168, height: 168 }, TWO, { scale: 2 });
    expect(s).toEqual({ x: 1920 + 1280 - 168 - MARGIN * 2, y: 300, edge: 'right' });
  });
  it('opens first in the lower right corner of the primary display', () => {
    const p = defaultPlace(TWO, SIZES.small);
    expect(p.x).toBeLessThan(1920);
    expect(p.x + SIZES.small.width).toBeLessThanOrEqual(1920);
    expect(p.y + SIZES.small.height).toBeLessThanOrEqual(1040);
    expect(defaultPlace([])).toEqual({ x: 40, y: 40 });
  });
  it('grows the card toward the inside of the screen', () => {
    const right = growRect({ x: 1824, y: 900 }, SIZES.small, SIZES.open, ONE);
    expect(right.x + right.width).toBe(1824 + SIZES.small.width);
    expect(right.y + right.height).toBe(900 + SIZES.small.height);
    const left = growRect({ x: 12, y: 40 }, SIZES.small, SIZES.open, ONE);
    expect(left).toEqual({ x: 12, y: 40, ...SIZES.open });
  });
});

describe('the saved place and the window config', () => {
  it('remembers the place and the on or off option', () => {
    const dir = tmp();
    const st = new WidgetStore(dir);
    expect(st.load()).toEqual({ enabled: true });
    st.save({ x: 10, y: 20, edge: 'left' });
    st.save({ enabled: false });
    expect(new WidgetStore(dir).load()).toEqual({ enabled: false, x: 10, y: 20, edge: 'left' });
  });
  it('is a borderless, transparent, always on top window without a taskbar button', () => {
    const c = widgetConfig({ url: 'http://127.0.0.1:1/live/widget.html', pos: { x: 5, y: 6 } });
    expect(c.modes.window).toMatchObject({ borderless: true, transparent: true, alwaysOnTop: true, skipTaskbar: true, hidden: true, x: 5, y: 6, width: SIZES.small.width });
    expect(c.nativeAllowList).toEqual(['window.*']);
  });
});

function fakeRuntime() {
  const launched = [];
  const launch = async (o) => {
    const w = new EventEmitter();
    w.calls = [];
    w.closed = false;
    w.pos = { x: o.config.modes.window.x, y: o.config.modes.window.y };
    w.size = { width: o.config.modes.window.width, height: o.config.modes.window.height };
    w.call = async (m, d = {}) => {
      w.calls.push([m, d]);
      if (m === 'window.getPosition') return { ...w.pos };
      if (m === 'window.getSize') return { ...w.size };
      if (m === 'window.move') w.pos = { x: d.x, y: d.y };
      if (m === 'window.setSize') w.size = { width: d.width, height: d.height };
      return {};
    };
    w.exit = async () => { w.closed = true; w.emit('exit'); };
    launched.push({ o, w });
    return w;
  };
  return { launch, launched };
}

describe('the floating window', () => {
  function make(extra = {}) {
    const home = tmp();
    const rt = fakeRuntime();
    const seen = [];
    const widget = createWidget({ home, binary: () => '/bin/runtime', url: 'http://x/live/widget.html', platform: 'win32', launch: rt.launch, displays: async () => ONE, onVisible: (v) => seen.push(v), ...extra });
    return { home, rt, seen, widget };
  }

  it('starts once, shows on top and hides', async () => {
    const { rt, seen, widget } = make();
    await Promise.all([widget.show(), widget.show()]);
    expect(rt.launched).toHaveLength(1);
    expect(widget.visible).toBe(true);
    expect(rt.launched[0].w.calls.map((c) => c[0])).toContain('window.setAlwaysOnTop');
    await widget.hide();
    expect(widget.visible).toBe(false);
    expect(seen).toEqual([true, false]);
    await widget.close();
  });

  it('does not show by itself when turned off, but the hotkey still shows it', async () => {
    const { widget } = make();
    widget.setEnabled(false);
    expect(await widget.show()).toBe(false);
    await widget.toggle();
    expect(widget.visible).toBe(true);
    expect(widget.pinned).toBe(true);
    await widget.close();
  });

  it('is dragged by the page in CSS pixels times the device ratio on Windows, snaps and remembers', async () => {
    const { home, rt, widget } = make();
    await widget.show();
    const w = rt.launched[0].w;
    w.pos = { x: 1000, y: 500 };
    widget.report({ ratio: 1.5 });
    await widget.dragStart();
    await widget.dragTo(400, 10);
    expect(w.pos).toEqual({ x: 1600, y: 515 });
    w.pos = { x: 1800, y: 515 };
    const snap = await widget.dragEnd();
    expect(snap.edge).toBe('right');
    expect(new WidgetStore(path.join(home, 'desktop')).load()).toMatchObject({ x: snap.x, y: snap.y, edge: 'right' });
    await widget.close();
  });

  it('opens into the card and back to the orb at its saved place', async () => {
    const { rt, widget } = make({ platform: 'linux' });
    await widget.show();
    const w = rt.launched[0].w;
    const start = { ...w.pos };
    await widget.expand(true);
    expect(widget.open).toBe(true);
    expect(w.size).toEqual(SIZES.open);
    await widget.expand(false);
    expect(w.size).toEqual(SIZES.small);
    expect(w.pos).toEqual(start);
    await widget.close();
  });

  it('says it cannot start without the window runtime', async () => {
    const { widget } = make({ binary: () => null });
    await expect(widget.show()).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('a closed runtime is started again on the next show', async () => {
    const { rt, widget } = make();
    await widget.show();
    await rt.launched[0].w.exit();
    expect(widget.visible).toBe(false);
    await widget.show();
    expect(rt.launched).toHaveLength(2);
    await widget.close();
  });
});
