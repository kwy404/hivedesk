# hivedesk overlay helper for Linux (live mode: the screen tutor draws on the screen).
# Run as `python3 -I linux-overlay.py`, started only by src/live/overlay.js after this file's SHA-256
# matched NATIVE_HELPERS in desktop/native.js. Needs python3 with GTK 3 (PyGObject, "gi") and an X11
# session with a compositor (for transparency). On Wayland a program cannot place an always on top
# window over other apps, so src/live/overlay.js does not start this there and uses the in app fallback.
#
# One transparent, undecorated popup window over every monitor, kept above, never focused, with an
# empty input shape: every click goes through to the apps below.
# Units: logical pixels of the X screen (src/live/coords.js maps physical pixels to them).
# stdin, one JSON object per line (src/live/protocol.js); stdout, JSON lines:
#   {"t":"ready","units":"logical","hotkeys":false}   or   {"t":"error","code":"no_compositor"} and exit 3
import json
import math
import os
import sys
import time

try:
    import gi
    gi.require_version('Gtk', '3.0')
    gi.require_version('Gdk', '3.0')
    from gi.repository import Gtk, Gdk, GLib
    import cairo
except Exception:  # noqa: BLE001
    sys.stdout.write('{"t":"error","code":"no_gtk"}\n')
    sys.stdout.flush()
    sys.exit(3)

ACCENT = (242 / 255, 169 / 255, 59 / 255)
PANEL = (22 / 255, 24 / 255, 29 / 255)
INK = (20 / 255, 22 / 255, 26 / 255)


def emit(obj):
    sys.stdout.write(json.dumps(obj) + '\n')
    sys.stdout.flush()


class Overlay:
    def __init__(self):
        self.cmds = []
        self.draw_alpha = 0.0
        self.draw_target = 0.0
        self.fade_step = 0.2
        self.fade_at = math.inf
        self.m_on = False
        self.mx = self.my = self.tx = self.ty = 0.0
        self.m_state = 'idle'
        self.m_alpha = 0.0
        self.phase = 0.0
        self.badge = None
        self.buf = b''

        screen = Gdk.Screen.get_default()
        visual = screen.get_rgba_visual() if screen else None
        if screen is None or visual is None or not screen.is_composited():
            emit({'t': 'error', 'code': 'no_compositor'})
            sys.exit(3)
        display = Gdk.Display.get_default()
        x0 = y0 = 0
        x1 = y1 = 1
        mons = []
        for i in range(display.get_n_monitors()):
            m = display.get_monitor(i)
            g = m.get_geometry()
            mons.append({'x': g.x, 'y': g.y, 'w': g.width, 'h': g.height, 'scale': m.get_scale_factor(), 'primary': bool(m.is_primary())})
            x0, y0 = min(x0, g.x), min(y0, g.y)
            x1, y1 = max(x1, g.x + g.width), max(y1, g.y + g.height)
        self.origin = (x0, y0)
        self.monitors = mons

        w = Gtk.Window(type=Gtk.WindowType.POPUP)
        w.set_visual(visual)
        w.set_app_paintable(True)
        w.set_decorated(False)
        w.set_keep_above(True)
        w.set_accept_focus(False)
        w.set_focus_on_map(False)
        w.set_skip_taskbar_hint(True)
        w.set_skip_pager_hint(True)
        w.set_type_hint(Gdk.WindowTypeHint.NOTIFICATION)
        w.move(x0, y0)
        w.resize(x1 - x0, y1 - y0)
        w.connect('draw', self.on_draw)
        w.connect('realize', self.on_realize)
        self.win = w
        w.show_all()
        GLib.io_add_watch(sys.stdin.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, self.on_input)
        GLib.timeout_add(50, self.on_tick)
        emit({'t': 'ready', 'units': 'logical', 'hotkeys': False, 'displays': mons})

    def on_realize(self, widget):
        # an empty input shape: the window takes no clicks at all
        widget.input_shape_combine_region(cairo.Region())

    # ---------- input ----------

    def on_input(self, fd, cond):
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            chunk = b''
        if not chunk:
            Gtk.main_quit()
            return False
        self.buf += chunk
        if len(self.buf) > 1 << 20:
            self.buf = b''
        while b'\n' in self.buf:
            line, self.buf = self.buf.split(b'\n', 1)
            if len(line) <= 65536:
                self.handle(line.decode('utf-8', 'replace'))
        return True

    def handle(self, line):
        try:
            m = json.loads(line)
        except ValueError:
            return
        if not isinstance(m, dict) or not isinstance(m.get('t'), str):
            return
        t = m['t']
        if t == 'draw':
            lst = m.get('cmds') if isinstance(m.get('cmds'), list) else []
            shapes = [c for c in lst if isinstance(c, dict) and c.get('t') and c.get('t') != 'fade'][:40]
            fade = next((c for c in lst if isinstance(c, dict) and c.get('t') == 'fade'), None)
            if not shapes:
                if fade and self.cmds:
                    self.draw_target = 0.0
                    self.fade_step = max(0.02, 50.0 / max(1, fade.get('ms') or 600))
                return
            self.cmds = shapes
            self.draw_alpha = 0.0
            self.draw_target = 1.0
            self.fade_at = time.time() + max(0.4, (fade.get('ms') or 600) / 1000.0) if fade else math.inf
        elif t == 'clear':
            self.cmds = []
            self.draw_alpha = self.draw_target = 0.0
        elif t == 'mascot':
            if m.get('hide'):
                self.m_on = False
                return
            self.tx, self.ty = float(m.get('x') or 0), float(m.get('y') or 0)
            if not self.m_on and self.m_alpha <= 0:
                self.mx, self.my = self.tx, self.ty
            self.m_state = str(m.get('state') or 'idle')
            self.m_on = True
        elif t == 'badge':
            self.badge = str(m.get('text') or '') if m.get('on') else None
        elif t == 'hotkeys':
            emit({'t': 'hotkeys', 'list': [], 'reason': 'not_supported'})
        elif t == 'quit':
            Gtk.main_quit()
        self.win.queue_draw()

    # ---------- animation ----------

    def on_tick(self):
        self.phase += 0.075
        busy = False
        if time.time() >= self.fade_at:
            self.draw_target = 0.0
            self.fade_at = math.inf
            self.fade_step = 0.12
        if abs(self.draw_alpha - self.draw_target) > 0.001:
            if self.draw_target > self.draw_alpha:
                self.draw_alpha = min(self.draw_target, self.draw_alpha + 0.25)
            else:
                self.draw_alpha = max(self.draw_target, self.draw_alpha - self.fade_step)
            if self.draw_alpha <= 0.001 and self.draw_target == 0:
                self.cmds = []
            busy = True
        if self.m_on or self.m_alpha > 0:
            self.mx += (self.tx - self.mx) * 0.2
            self.my += (self.ty - self.my) * 0.2
            self.m_alpha = min(1.0, self.m_alpha + 0.15) if self.m_on else max(0.0, self.m_alpha - 0.15)
            busy = True
        if busy:
            self.win.queue_draw()
        return True

    # ---------- drawing ----------

    def pill(self, cr, text, x, y):
        if not text:
            return
        cr.select_font_face('Sans', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
        cr.set_font_size(13)
        ext = cr.text_extents(text)
        h = 24
        w = ext.x_advance + 20
        self.round_rect(cr, x, y - h / 2, w, h, h / 2)
        cr.set_source_rgba(*PANEL, 0.93)
        cr.fill_preserve()
        cr.set_source_rgba(1, 1, 1, 0.27)
        cr.set_line_width(1)
        cr.stroke()
        cr.set_source_rgba(0.96, 0.96, 0.97, 1)
        cr.move_to(x + 10, y + 4.5)
        cr.show_text(text)

    @staticmethod
    def round_rect(cr, x, y, w, h, r):
        r = min(r, w / 2, h / 2)
        cr.new_sub_path()
        cr.arc(x + w - r, y + r, r, -math.pi / 2, 0)
        cr.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
        cr.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
        cr.arc(x + r, y + r, r, math.pi, 1.5 * math.pi)
        cr.close_path()

    def draw_cmd(self, cr, c):
        t = c.get('t')
        if t == 'circle':
            x, y, r = float(c.get('x', 0)), float(c.get('y', 0)), float(c.get('r', 20))
            for width, alpha in ((8, 0.24), (3, 1)):
                cr.arc(x, y, r, 0, 2 * math.pi)
                cr.set_source_rgba(*ACCENT, alpha)
                cr.set_line_width(width)
                cr.stroke()
        elif t == 'rect':
            x, y, w, h = (float(c.get(k, 0)) for k in ('x', 'y', 'w', 'h'))
            self.round_rect(cr, x, y, w, h, 6)
            cr.set_source_rgba(*ACCENT, 0.13)
            cr.fill_preserve()
            cr.set_source_rgba(*ACCENT, 0.24)
            cr.set_line_width(8)
            cr.stroke_preserve()
            cr.set_source_rgba(*ACCENT, 1)
            cr.set_line_width(2.5)
            cr.stroke()
        elif t == 'arrow':
            (ax, ay), (bx, by) = c.get('from', [0, 0]), c.get('to', [0, 0])
            ang = math.atan2(by - ay, bx - ax)
            head = 16
            cr.set_line_cap(cairo.LINE_CAP_ROUND)
            for width, rgb, alpha in ((7, (1, 1, 1), 0.6), (4, ACCENT, 1)):
                cr.move_to(ax, ay)
                cr.line_to(bx - math.cos(ang) * head * 0.6, by - math.sin(ang) * head * 0.6)
                cr.set_source_rgba(*rgb, alpha)
                cr.set_line_width(width)
                cr.stroke()
            cr.move_to(bx, by)
            cr.line_to(bx - math.cos(ang - 0.45) * head, by - math.sin(ang - 0.45) * head)
            cr.line_to(bx - math.cos(ang + 0.45) * head, by - math.sin(ang + 0.45) * head)
            cr.close_path()
            cr.set_source_rgba(*ACCENT, 1)
            cr.fill()
        elif t == 'step':
            x, y = float(c.get('x', 0)), float(c.get('y', 0))
            cr.arc(x, y, 15, 0, 2 * math.pi)
            cr.set_source_rgba(1, 1, 1, 0.92)
            cr.fill()
            cr.arc(x, y, 13, 0, 2 * math.pi)
            cr.set_source_rgba(*ACCENT, 1)
            cr.fill()
            n = str(c.get('n', ''))
            cr.select_font_face('Sans', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
            cr.set_font_size(12.5)
            e = cr.text_extents(n)
            cr.set_source_rgba(*INK, 1)
            cr.move_to(x - e.x_advance / 2, y + e.height / 2)
            cr.show_text(n)
            self.pill(cr, str(c.get('label') or ''), x + 22, y)
        elif t == 'label':
            self.pill(cr, str(c.get('text') or ''), float(c.get('x', 0)), float(c.get('y', 0)))

    def draw_mascot(self, cr):
        r = 22.0
        pointing = self.m_state == 'pointing'
        side_x = 1 if pointing and self.tx - 70 < self.origin[0] else -1
        side_y = 1 if pointing and self.ty - 70 < self.origin[1] else -1
        cx = self.mx + (side_x * 46 if pointing else 0)
        cy = self.my + (side_y * 46 if pointing else 0)
        listening = self.m_state == 'listening'
        breathe = 1 + 0.09 * (0.5 + 0.5 * math.sin(self.phase * 4)) if listening else 1 + 0.03 * math.sin(self.phase * 1.2)
        a = self.m_alpha
        glow = cairo.RadialGradient(cx, cy, 0, cx, cy, r * 1.9 * breathe)
        glow.add_color_stop_rgba(0, *ACCENT, (0.45 if listening else 0.3) * a)
        glow.add_color_stop_rgba(1, *ACCENT, 0)
        cr.set_source(glow)
        cr.arc(cx, cy, r * 1.9 * breathe, 0, 2 * math.pi)
        cr.fill()
        if pointing:
            ang = math.atan2(-side_y, -side_x)
            cr.move_to(cx + math.cos(ang + 0.42) * r * 1.02, cy + math.sin(ang + 0.42) * r * 1.02)
            cr.line_to(cx + math.cos(ang) * r * 2.6, cy + math.sin(ang) * r * 2.6)
            cr.line_to(cx + math.cos(ang - 0.42) * r * 1.02, cy + math.sin(ang - 0.42) * r * 1.02)
            cr.close_path()
            cr.set_source_rgba(*ACCENT, a)
            cr.fill()
        br = r * breathe
        body = cairo.LinearGradient(cx - br, cy - br, cx + br, cy + br)
        body.add_color_stop_rgba(0, 58 / 255, 63 / 255, 72 / 255, a)
        body.add_color_stop_rgba(1, 16 / 255, 18 / 255, 22 / 255, a)
        cr.arc(cx, cy, br, 0, 2 * math.pi)
        cr.set_source(body)
        cr.fill_preserve()
        cr.set_source_rgba(1, 1, 1, 0.27 * a)
        cr.set_line_width(1.2)
        cr.stroke()
        ir = r * 0.68
        cr.arc(cx, cy, ir, 0, 2 * math.pi)
        cr.set_source_rgba(1, 1, 1, 0.2 * a)
        cr.set_line_width(1.6)
        cr.stroke()
        start = math.radians((self.phase * 140) % 360) if self.m_state == 'thinking' else -math.pi / 2
        sweep = math.radians(110 if self.m_state == 'thinking' else 300)
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        cr.arc(cx, cy, ir, start, start + sweep)
        cr.set_source_rgba(*ACCENT, a)
        cr.set_line_width(2.2)
        cr.stroke()
        if self.m_state == 'talking':
            for i in range(3):
                hgt = r * (0.22 + 0.2 * (0.5 + 0.5 * math.sin(self.phase * 7 + i * 1.3)))
                bw = r * 0.12
                self.round_rect(cr, cx + (i - 1) * r * 0.24 - bw / 2, cy - hgt / 2, bw, hgt, bw / 2)
                cr.set_source_rgba(*ACCENT, a)
                cr.fill()
        else:
            core = r * (0.2 + 0.06 * math.sin(self.phase * 4) if listening else 0.18)
            cr.arc(cx, cy, core, 0, 2 * math.pi)
            cr.set_source_rgba(*ACCENT, a)
            cr.fill()

    def draw_badge(self, cr):
        prim = next((m for m in self.monitors if m['primary']), self.monitors[0] if self.monitors else {'x': 0, 'y': 0, 'w': 800})
        cr.select_font_face('Sans', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
        cr.set_font_size(12.5)
        e = cr.text_extents(self.badge)
        w, h = e.x_advance + 40, 26
        x = prim['x'] + (prim['w'] - w) / 2
        y = prim['y'] + 8
        self.round_rect(cr, x, y, w, h, h / 2)
        cr.set_source_rgba(*PANEL, 0.93)
        cr.fill_preserve()
        cr.set_source_rgba(1, 1, 1, 0.27)
        cr.set_line_width(1)
        cr.stroke()
        cr.arc(x + 16, y + h / 2, 4, 0, 2 * math.pi)
        cr.set_source_rgba(230 / 255, 72 / 255, 62 / 255, 1)
        cr.fill()
        cr.set_source_rgba(0.96, 0.96, 0.97, 1)
        cr.move_to(x + 26, y + h / 2 + 4.5)
        cr.show_text(self.badge)

    def on_draw(self, widget, cr):
        cr.set_operator(cairo.OPERATOR_SOURCE)
        cr.set_source_rgba(0, 0, 0, 0)
        cr.paint()
        cr.set_operator(cairo.OPERATOR_OVER)
        cr.translate(-self.origin[0], -self.origin[1])
        if self.cmds and self.draw_alpha > 0:
            cr.push_group()
            for c in self.cmds:
                self.draw_cmd(cr, c)
            cr.pop_group_to_source()
            cr.paint_with_alpha(self.draw_alpha)
        if self.m_alpha > 0:
            self.draw_mascot(cr)
        if self.badge:
            self.draw_badge(cr)
        return False


if __name__ == '__main__':
    Overlay()
    Gtk.main()
