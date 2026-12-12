// @vitest-environment happy-dom
// The phone as the computer's mouse, keyboard, air mouse and slide remote (android/web/pad.js, padview.js) and
// the phone's notifications on the computer (android/web/alerts.js), with fakes in place of the link and Android.
import { describe, it, expect, vi } from 'vitest';
import { Batcher, Touchpad, AirMouse, Laser, keyEvent, textDiff, accel, SLIDES } from '../../android/web/pad.js';
import { createAlertForward } from '../../android/web/alerts.js';
import { Emitter } from '../../ui/lend/core/emitter.js';

const clock = () => { let t = 1000; return { now: () => t, add: (ms) => { t += ms; } }; };

describe('batching', () => {
  it('moves and wheel steps in a row become one, other events keep their order', async () => {
    const sent = [];
    const timers = [];
    const b = new Batcher({ send: async (e) => { sent.push(e); }, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
    b.push({ k: 'move', dx: 3, dy: 1 });
    b.push({ k: 'move', dx: 2, dy: -4 });
    b.push({ k: 'click', b: 'left', n: 1 });
    b.push({ k: 'wheel', dx: 0, dy: 1 });
    b.push({ k: 'wheel', dx: 0, dy: 2 });
    b.push({ k: 'move', dx: 0, dy: 0 });
    expect(timers.length).toBe(1);
    await b.flush();
    expect(sent).toEqual([[{ k: 'move', dx: 5, dy: -3 }, { k: 'click', b: 'left', n: 1 }, { k: 'wheel', dx: 0, dy: 3 }]]);
  });

  it('one batch at a time: what comes meanwhile goes in the next, and an error does not stop later batches', async () => {
    let release;
    const sent = [];
    let fail = true;
    const b = new Batcher({ send: (e) => new Promise((res, rej) => { sent.push(e); release = () => (fail ? rej(new Error('offline')) : res()); }), setTimer: () => 1, clearTimer: () => {} });
    b.push({ k: 'text', text: 'a' });
    const first = b.flush();
    b.push({ k: 'text', text: 'b' });
    await b.flush(); // busy: nothing new is sent
    expect(sent.length).toBe(1);
    release();
    await first;
    expect(b.lastError.message).toBe('offline');
    fail = false;
    const second = b.flush();
    release();
    await second;
    expect(sent[1]).toEqual([{ k: 'text', text: 'b' }]);
    expect(b.lastError).toBeNull();
  });
});

describe('touchpad gestures', () => {
  const pad = () => { const c = clock(); const out = []; return { c, out, p: new Touchpad({ emit: (e) => out.push(e), now: c.now }) }; };

  it('a quick tap clicks, a slow finger moves the pointer precisely and a fast one further', () => {
    const { c, out, p } = pad();
    p.down(1, 100, 100); c.add(80); p.up(1);
    expect(out).toEqual([{ k: 'click', b: 'left', n: 1 }]);
    out.length = 0;
    c.add(1000);
    p.down(1, 100, 100); c.add(100); p.move(1, 110, 100); c.add(10); p.move(1, 160, 100); c.add(300); p.up(1);
    expect(out.map((e) => e.k)).toEqual(['move', 'move']);
    expect(out[1].dx / 50).toBeGreaterThan(out[0].dx / 10); // faster, farther per finger pixel
    expect(accel(10, 0.05)).toBeLessThan(accel(10, 1));
  });

  it('tap then touch and move drags with the left button held', () => {
    const { c, out, p } = pad();
    p.down(1, 50, 50); c.add(60); p.up(1);
    c.add(120);
    p.down(1, 50, 50); c.add(50); p.move(1, 90, 60); c.add(400); p.up(1);
    expect(out.map((e) => (e.k === 'btn' ? `btn:${e.down}` : e.k))).toEqual(['click', 'btn:true', 'move', 'btn:false']);
  });

  it('two fingers scroll, a two finger tap is a right click', () => {
    const { c, out, p } = pad();
    p.down(1, 100, 300); p.down(2, 160, 300);
    for (let i = 1; i <= 6; i++) { c.add(16); p.move(1, 100, 300 - i * 20); p.move(2, 160, 300 - i * 20); }
    p.up(1); p.up(2);
    const wheel = out.filter((e) => e.k === 'wheel');
    expect(wheel.length).toBeGreaterThan(0);
    expect(wheel.reduce((s, e) => s + e.dy, 0)).toBe(5); // 120 px of finger, natural direction
    expect(out.some((e) => e.k === 'move' || e.k === 'click')).toBe(false);
    out.length = 0;
    c.add(500);
    p.down(1, 100, 100); p.down(2, 150, 100); c.add(90); p.up(1); p.up(2);
    expect(out).toEqual([{ k: 'click', b: 'right', n: 1 }]);
  });

  it('three finger swipes switch desktop, show the windows or the desktop', () => {
    const { c, out, p } = pad();
    const swipe = (dx, dy) => {
      out.length = 0;
      c.add(1000);
      for (const id of [1, 2, 3]) p.down(id, 100 + id * 30, 300);
      c.add(100);
      for (const id of [1, 2, 3]) p.move(id, 100 + id * 30 + dx, 300 + dy);
      for (const id of [1, 2, 3]) p.up(id);
      return out.filter((e) => e.k === 'gesture').map((e) => e.g);
    };
    expect(swipe(-120, 0)).toEqual(['desktop_right']);
    expect(swipe(120, 0)).toEqual(['desktop_left']);
    expect(swipe(0, -120)).toEqual(['apps']);
    expect(swipe(0, 120)).toEqual(['show_desktop']);
  });
});

describe('air mouse, laser and keys', () => {
  it('turning the phone moves the pointer; a resting hand does not drift', () => {
    const out = [];
    const a = new AirMouse({ emit: (e) => out.push(e) });
    for (let i = 0; i < 10; i++) a.rate({ alpha: 1.5, beta: -2, gamma: 0 }, 16);
    expect(out).toEqual([]);
    for (let i = 0; i < 10; i++) a.rate({ alpha: -60, beta: 30, gamma: 0 }, 16);
    const dx = out.reduce((s, e) => s + e.dx, 0);
    const dy = out.reduce((s, e) => s + e.dy, 0);
    expect(dx).toBeGreaterThan(50); // turning right moves right
    expect(dy).toBeLessThan(-20); // tilting up moves up
    a.rate({ alpha: 500, beta: 0 }, 5000); // a stale reading is ignored
    expect(out.length).toBeLessThan(12);
  });

  it('the laser starts at the screen center and follows the aim, clamped to the screen', () => {
    const out = [];
    const l = new Laser({ emit: (e) => out.push(e) });
    l.aim({ alpha: 350, beta: 10 });
    l.aim({ alpha: 10, beta: 10 }); // across north: 20 degrees to the left
    l.aim({ alpha: 300, beta: -60 }); // 50 degrees to the right and far down
    l.off();
    expect(out[0]).toEqual({ k: 'laser', x: 0.5, y: 0.5, on: true });
    expect(out[1].x).toBeCloseTo(0.25, 2);
    expect(out[2]).toMatchObject({ x: 1, y: 1 });
    expect(out[3].on).toBe(false);
  });

  it('keys: special keys and shortcuts become combos the computer knows, letters are typed', () => {
    expect(keyEvent('Enter')).toEqual({ k: 'key', combo: 'enter' });
    expect(keyEvent('PageDown')).toEqual({ k: 'key', combo: 'pagedown' });
    expect(keyEvent('c', { ctrl: true })).toEqual({ k: 'key', combo: 'ctrl+c' });
    expect(keyEvent('T', { ctrl: true, shift: true })).toEqual({ k: 'key', combo: 'ctrl+shift+t' });
    expect(keyEvent('F5')).toEqual({ k: 'key', combo: 'f5' });
    expect(keyEvent('a')).toEqual({ k: 'text', text: 'a' });
    expect(keyEvent('ç')).toEqual({ k: 'text', text: 'ç' });
    expect(keyEvent('.', { alt: true })).toBeNull();
    expect(keyEvent('Unidentified')).toBeNull();
    expect(textDiff('ola', 'ola mundo')).toEqual({ erase: 0, insert: ' mundo' });
    expect(textDiff('ola mundo', 'ola m')).toEqual({ erase: 4, insert: '' });
    expect(textDiff('abc', 'abX')).toEqual({ erase: 1, insert: 'X' });
    expect(SLIDES.map((s) => s.g)).toEqual(['slide_prev', 'slide_next', 'slide_start', 'slide_end', 'slide_black']);
  });
});

describe('notifications forwarded to the computer', () => {
  const fakeLink = () => {
    const l = new Emitter();
    l.state = 'off';
    l.grants = [];
    l.sent = [];
    l.alert = vi.fn(async (n, removed) => { l.sent.push([removed ? 'remove' : 'post', n.key]); });
    return l;
  };
  const fakeN = (granted) => {
    const N = { fwd: null, replies: [], dismissed: [] };
    N.alertsAccess = async () => ({ granted });
    N.forwardAlerts = async (on, fn) => { N.fwd = on ? fn : null; return on; };
    N.replyAlert = async (key, text) => { N.replies.push([key, text]); return { sent: true }; };
    N.dismissAlert = async (key) => { N.dismissed.push(key); return { dismissed: true }; };
    return N;
  };

  it('forwards only while connected, allowed on the computer and allowed on the phone', async () => {
    const link = fakeLink();
    const N = fakeN(true);
    const f = createAlertForward({ link, N });
    expect(await f.sync()).toBe(false);
    link.state = 'on';
    expect(await f.sync()).toBe(false); // the computer did not allow it
    link.grants = ['phone.alerts'];
    expect(await f.sync()).toBe(true);
    N.fwd({ kind: 'post', key: 'k1', app: 'Messages', title: 'Ana', text: 'Oi', canReply: true });
    N.fwd({ kind: 'remove', key: 'k1' });
    expect(link.sent).toEqual([['post', 'k1'], ['remove', 'k1']]);
    // an answer typed on the computer goes back through the notification; Dismiss clears it here
    link.emit('alert.reply', { key: 'k1', text: 'Chego logo' });
    link.emit('alert.dismiss', { key: 'k1' });
    expect(N.replies).toEqual([['k1', 'Chego logo']]);
    expect(N.dismissed).toEqual(['k1']);
    // the computer turned it off: forwarding stops and later answers are ignored
    link.grants = [];
    expect(await f.sync()).toBe(false);
    expect(N.fwd).toBeNull();
    link.emit('alert.reply', { key: 'k2', text: 'x' });
    expect(N.replies.length).toBe(1);
  });

  it('without notification access on the phone nothing is forwarded', async () => {
    const link = fakeLink();
    link.state = 'on';
    link.grants = ['phone.alerts'];
    const N = fakeN(false);
    expect(await createAlertForward({ link, N }).sync()).toBe(false);
    expect(N.fwd).toBeNull();
  });
});

describe('the mouse and keyboard sheet', () => {
  it('builds its four tabs, sends a tap and typed text, and says when the computer did not allow it', async () => {
    const { h } = await import('../../ui/js/dom.js');
    const { openPad } = await import('../../android/web/padview.js');
    const sent = [];
    const link = new Emitter();
    let allowed = false;
    link.input = async (events) => { if (!allowed) throw Object.assign(new Error('no'), { code: 'not_granted' }); sent.push(...events); return { applied: events.length }; };
    link.inputState = async () => { if (!allowed) throw Object.assign(new Error('no'), { code: 'not_granted' }); return { paused: false }; };
    const t = (k) => k;
    const sheet = (title, body) => { document.body.append(body); return { close: () => body.remove() }; };
    const ic = () => document.createElement('i');
    openPad({ h, t, ic, sheet, link, toast: () => {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelectorAll('.pd-tabbtn').length).toBe(4);
    expect(document.querySelector('.pd-note').textContent).toBe('android.pad.notGranted');
    allowed = true;
    document.querySelector('.pd-click').click();
    const box = document.querySelector('.pd-type');
    box.value = 'oi\n';
    box.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 120));
    expect(sent).toEqual([{ k: 'click', b: 'left', n: 1 }, { k: 'text', text: 'oi' }, { k: 'key', combo: 'enter' }]);
    document.querySelector('.pd').remove();
  });
});
