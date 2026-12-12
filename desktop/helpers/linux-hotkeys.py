#!/usr/bin/env python3
# HiveDesk global hotkeys on Linux X11 (quick ask, talk, stop, widget): grabs the key combinations on the root
# window through Xlib (ctypes, no extra packages) and prints one JSON line per press. Started and pinned by
# src/live/hotkeys.js (desktop/native.js lists its SHA-256). Wayland does not let a program grab keys: the
# helper says so and exits. MIT (ours).
#
# stdin, one JSON object per line:
#   {"t":"hotkeys","list":[{"id":"ask","combo":"ctrl+alt+space"}, ...]}   replaces every grab
# stdout:
#   {"t":"ready"} once, {"t":"grabbed","ids":[...],"failed":[...]} after each list,
#   {"t":"hotkey","id":"ask"} per press, {"t":"error","code":"no_display"} then exit 3
import ctypes
import ctypes.util
import json
import os
import select
import sys

SHIFT, LOCK, CONTROL, MOD1, MOD2, MOD4 = 1, 2, 4, 8, 16, 64
MODS = {'ctrl': CONTROL, 'control': CONTROL, 'alt': MOD1, 'shift': SHIFT, 'super': MOD4, 'win': MOD4, 'meta': MOD4, 'cmd': MOD4}
# NumLock and CapsLock must not stop a hotkey from working
IGNORED = (0, LOCK, MOD2, LOCK | MOD2)
KEYS = {'space': 'space', 'enter': 'Return', 'return': 'Return', 'esc': 'Escape', 'escape': 'Escape', 'tab': 'Tab',
        'up': 'Up', 'down': 'Down', 'left': 'Left', 'right': 'Right', 'backspace': 'BackSpace', 'delete': 'Delete'}
KEY_PRESS = 2


def emit(obj):
    sys.stdout.write(json.dumps(obj) + '\n')
    sys.stdout.flush()


class XKeyEvent(ctypes.Structure):
    _fields_ = [('type', ctypes.c_int), ('serial', ctypes.c_ulong), ('send_event', ctypes.c_int),
                ('display', ctypes.c_void_p), ('window', ctypes.c_ulong), ('root', ctypes.c_ulong),
                ('subwindow', ctypes.c_ulong), ('time', ctypes.c_ulong), ('x', ctypes.c_int), ('y', ctypes.c_int),
                ('x_root', ctypes.c_int), ('y_root', ctypes.c_int), ('state', ctypes.c_uint), ('keycode', ctypes.c_uint),
                ('same_screen', ctypes.c_int)]


class XEvent(ctypes.Union):
    _fields_ = [('type', ctypes.c_int), ('xkey', XKeyEvent), ('pad', ctypes.c_long * 24)]


def main():
    name = ctypes.util.find_library('X11') or 'libX11.so.6'
    try:
        x = ctypes.cdll.LoadLibrary(name)
    except OSError:
        emit({'t': 'error', 'code': 'no_xlib'})
        return 3
    x.XOpenDisplay.restype = ctypes.c_void_p
    x.XOpenDisplay.argtypes = [ctypes.c_char_p]
    x.XDefaultRootWindow.restype = ctypes.c_ulong
    x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
    x.XStringToKeysym.restype = ctypes.c_ulong
    x.XStringToKeysym.argtypes = [ctypes.c_char_p]
    x.XKeysymToKeycode.restype = ctypes.c_ubyte
    x.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
    x.XGrabKey.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_uint, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_int]
    x.XUngrabKey.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_uint, ctypes.c_ulong]
    x.XConnectionNumber.argtypes = [ctypes.c_void_p]
    x.XPending.argtypes = [ctypes.c_void_p]
    x.XNextEvent.argtypes = [ctypes.c_void_p, ctypes.POINTER(XEvent)]
    x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
    x.XFlush.argtypes = [ctypes.c_void_p]

    if not os.environ.get('DISPLAY'):
        emit({'t': 'error', 'code': 'no_display'})
        return 3
    dpy = x.XOpenDisplay(None)
    if not dpy:
        emit({'t': 'error', 'code': 'no_display'})
        return 3
    root = x.XDefaultRootWindow(dpy)

    # A combination another program already holds raises BadAccess: remember it instead of exiting.
    failed_now = []
    HANDLER = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)

    def on_error(_d, _e):
        failed_now.append(1)
        return 0
    handler = HANDLER(on_error)
    x.XSetErrorHandler(handler)

    grabs = {}  # (keycode, mods) -> id

    def parse(combo):
        mods, key = 0, None
        for part in str(combo or '').lower().replace(' ', '').split('+'):
            if part in MODS:
                mods |= MODS[part]
            elif part:
                key = part
        if not key:
            return None
        sym_name = KEYS.get(key, key if len(key) > 1 and key.startswith('f') else key)
        sym = x.XStringToKeysym(sym_name.encode())
        if not sym:
            return None
        code = x.XKeysymToKeycode(dpy, sym)
        return (code, mods) if code else None

    def set_list(items):
        for (code, mods) in list(grabs):
            for extra in IGNORED:
                x.XUngrabKey(dpy, code, mods | extra, root)
        grabs.clear()
        ok, bad = [], []
        for item in items or []:
            p = parse(item.get('combo'))
            if not p:
                bad.append(item.get('id'))
                continue
            del failed_now[:]
            for extra in IGNORED:
                x.XGrabKey(dpy, p[0], p[1] | extra, root, 1, 1, 1)
            x.XSync(dpy, 0)
            if failed_now:
                bad.append(item.get('id'))
                for extra in IGNORED:
                    x.XUngrabKey(dpy, p[0], p[1] | extra, root)
                continue
            grabs[p] = item.get('id')
            ok.append(item.get('id'))
        x.XFlush(dpy)
        emit({'t': 'grabbed', 'ids': ok, 'failed': bad})

    emit({'t': 'ready'})
    xfd = x.XConnectionNumber(dpy)
    buf = ''
    ev = XEvent()
    while True:
        while x.XPending(dpy):
            x.XNextEvent(dpy, ctypes.byref(ev))
            if ev.type == KEY_PRESS:
                k = ev.xkey
                mods = k.state & (SHIFT | CONTROL | MOD1 | MOD4)
                hid = grabs.get((k.keycode, mods))
                if hid:
                    emit({'t': 'hotkey', 'id': hid})
        r, _, _ = select.select([sys.stdin, xfd], [], [], 0.5)
        if sys.stdin in r:
            line = sys.stdin.readline()
            if not line:
                return 0
            buf = line.strip()
            if not buf:
                continue
            try:
                msg = json.loads(buf)
            except ValueError:
                continue
            if msg.get('t') == 'hotkeys':
                set_list(msg.get('list'))
            elif msg.get('t') == 'quit':
                return 0


if __name__ == '__main__':
    sys.exit(main() or 0)
