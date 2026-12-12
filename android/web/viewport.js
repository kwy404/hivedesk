// Keeps the page inside the parts of the screen it can use: the status bar, the navigation bar, the
// display cutout and the keyboard. Modern WebViews give env(safe-area-inset-*); some 2023 and 2024
// Android System WebView versions report 0 under edge to edge, so the real overlap from HiveNative.insets
// is written to --hd-inset-* and the stylesheet takes the larger of both (never the sum). The keyboard
// overlap comes from the plugin when the web view is not resized, or from visualViewport in a browser.

/** The CSS variables for the given insets and keyboard overlap (all in CSS pixels). */
export function insetVars(ins, kb = 0) {
  const n = (v) => Math.max(0, Math.min(400, Math.round(Number(v) || 0)));
  const keyboard = Math.max(n(kb), n(ins?.ime));
  return {
    '--hd-inset-t': `${n(ins?.top)}px`,
    '--hd-inset-r': `${n(ins?.right)}px`,
    '--hd-inset-l': `${n(ins?.left)}px`,
    // With the keyboard open the composer sits on the keyboard, not on the navigation bar under it.
    '--hd-inset-b': `${Math.max(n(ins?.bottom), keyboard)}px`,
    '--hd-kb': `${keyboard}px`
  };
}

/** How much of the layout viewport the on-screen keyboard covers in a browser (0 when the page was resized). */
export function keyboardOverlap(win) {
  const vv = win?.visualViewport;
  if (!vv) return 0;
  const covered = win.innerHeight - vv.height - vv.offsetTop;
  return covered > 80 ? covered : 0; // small differences are the URL bar or rounding
}

/**
 * Starts following the insets. `read` is HiveNative.insets (or null in a browser).
 * @param {{ win?: Window, read?: () => Promise<any>, onKeyboard?: (fn: Function) => void }} o
 */
export function followViewport(o = {}) {
  const win = o.win || window;
  const root = win.document.documentElement;
  let pending = 0;
  const apply = async () => {
    pending = 0;
    const ins = o.read ? await o.read().catch(() => null) : null;
    const vars = insetVars(ins, keyboardOverlap(win));
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    root.classList.toggle('hd-kb-open', vars['--hd-kb'] !== '0px');
  };
  const soon = () => { if (!pending) pending = win.setTimeout(apply, 60); };
  win.addEventListener('resize', soon);
  win.addEventListener('orientationchange', soon);
  win.visualViewport?.addEventListener('resize', soon);
  o.onKeyboard?.(soon);
  return apply();
}
