# hivedesk overlay helper for Windows (live mode: the screen tutor draws on the screen).
# Started only by src/live/overlay.js, and only after this file's SHA-256 matched the entry in
# NATIVE_HELPERS of desktop/native.js. No compiled binary: inline C# compiled by Add-Type at start.
#
# Three small layered windows (WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW |
# WS_EX_NOACTIVATE): they never take the focus, every click goes through them, and they are excluded from
# screen captures where Windows allows it (SetWindowDisplayAffinity, Windows 10 2004 and later), so the
# tutor's own drawings do not confuse what it sees.
#   drawings  sized to the bounding box of the current arrows, circles, highlights, steps and labels
#   mascot    a small square that glides to its target and animates its state
#   badge     the "live" pill at the top of the primary screen
# Per monitor DPI aware: every coordinate is a physical pixel of the virtual desktop.
#
# stdin, one JSON object per line (src/live/protocol.js):
#   {"t":"draw","cmds":[...]}  {"t":"clear"}  {"t":"mascot","x":0,"y":0,"state":"idle"}  {"t":"mascot","hide":true}
#   {"t":"badge","on":true,"text":"Live"}  {"t":"hotkeys","list":[{"id":"stop","mods":16390,"vk":88}]}  {"t":"quit"}
#   A draw with only a fade fades the current drawings out; a draw with shapes and a fade shows them, then
#   fades them out after that many milliseconds.
# stdout, JSON lines: {"t":"ready","units":"physical","hotkeys":true,"displays":[...]}, {"t":"hotkey","id":"stop"}
# The helper exits when stdin closes.
$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class HdLayer : Form {
  [StructLayout(LayoutKind.Sequential)] public struct PT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct SZ { public int W; public int H; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLEND { public byte Op; public byte Flags; public byte Alpha; public byte Format; }
  [DllImport("user32.dll", SetLastError = true)] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref PT pos, ref SZ size, IntPtr src, ref PT srcPos, int key, ref BLEND blend, int flags);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h, uint affinity);

  public HdLayer() {
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.Manual;
    Size = new Size(1, 1);
  }

  protected override bool ShowWithoutActivation { get { return true; } }

  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      // layered, click through, topmost, tool window (no taskbar, no Alt+Tab), never activated
      cp.ExStyle |= 0x00080000 | 0x00000020 | 0x00000008 | 0x00000080 | 0x08000000;
      return cp;
    }
  }

  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    try { SetWindowDisplayAffinity(Handle, 0x11); } catch { }
  }

  // Shows a premultiplied ARGB bitmap at a physical position with a constant alpha on top.
  public void Present(Bitmap bmp, int x, int y, byte alpha) {
    IntPtr screen = GetDC(IntPtr.Zero);
    IntPtr mem = CreateCompatibleDC(screen);
    IntPtr hb = IntPtr.Zero, old = IntPtr.Zero;
    try {
      hb = bmp.GetHbitmap(Color.FromArgb(0));
      old = SelectObject(mem, hb);
      PT pos = new PT(); pos.X = x; pos.Y = y;
      SZ size = new SZ(); size.W = bmp.Width; size.H = bmp.Height;
      PT src = new PT();
      BLEND b = new BLEND(); b.Op = 0; b.Flags = 0; b.Alpha = alpha; b.Format = 1;
      UpdateLayeredWindow(Handle, screen, ref pos, ref size, mem, ref src, 0, ref b, 2);
    } finally {
      ReleaseDC(IntPtr.Zero, screen);
      if (hb != IntPtr.Zero) { SelectObject(mem, old); DeleteObject(hb); }
      DeleteDC(mem);
    }
    if (!Visible) Show();
  }
}

public class HdOverlay {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(HdLayer.PT p, uint flags);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr mon, int type, out uint dx, out uint dy);

  static readonly Color Accent = Color.FromArgb(242, 169, 59);
  static readonly Color Ink = Color.FromArgb(20, 22, 26);
  static readonly Color Panel = Color.FromArgb(236, 22, 24, 29);

  readonly object outLock = new object();
  readonly JavaScriptSerializer json = new JavaScriptSerializer();
  HdKeys keys;
  HdLayer draw, mascot, badge;
  System.Windows.Forms.Timer anim;
  List<Dictionary<string, object>> cmds = new List<Dictionary<string, object>>();
  Bitmap drawBmp; int drawX, drawY; double drawAlpha = 0, drawTarget = 0, fadeStep = 0.2; DateTime fadeAt = DateTime.MaxValue; int fadeMs = 0;
  bool mascotOn = false; double mx, my, tx, ty; string mState = "idle"; double phase = 0; double mAlpha = 0;
  readonly List<string> hotkeyIds = new List<string>();

  public void Emit(string s) { lock (outLock) { Console.Out.Write(s + "\n"); Console.Out.Flush(); } }
  static string Num(double v) { return Math.Round(v).ToString(System.Globalization.CultureInfo.InvariantCulture); }
  static double D(object o, double d) {
    if (o == null) return d;
    try { return Convert.ToDouble(o, System.Globalization.CultureInfo.InvariantCulture); } catch { return d; }
  }
  static string S(object o) { return o == null ? "" : o.ToString(); }

  static double ScaleAt(int x, int y) {
    try {
      HdLayer.PT p = new HdLayer.PT(); p.X = x; p.Y = y;
      IntPtr m = MonitorFromPoint(p, 2);
      uint dx, dy;
      if (GetDpiForMonitor(m, 0, out dx, out dy) == 0 && dx > 0) return dx / 96.0;
    } catch { }
    return 1.0;
  }

  static GraphicsPath Round(RectangleF r, float rad) {
    GraphicsPath p = new GraphicsPath();
    float d = Math.Min(rad * 2, Math.Min(r.Width, r.Height));
    p.AddArc(r.X, r.Y, d, d, 180, 90);
    p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
    p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
    p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
    p.CloseFigure();
    return p;
  }

  static Graphics Smooth(Bitmap b) {
    Graphics g = Graphics.FromImage(b);
    g.SmoothingMode = SmoothingMode.AntiAlias;
    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
    g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
    g.Clear(Color.Transparent);
    return g;
  }

  // ---------- drawings ----------

  static void Pill(Graphics g, string text, float x, float y, float s, bool leftAnchored) {
    if (text.Length == 0) return;
    using (Font f = new Font("Segoe UI Semibold", 10.5f * s, FontStyle.Regular, GraphicsUnit.Point)) {
      SizeF sz = g.MeasureString(text, f);
      float padX = 10 * s, h = sz.Height + 8 * s;
      RectangleF r = new RectangleF(leftAnchored ? x : x - sz.Width - padX * 2, y - h / 2, sz.Width + padX * 2, h);
      using (GraphicsPath p = Round(r, h / 2)) {
        using (SolidBrush bg = new SolidBrush(Panel)) g.FillPath(bg, p);
        using (Pen line = new Pen(Color.FromArgb(70, 255, 255, 255), 1f * s)) g.DrawPath(line, p);
      }
      using (SolidBrush fg = new SolidBrush(Color.FromArgb(245, 245, 247))) g.DrawString(text, f, fg, r.X + padX, r.Y + 4 * s);
    }
  }

  void Bounds(Dictionary<string, object> c, ref double x0, ref double y0, ref double x1, ref double y1) {
    string t = S(c["t"]);
    double m = 60 * ScaleAt((int)D(c.ContainsKey("x") ? c["x"] : 0, 0), (int)D(c.ContainsKey("y") ? c["y"] : 0, 0));
    if (t == "arrow") {
      object[] f = c["from"] as object[]; object[] to = c["to"] as object[];
      if (f == null || to == null) return;
      Grow(D(f[0], 0), D(f[1], 0), 30, ref x0, ref y0, ref x1, ref y1);
      Grow(D(to[0], 0), D(to[1], 0), 30, ref x0, ref y0, ref x1, ref y1);
    } else if (t == "circle") {
      double r = D(c["r"], 20);
      Grow(D(c["x"], 0), D(c["y"], 0), r + 24, ref x0, ref y0, ref x1, ref y1);
    } else if (t == "rect") {
      Grow(D(c["x"], 0), D(c["y"], 0), 24, ref x0, ref y0, ref x1, ref y1);
      Grow(D(c["x"], 0) + D(c["w"], 0), D(c["y"], 0) + D(c["h"], 0), 24, ref x0, ref y0, ref x1, ref y1);
    } else if (t == "step" || t == "label") {
      double x = D(c["x"], 0), y = D(c["y"], 0);
      Grow(x, y, m, ref x0, ref y0, ref x1, ref y1);
      Grow(x + 520 * m / 60, y, m, ref x0, ref y0, ref x1, ref y1);
    }
  }

  static void Grow(double x, double y, double pad, ref double x0, ref double y0, ref double x1, ref double y1) {
    x0 = Math.Min(x0, x - pad); y0 = Math.Min(y0, y - pad);
    x1 = Math.Max(x1, x + pad); y1 = Math.Max(y1, y + pad);
  }

  void RenderDrawings() {
    if (drawBmp != null) { drawBmp.Dispose(); drawBmp = null; }
    double x0 = double.MaxValue, y0 = double.MaxValue, x1 = double.MinValue, y1 = double.MinValue;
    foreach (Dictionary<string, object> c in cmds) Bounds(c, ref x0, ref y0, ref x1, ref y1);
    if (x0 >= x1 || y0 >= y1) { draw.Hide(); return; }
    Rectangle vs = SystemInformation.VirtualScreen;
    x0 = Math.Max(vs.Left, x0); y0 = Math.Max(vs.Top, y0); x1 = Math.Min(vs.Right, x1); y1 = Math.Min(vs.Bottom, y1);
    int w = Math.Max(1, (int)(x1 - x0)), h = Math.Max(1, (int)(y1 - y0));
    drawX = (int)x0; drawY = (int)y0;
    drawBmp = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
    using (Graphics g = Smooth(drawBmp)) {
      g.TranslateTransform(-drawX, -drawY);
      foreach (Dictionary<string, object> c in cmds) DrawOne(g, c);
    }
  }

  void DrawOne(Graphics g, Dictionary<string, object> c) {
    string t = S(c["t"]);
    float s = (float)ScaleAt((int)D(c.ContainsKey("x") ? c["x"] : 0, 0), (int)D(c.ContainsKey("y") ? c["y"] : 0, 0));
    if (t == "circle") {
      float x = (float)D(c["x"], 0), y = (float)D(c["y"], 0), r = (float)D(c["r"], 20);
      using (Pen glow = new Pen(Color.FromArgb(60, Accent), 10 * s)) g.DrawEllipse(glow, x - r, y - r, r * 2, r * 2);
      using (Pen pen = new Pen(Accent, 3.5f * s)) g.DrawEllipse(pen, x - r, y - r, r * 2, r * 2);
    } else if (t == "rect") {
      RectangleF r = new RectangleF((float)D(c["x"], 0), (float)D(c["y"], 0), (float)D(c["w"], 1), (float)D(c["h"], 1));
      using (GraphicsPath p = Round(r, 6 * s)) {
        using (SolidBrush fill = new SolidBrush(Color.FromArgb(34, Accent))) g.FillPath(fill, p);
        using (Pen glow = new Pen(Color.FromArgb(60, Accent), 9 * s)) g.DrawPath(glow, p);
        using (Pen pen = new Pen(Accent, 3f * s)) g.DrawPath(pen, p);
      }
    } else if (t == "arrow") {
      object[] f = c["from"] as object[]; object[] to = c["to"] as object[];
      if (f == null || to == null) return;
      PointF a = new PointF((float)D(f[0], 0), (float)D(f[1], 0)), b = new PointF((float)D(to[0], 0), (float)D(to[1], 0));
      using (Pen under = new Pen(Color.FromArgb(150, 255, 255, 255), 8 * s)) { under.StartCap = LineCap.Round; under.CustomEndCap = new AdjustableArrowCap(3.4f, 3.4f, true); g.DrawLine(under, a, b); }
      using (Pen pen = new Pen(Accent, 4.5f * s)) { pen.StartCap = LineCap.Round; pen.CustomEndCap = new AdjustableArrowCap(4.2f, 4.2f, true); g.DrawLine(pen, a, b); }
    } else if (t == "step") {
      float x = (float)D(c["x"], 0), y = (float)D(c["y"], 0), r = 13 * s;
      using (SolidBrush ring = new SolidBrush(Color.FromArgb(235, 255, 255, 255))) g.FillEllipse(ring, x - r - 2 * s, y - r - 2 * s, (r + 2 * s) * 2, (r + 2 * s) * 2);
      using (SolidBrush dot = new SolidBrush(Accent)) g.FillEllipse(dot, x - r, y - r, r * 2, r * 2);
      using (Font f = new Font("Segoe UI", 9.5f * s, FontStyle.Bold))
      using (SolidBrush ink = new SolidBrush(Ink)) {
        string n = S(c["n"]);
        SizeF sz = g.MeasureString(n, f);
        g.DrawString(n, f, ink, x - sz.Width / 2, y - sz.Height / 2);
      }
      Pill(g, S(c.ContainsKey("label") ? c["label"] : ""), x + r + 8 * s, y, s, true);
    } else if (t == "label") {
      Pill(g, S(c["text"]), (float)D(c["x"], 0), (float)D(c["y"], 0), s, true);
    }
  }

  // ---------- mascot ----------

  void RenderMascot() {
    double s = ScaleAt((int)mx, (int)my);
    int size = (int)(150 * s);
    bool pointing = mState == "pointing";
    // when pointing, (tx, ty) is the target: the orb sits up and left of it (right of it near the left edge)
    Rectangle vs = SystemInformation.VirtualScreen;
    double sideX = pointing && tx - 70 * s < vs.Left ? 1 : -1;
    double sideY = pointing && ty - 70 * s < vs.Top ? 1 : -1;
    double cx = mx + (pointing ? sideX * 46 * s : 0), cy = my + (pointing ? sideY * 46 * s : 0);
    using (Bitmap b = new Bitmap(size, size, System.Drawing.Imaging.PixelFormat.Format32bppPArgb)) {
      using (Graphics g = Smooth(b)) {
        float c = size / 2f, r = (float)(22 * s);
        float breathe = (float)(1 + 0.03 * Math.Sin(phase * 1.2));
        if (mState == "listening") breathe = (float)(1 + 0.09 * (0.5 + 0.5 * Math.Sin(phase * 4)));
        float gr = r * 1.9f * breathe;
        using (GraphicsPath gp = new GraphicsPath()) {
          gp.AddEllipse(c - gr, c - gr, gr * 2, gr * 2);
          using (PathGradientBrush glow = new PathGradientBrush(gp)) {
            glow.CenterColor = Color.FromArgb(mState == "listening" ? 120 : 80, Accent);
            glow.SurroundColors = new Color[] { Color.FromArgb(0, Accent) };
            g.FillPath(glow, gp);
          }
        }
        if (pointing) {
          // the directional tip, from the orb toward the target
          double ang = Math.Atan2(-sideY, -sideX);
          PointF tip = new PointF(c + (float)(Math.Cos(ang) * r * 2.6), c + (float)(Math.Sin(ang) * r * 2.6));
          PointF l = new PointF(c + (float)(Math.Cos(ang + 0.42) * r * 1.02), c + (float)(Math.Sin(ang + 0.42) * r * 1.02));
          PointF rr = new PointF(c + (float)(Math.Cos(ang - 0.42) * r * 1.02), c + (float)(Math.Sin(ang - 0.42) * r * 1.02));
          using (SolidBrush tb = new SolidBrush(Accent)) g.FillPolygon(tb, new PointF[] { l, tip, rr });
        }
        RectangleF body = new RectangleF(c - r * breathe, c - r * breathe, r * 2 * breathe, r * 2 * breathe);
        using (LinearGradientBrush lb = new LinearGradientBrush(body, Color.FromArgb(255, 58, 63, 72), Color.FromArgb(255, 16, 18, 22), 60f)) g.FillEllipse(lb, body);
        using (Pen edge = new Pen(Color.FromArgb(70, 255, 255, 255), 1.2f * (float)s)) g.DrawEllipse(edge, body);
        float ir = r * 0.68f;
        RectangleF ring = new RectangleF(c - ir, c - ir, ir * 2, ir * 2);
        using (Pen track = new Pen(Color.FromArgb(50, 255, 255, 255), 1.6f * (float)s)) g.DrawEllipse(track, ring);
        float start = mState == "thinking" ? (float)(phase * 140 % 360) : -90f;
        float sweep = mState == "thinking" ? 110f : 300f;
        using (Pen arc = new Pen(Accent, 2.2f * (float)s)) { arc.StartCap = LineCap.Round; arc.EndCap = LineCap.Round; g.DrawArc(arc, ring, start, sweep); }
        if (mState == "talking") {
          using (SolidBrush wave = new SolidBrush(Accent)) {
            for (int i = 0; i < 3; i++) {
              float hgt = (float)(r * (0.22 + 0.2 * (0.5 + 0.5 * Math.Sin(phase * 7 + i * 1.3))));
              float bw = r * 0.12f, bx = c + (i - 1) * r * 0.24f - bw / 2;
              using (GraphicsPath p = Round(new RectangleF(bx, c - hgt / 2, bw, hgt), bw / 2)) g.FillPath(wave, p);
            }
          }
        } else {
          float core = r * (mState == "listening" ? 0.2f + 0.06f * (float)Math.Sin(phase * 4) : 0.18f);
          using (SolidBrush cb = new SolidBrush(Accent)) g.FillEllipse(cb, c - core, c - core, core * 2, core * 2);
        }
      }
      mascot.Present(b, (int)(cx - size / 2.0), (int)(cy - size / 2.0), (byte)Math.Max(0, Math.Min(255, mAlpha * 255)));
    }
  }

  // ---------- badge ----------

  void ShowBadge(bool on, string text) {
    if (!on) { badge.Hide(); return; }
    Rectangle wa = Screen.PrimaryScreen.WorkingArea;
    float s = (float)ScaleAt(wa.Left + wa.Width / 2, wa.Top + 10);
    using (Bitmap tmp = new Bitmap(1, 1)) using (Graphics mg = Graphics.FromImage(tmp)) using (Font f = new Font("Segoe UI Semibold", 9.5f * s)) {
      SizeF sz = mg.MeasureString(text, f);
      int w = (int)(sz.Width + 40 * s), h = (int)(sz.Height + 12 * s);
      using (Bitmap b = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppPArgb)) {
        using (Graphics g = Smooth(b)) {
          using (GraphicsPath p = Round(new RectangleF(0.5f, 0.5f, w - 1, h - 1), h / 2f)) {
            using (SolidBrush bg = new SolidBrush(Panel)) g.FillPath(bg, p);
            using (Pen line = new Pen(Color.FromArgb(70, 255, 255, 255), 1f)) g.DrawPath(line, p);
          }
          float d = 8 * s;
          using (SolidBrush red = new SolidBrush(Color.FromArgb(230, 72, 62))) g.FillEllipse(red, 12 * s, h / 2f - d / 2, d, d);
          using (SolidBrush fg = new SolidBrush(Color.FromArgb(245, 245, 247))) g.DrawString(text, f, fg, 26 * s, (h - sz.Height) / 2);
        }
        badge.Present(b, wa.Left + (wa.Width - w) / 2, wa.Top + (int)(8 * s), 255);
      }
    }
  }

  // ---------- loop ----------

  void Tick() {
    phase += 0.05;
    if (drawBmp != null) {
      if (DateTime.UtcNow >= fadeAt) { drawTarget = 0; fadeAt = DateTime.MaxValue; fadeStep = Math.Max(0.02, 33.0 / Math.Max(1, fadeMs)); }
      if (Math.Abs(drawAlpha - drawTarget) > 0.001) {
        drawAlpha = drawTarget > drawAlpha ? Math.Min(drawTarget, drawAlpha + 0.2) : Math.Max(drawTarget, drawAlpha - fadeStep);
        if (drawAlpha <= 0.001 && drawTarget == 0) { draw.Hide(); drawBmp.Dispose(); drawBmp = null; cmds.Clear(); }
        else draw.Present(drawBmp, drawX, drawY, (byte)(drawAlpha * 255));
      }
    }
    if (mascotOn || mAlpha > 0) {
      mx += (tx - mx) * 0.16; my += (ty - my) * 0.16;
      mAlpha = mascotOn ? Math.Min(1, mAlpha + 0.12) : Math.Max(0, mAlpha - 0.12);
      if (mAlpha <= 0) mascot.Hide(); else RenderMascot();
    }
  }

  void Handle(string line) {
    Dictionary<string, object> m;
    try { m = json.DeserializeObject(line) as Dictionary<string, object>; } catch { return; }
    if (m == null || !m.ContainsKey("t")) return;
    string t = S(m["t"]);
    if (t == "draw") {
      object[] list = m.ContainsKey("cmds") ? m["cmds"] as object[] : null;
      List<Dictionary<string, object>> shapes = new List<Dictionary<string, object>>();
      int fade = -1;
      if (list != null) foreach (object o in list) {
        Dictionary<string, object> c = o as Dictionary<string, object>;
        if (c == null || !c.ContainsKey("t")) continue;
        if (S(c["t"]) == "fade") fade = (int)D(c.ContainsKey("ms") ? c["ms"] : 600, 600);
        else if (shapes.Count < 40) shapes.Add(c);
      }
      if (shapes.Count == 0) {
        if (fade >= 0 && drawBmp != null) { drawTarget = 0; fadeStep = Math.Max(0.02, 33.0 / Math.Max(1, fade)); }
        return;
      }
      cmds = shapes;
      RenderDrawings();
      drawAlpha = 0; drawTarget = 1;
      if (fade >= 0) { fadeAt = DateTime.UtcNow.AddMilliseconds(Math.Max(400, fade)); fadeMs = 400; } else fadeAt = DateTime.MaxValue;
    } else if (t == "clear") {
      cmds.Clear(); drawTarget = 0; drawAlpha = 0;
      if (drawBmp != null) { drawBmp.Dispose(); drawBmp = null; }
      draw.Hide();
    } else if (t == "mascot") {
      if (m.ContainsKey("hide") && m["hide"] is bool && (bool)m["hide"]) { mascotOn = false; return; }
      tx = D(m["x"], 0); ty = D(m["y"], 0);
      if (!mascotOn && mAlpha <= 0) { mx = tx; my = ty; }
      mState = m.ContainsKey("state") ? S(m["state"]) : "idle";
      mascotOn = true;
    } else if (t == "badge") {
      bool on = m.ContainsKey("on") && m["on"] is bool && (bool)m["on"];
      ShowBadge(on, m.ContainsKey("text") ? S(m["text"]) : "");
    } else if (t == "hotkeys") {
      for (int i = 0; i < hotkeyIds.Count; i++) UnregisterHotKey(keys.Handle, i + 1);
      hotkeyIds.Clear();
      object[] list = m.ContainsKey("list") ? m["list"] as object[] : null;
      if (list == null) return;
      StringBuilder ok = new StringBuilder("[");
      foreach (object o in list) {
        Dictionary<string, object> h = o as Dictionary<string, object>;
        if (h == null || hotkeyIds.Count >= 8) continue;
        hotkeyIds.Add(S(h["id"]));
        bool done = RegisterHotKey(keys.Handle, hotkeyIds.Count, (uint)D(h["mods"], 0), (uint)D(h["vk"], 0));
        if (ok.Length > 1) ok.Append(",");
        ok.Append("{\"id\":\"" + S(h["id"]).Replace("\"", "") + "\",\"ok\":" + (done ? "true" : "false") + "}");
      }
      Emit("{\"t\":\"hotkeys\",\"list\":" + ok.Append("]").ToString() + "}");
    } else if (t == "quit") {
      Environment.Exit(0);
    }
  }

  public void OnHotkey(int id) {
    if (id >= 1 && id <= hotkeyIds.Count) Emit("{\"t\":\"hotkey\",\"id\":\"" + hotkeyIds[id - 1].Replace("\"", "") + "\"}");
  }

  void ReadLoop() {
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      if (line.Length > 65536) continue;
      string l = line;
      try { draw.BeginInvoke((MethodInvoker)delegate { Handle(l); }); } catch { }
    }
    Environment.Exit(0);
  }

  string Displays() {
    StringBuilder sb = new StringBuilder("[");
    Screen[] all = Screen.AllScreens;
    for (int i = 0; i < all.Length; i++) {
      Rectangle b = all[i].Bounds;
      if (i > 0) sb.Append(",");
      sb.Append("{\"x\":" + Num(b.X) + ",\"y\":" + Num(b.Y) + ",\"w\":" + Num(b.Width) + ",\"h\":" + Num(b.Height) + ",\"scale\":" + ScaleAt(b.X + 1, b.Y + 1).ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"primary\":" + (all[i].Primary ? "true" : "false") + "}");
    }
    return sb.Append("]").ToString();
  }

  public void Run() {
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { try { SetProcessDPIAware(); } catch { } }
    Console.InputEncoding = new UTF8Encoding(false);
    Console.OutputEncoding = new UTF8Encoding(false);
    draw = new HdLayer(); mascot = new HdLayer(); badge = new HdLayer();
    keys = new HdKeys(this);
    IntPtr h1 = draw.Handle, h2 = mascot.Handle, h3 = badge.Handle;
    anim = new System.Windows.Forms.Timer();
    anim.Interval = 33;
    anim.Tick += delegate(object s, EventArgs e) { try { Tick(); } catch { } };
    anim.Start();
    Emit("{\"t\":\"ready\",\"units\":\"physical\",\"hotkeys\":true,\"displays\":" + Displays() + "}");
    Thread reader = new Thread(ReadLoop); reader.IsBackground = true; reader.Start();
    Application.Run(new ApplicationContext());
  }
}

// A message only window for WM_HOTKEY.
public class HdKeys : NativeWindow {
  readonly HdOverlay owner;
  public HdKeys(HdOverlay o) { owner = o; CreateHandle(new CreateParams()); }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x0312) owner.OnHotkey(m.WParam.ToInt32());
    base.WndProc(ref m);
  }
}
'@

Add-Type -TypeDefinition $source -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Web.Extensions
$overlay = New-Object HdOverlay
$overlay.Run()
