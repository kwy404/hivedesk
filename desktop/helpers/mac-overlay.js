// hivedesk overlay helper for macOS (live mode: the screen tutor draws on the screen).
// Run as `/usr/bin/osascript -l JavaScript mac-overlay.js` (JavaScript for Automation with the Objective-C
// bridge), started only by src/live/overlay.js after this file's SHA-256 matched NATIVE_HELPERS in
// desktop/native.js. No compiled binary.
//
// Three borderless, clear NSWindows at the status window level, ignoring the mouse (every click goes
// through), on all spaces and over full screen apps, excluded from window sharing where macOS honors it:
//   drawings  sized to the bounding box of the current arrows, circles, highlights, steps and labels
//   mascot    a small square that glides to its target and animates its state
//   badge     the "live" pill at the top of the main screen
// Each window shows an NSImage drawn with NSBezierPath, so no NSView subclass is needed.
// Units: points, top left origin of the main screen (src/live/coords.js maps physical pixels to points).
//
// stdin, one JSON object per line (src/live/protocol.js); stdout, JSON lines ({"t":"ready","units":"logical"}).
// No global hotkeys here (they need the accessibility permission); the app's own hotkeys still work.
/* global ObjC, $, Ref */
ObjC.import('Cocoa');
ObjC.import('stdlib');

const ACCENT = [242 / 255, 169 / 255, 59 / 255];
const out = $.NSFileHandle.fileHandleWithStandardOutput;
function emit(obj) {
  const s = $.NSString.alloc.initWithUTF8String(JSON.stringify(obj) + '\n');
  out.writeData(s.dataUsingEncoding($.NSUTF8StringEncoding));
}

const app = $.NSApplication.sharedApplication;
app.setActivationPolicy(1); // accessory: no Dock icon, no menu bar

const mainH = () => $.NSScreen.screens.objectAtIndex(0).frame.size.height;
// top left points (ours) to Cocoa's bottom left screen coordinates
const toCocoa = (x, y, w, h) => $.NSMakeRect(x, mainH() - y - h, w, h);

function color(rgb, a) { return $.NSColor.colorWithSRGBRedGreenBlueAlpha(rgb[0], rgb[1], rgb[2], a); }
const WHITE = [1, 1, 1];
const PANEL = [22 / 255, 24 / 255, 29 / 255];
const INK = [20 / 255, 22 / 255, 26 / 255];

function makeLayer() {
  const w = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0, 0, 1, 1), 0, 2, false); // borderless, buffered
  w.opaque = false;
  w.backgroundColor = $.NSColor.clearColor;
  w.hasShadow = false;
  w.ignoresMouseEvents = true;
  w.level = 25; // NSStatusWindowLevel, above normal and floating windows
  // can join all spaces (1), stationary (16), ignores cycle (64), full screen auxiliary (256)
  w.collectionBehavior = 1 | 16 | 64 | 256;
  w.sharingType = 0;
  w.releasedWhenClosed = false;
  const iv = $.NSImageView.alloc.initWithFrame($.NSMakeRect(0, 0, 1, 1));
  iv.imageScaling = 0;
  w.contentView = iv;
  return { w, iv, shown: false };
}

function present(layer, image, x, y, w, h, alpha) {
  layer.w.setFrameDisplay(toCocoa(x, y, w, h), false);
  layer.iv.frame = $.NSMakeRect(0, 0, w, h);
  layer.iv.image = image;
  layer.w.alphaValue = alpha;
  if (!layer.shown) { layer.w.orderFrontRegardless; layer.shown = true; }
}

function hide(layer) {
  if (layer.shown) { layer.w.orderOut(null); layer.shown = false; }
}

// Draws into a flipped image (top left origin) of w by h points.
function paint(w, h, fn) {
  const img = $.NSImage.alloc.initWithSize($.NSMakeSize(w, h));
  img.lockFocusFlipped(true);
  try { fn(); } finally { img.unlockFocus; }
  return img;
}

function ring(x, y, r, width, rgb, a) {
  const p = $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(x - r, y - r, r * 2, r * 2));
  p.lineWidth = width;
  color(rgb, a).setStroke;
  p.stroke;
}

function disc(x, y, r, rgb, a) {
  color(rgb, a).setFill;
  $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(x - r, y - r, r * 2, r * 2)).fill;
}

function textAttrs(size, rgb, bold) {
  const font = bold ? $.NSFont.boldSystemFontOfSize(size) : $.NSFont.systemFontOfSizeWeight(size, 0.3);
  const d = $.NSMutableDictionary.alloc.init;
  d.setObjectForKey(font, $.NSFontAttributeName);
  d.setObjectForKey(color(rgb, 1), $.NSForegroundColorAttributeName);
  return d;
}

function textSize(text, attrs) {
  return $.NSString.alloc.initWithUTF8String(text).sizeWithAttributes(attrs);
}

function pill(text, x, y) {
  if (!text) return;
  const attrs = textAttrs(13, [0.96, 0.96, 0.97], false);
  const sz = textSize(text, attrs);
  const h = sz.height + 8;
  const r = $.NSMakeRect(x, y - h / 2, sz.width + 20, h);
  const p = $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius(r, h / 2, h / 2);
  color(PANEL, 0.93).setFill;
  p.fill;
  p.lineWidth = 1;
  color(WHITE, 0.27).setStroke;
  p.stroke;
  $.NSString.alloc.initWithUTF8String(text).drawAtPointWithAttributes($.NSMakePoint(x + 10, y - h / 2 + 4), attrs);
}

// ---------- drawings ----------

let cmds = [];
let drawBox = null;
let drawAlpha = 0;
let drawTarget = 0;
let fadeStep = 0.2;
let fadeAt = Infinity;
const drawLayer = makeLayer();

function bounds(list) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  const grow = (x, y, pad) => { x0 = Math.min(x0, x - pad); y0 = Math.min(y0, y - pad); x1 = Math.max(x1, x + pad); y1 = Math.max(y1, y + pad); };
  for (const c of list) {
    if (c.t === 'arrow') { grow(c.from[0], c.from[1], 24); grow(c.to[0], c.to[1], 24); }
    else if (c.t === 'circle') grow(c.x, c.y, c.r + 18);
    else if (c.t === 'rect') { grow(c.x, c.y, 18); grow(c.x + c.w, c.y + c.h, 18); }
    else if (c.t === 'step' || c.t === 'label') { grow(c.x, c.y, 40); grow(c.x + 380, c.y, 40); }
  }
  return x0 < x1 ? { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1 - x0), h: Math.ceil(y1 - y0) } : null;
}

function drawOne(c) {
  if (c.t === 'circle') {
    ring(c.x, c.y, c.r, 8, ACCENT, 0.24);
    ring(c.x, c.y, c.r, 3, ACCENT, 1);
  } else if (c.t === 'rect') {
    const p = $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(c.x, c.y, c.w, c.h), 6, 6);
    color(ACCENT, 0.13).setFill; p.fill;
    p.lineWidth = 8; color(ACCENT, 0.24).setStroke; p.stroke;
    p.lineWidth = 2.5; color(ACCENT, 1).setStroke; p.stroke;
  } else if (c.t === 'arrow') {
    const [ax, ay] = c.from; const [bx, by] = c.to;
    const ang = Math.atan2(by - ay, bx - ax);
    const head = 16;
    for (const [w, rgb, a] of [[7, WHITE, 0.6], [4, ACCENT, 1]]) {
      const p = $.NSBezierPath.bezierPath;
      p.moveToPoint($.NSMakePoint(ax, ay));
      p.lineToPoint($.NSMakePoint(bx - Math.cos(ang) * head * 0.6, by - Math.sin(ang) * head * 0.6));
      p.lineWidth = w; p.lineCapStyle = 1;
      color(rgb, a).setStroke; p.stroke;
    }
    const h = $.NSBezierPath.bezierPath;
    h.moveToPoint($.NSMakePoint(bx, by));
    h.lineToPoint($.NSMakePoint(bx - Math.cos(ang - 0.45) * head, by - Math.sin(ang - 0.45) * head));
    h.lineToPoint($.NSMakePoint(bx - Math.cos(ang + 0.45) * head, by - Math.sin(ang + 0.45) * head));
    h.closePath;
    color(ACCENT, 1).setFill; h.fill;
  } else if (c.t === 'step') {
    disc(c.x, c.y, 15, WHITE, 0.92);
    disc(c.x, c.y, 13, ACCENT, 1);
    const n = String(c.n);
    const attrs = textAttrs(12.5, INK, true);
    const sz = textSize(n, attrs);
    $.NSString.alloc.initWithUTF8String(n).drawAtPointWithAttributes($.NSMakePoint(c.x - sz.width / 2, c.y - sz.height / 2), attrs);
    pill(c.label || '', c.x + 22, c.y);
  } else if (c.t === 'label') {
    pill(c.text || '', c.x, c.y);
  }
}

function renderDrawings() {
  drawBox = bounds(cmds);
  if (!drawBox) { hide(drawLayer); return null; }
  const b = drawBox;
  return paint(b.w, b.h, () => {
    const t = $.NSAffineTransform.transform;
    t.translateXByYBy(-b.x, -b.y);
    t.concat;
    for (const c of cmds) drawOne(c);
  });
}
let drawImage = null;

// ---------- mascot ----------

const mascotLayer = makeLayer();
let mOn = false; let mx = 0; let my = 0; let tx = 0; let ty = 0; let mState = 'idle'; let mAlpha = 0; let phase = 0;

function renderMascot() {
  const size = 150; const c = size / 2; const r = 22;
  const pointing = mState === 'pointing';
  const sideX = pointing && tx - 70 < 0 ? 1 : -1;
  const sideY = pointing && ty - 70 < 0 ? 1 : -1;
  const cx = mx + (pointing ? sideX * 46 : 0); const cy = my + (pointing ? sideY * 46 : 0);
  const listening = mState === 'listening';
  const breathe = listening ? 1 + 0.09 * (0.5 + 0.5 * Math.sin(phase * 4)) : 1 + 0.03 * Math.sin(phase * 1.2);
  const img = paint(size, size, () => {
    const g = $.NSGradient.alloc.initWithStartingColorEndingColor(color(ACCENT, listening ? 0.45 : 0.3), color(ACCENT, 0));
    g.drawFromCenterRadiusToCenterRadiusOptions($.NSMakePoint(c, c), 0, $.NSMakePoint(c, c), r * 1.9 * breathe, 0);
    if (pointing) {
      const ang = Math.atan2(-sideY, -sideX);
      const p = $.NSBezierPath.bezierPath;
      p.moveToPoint($.NSMakePoint(c + Math.cos(ang + 0.42) * r * 1.02, c + Math.sin(ang + 0.42) * r * 1.02));
      p.lineToPoint($.NSMakePoint(c + Math.cos(ang) * r * 2.6, c + Math.sin(ang) * r * 2.6));
      p.lineToPoint($.NSMakePoint(c + Math.cos(ang - 0.42) * r * 1.02, c + Math.sin(ang - 0.42) * r * 1.02));
      p.closePath;
      color(ACCENT, 1).setFill; p.fill;
    }
    const br = r * breathe;
    const body = $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(c - br, c - br, br * 2, br * 2));
    const bg = $.NSGradient.alloc.initWithStartingColorEndingColor(color([58 / 255, 63 / 255, 72 / 255], 1), color([16 / 255, 18 / 255, 22 / 255], 1));
    bg.drawInBezierPathAngle(body, 60);
    body.lineWidth = 1.2; color(WHITE, 0.27).setStroke; body.stroke;
    const ir = r * 0.68;
    ring(c, c, ir, 1.6, WHITE, 0.2);
    const arc = $.NSBezierPath.bezierPath;
    const start = mState === 'thinking' ? (phase * 140) % 360 : -90;
    const sweep = mState === 'thinking' ? 110 : 300;
    arc.appendBezierPathWithArcWithCenterRadiusStartAngleEndAngleClockwise($.NSMakePoint(c, c), ir, start, start + sweep, false);
    arc.lineWidth = 2.2; arc.lineCapStyle = 1;
    color(ACCENT, 1).setStroke; arc.stroke;
    if (mState === 'talking') {
      color(ACCENT, 1).setFill;
      for (let i = 0; i < 3; i++) {
        const hgt = r * (0.22 + 0.2 * (0.5 + 0.5 * Math.sin(phase * 7 + i * 1.3)));
        const bw = r * 0.12; const bx = c + (i - 1) * r * 0.24 - bw / 2;
        $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(bx, c - hgt / 2, bw, hgt), bw / 2, bw / 2).fill;
      }
    } else {
      disc(c, c, r * (listening ? 0.2 + 0.06 * Math.sin(phase * 4) : 0.18), ACCENT, 1);
    }
  });
  present(mascotLayer, img, Math.round(cx - c), Math.round(cy - c), size, size, mAlpha);
}

// ---------- badge ----------

const badgeLayer = makeLayer();
function showBadge(on, text) {
  if (!on) { hide(badgeLayer); return; }
  const attrs = textAttrs(12.5, [0.96, 0.96, 0.97], false);
  const sz = textSize(text, attrs);
  const w = Math.ceil(sz.width + 40); const h = Math.ceil(sz.height + 12);
  const img = paint(w, h, () => {
    const p = $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(0.5, 0.5, w - 1, h - 1), h / 2, h / 2);
    color(PANEL, 0.93).setFill; p.fill;
    p.lineWidth = 1; color(WHITE, 0.27).setStroke; p.stroke;
    disc(16, h / 2, 4, [230 / 255, 72 / 255, 62 / 255], 1);
    $.NSString.alloc.initWithUTF8String(text).drawAtPointWithAttributes($.NSMakePoint(26, (h - sz.height) / 2), attrs);
  });
  const vf = $.NSScreen.mainScreen.visibleFrame;
  const top = mainH() - (vf.origin.y + vf.size.height);
  present(badgeLayer, img, Math.round(vf.origin.x + (vf.size.width - w) / 2), Math.round(top + 8), w, h, 1);
}

// ---------- commands ----------

function handle(line) {
  let m;
  try { m = JSON.parse(line); } catch (e) { return; }
  if (!m || typeof m.t !== 'string') return;
  if (m.t === 'draw') {
    const list = Array.isArray(m.cmds) ? m.cmds : [];
    const shapes = list.filter((c) => c && c.t && c.t !== 'fade').slice(0, 40);
    const fade = list.find((c) => c && c.t === 'fade');
    if (!shapes.length) {
      if (fade && drawImage) { drawTarget = 0; fadeStep = Math.max(0.02, 50 / Math.max(1, fade.ms || 600)); }
      return;
    }
    cmds = shapes;
    drawImage = renderDrawings();
    drawAlpha = 0; drawTarget = 1;
    fadeAt = fade ? Date.now() + Math.max(400, fade.ms || 600) : Infinity;
  } else if (m.t === 'clear') {
    cmds = []; drawImage = null; drawAlpha = 0; drawTarget = 0; hide(drawLayer);
  } else if (m.t === 'mascot') {
    if (m.hide) { mOn = false; return; }
    tx = +m.x || 0; ty = +m.y || 0;
    if (!mOn && mAlpha <= 0) { mx = tx; my = ty; }
    mState = String(m.state || 'idle');
    mOn = true;
  } else if (m.t === 'badge') {
    showBadge(!!m.on, String(m.text || ''));
  } else if (m.t === 'hotkeys') {
    emit({ t: 'hotkeys', list: [], reason: 'not_supported' });
  } else if (m.t === 'quit') {
    $.exit(0);
  }
}

// stdin: read in the background, delivered on the main queue
const input = $.NSFileHandle.fileHandleWithStandardInput;
let pending = '';
$.NSNotificationCenter.defaultCenter.addObserverForNameObjectQueueUsingBlock($.NSFileHandleReadCompletionNotification, input, $.NSOperationQueue.mainQueue, (note) => {
  const data = note.userInfo.objectForKey($.NSFileHandleNotificationDataItem);
  if (!data || data.length === 0) { $.exit(0); return; }
  pending += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || '';
  if (pending.length > 1 << 20) pending = '';
  let i;
  while ((i = pending.indexOf('\n')) >= 0) {
    const line = pending.slice(0, i);
    pending = pending.slice(i + 1);
    if (line.length <= 65536) handle(line);
  }
  input.readInBackgroundAndNotify;
});
input.readInBackgroundAndNotify;

// animation: 20 frames a second while something moves or fades
$.NSTimer.scheduledTimerWithTimeIntervalRepeatsBlock(0.05, true, () => {
  phase += 0.075;
  if (drawImage) {
    if (Date.now() >= fadeAt) { drawTarget = 0; fadeAt = Infinity; fadeStep = 0.12; }
    if (Math.abs(drawAlpha - drawTarget) > 0.001) {
      drawAlpha = drawTarget > drawAlpha ? Math.min(drawTarget, drawAlpha + 0.25) : Math.max(drawTarget, drawAlpha - fadeStep);
      if (drawAlpha <= 0.001 && drawTarget === 0) { hide(drawLayer); drawImage = null; cmds = []; }
      else present(drawLayer, drawImage, drawBox.x, drawBox.y, drawBox.w, drawBox.h, drawAlpha);
    }
  }
  if (mOn || mAlpha > 0) {
    mx += (tx - mx) * 0.2; my += (ty - my) * 0.2;
    mAlpha = mOn ? Math.min(1, mAlpha + 0.15) : Math.max(0, mAlpha - 0.15);
    if (mAlpha <= 0) hide(mascotLayer); else renderMascot();
  }
});

const screens = [];
const all = $.NSScreen.screens;
for (let i = 0; i < all.count; i++) {
  const f = all.objectAtIndex(i).frame;
  screens.push({ x: f.origin.x, y: mainH() - f.origin.y - f.size.height, w: f.size.width, h: f.size.height, scale: all.objectAtIndex(i).backingScaleFactor, primary: i === 0 });
}
emit({ t: 'ready', units: 'logical', hotkeys: false, displays: screens });
app.run;
