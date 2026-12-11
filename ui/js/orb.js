// The hivedesk assistant mark: an abstract orb, no face, no character. It reads the theme (accent, panel and
// text colors) so it fits light, dark and every custom theme. Styles and motion live in ui/css/orb.css and
// follow html[data-motion] and prefers-reduced-motion. States:
//   idle       a slow breath of the halo
//   listening  the halo and the core pulse softly
//   thinking   a short arc turns around the core
//   pointing   a fine tip on the edge, aimed with setAngle(deg) (0 = right, 90 = down)
//   talking    three short bars in the core move like a voice
// Usage: const o = orbEl({ size: 48 }); o.setState('thinking'); host.append(o);
// orbMarkup() gives the same art as a string (for innerHTML or a data URL).

export const ORB_STATES = Object.freeze(['idle', 'listening', 'thinking', 'pointing', 'talking']);
const CSS_HREF = '/css/orb.css';
let seq = 0;

/** Clamps a state name to a known one. */
export const orbState = (s) => (ORB_STATES.includes(s) ? s : 'idle');

/** The orb SVG as markup. Gradient ids are unique per call so several orbs can share a page. */
export function orbMarkup({ size = 48, id = `hd-orb${++seq}`, title = '' } = {}) {
  const s = Math.max(8, Math.round(Number(size) || 48));
  const label = title ? `<title>${String(title).replace(/[<&>"']/g, '')}</title>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${s}" height="${s}" class="orb-svg"${title ? ' role="img"' : ' aria-hidden="true"'}>${label}`
    + `<defs><radialGradient id="${id}-h"><stop offset="0" class="orb-h0"/><stop offset=".6" class="orb-h1"/><stop offset="1" class="orb-h2"/></radialGradient>`
    + `<linearGradient id="${id}-b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="orb-b0"/><stop offset="1" class="orb-b1"/></linearGradient></defs>`
    + `<circle class="orb-halo" cx="60" cy="60" r="52" fill="url(#${id}-h)"/>`
    + '<g class="orb-tipg"><path class="orb-tip" d="M86 60 L104 54 L104 66 Z"/></g>'
    + `<circle class="orb-body" cx="60" cy="60" r="30" fill="url(#${id}-b)"/>`
    + '<circle class="orb-track" cx="60" cy="60" r="19"/>'
    + '<g class="orb-arcg"><circle class="orb-arc" cx="60" cy="60" r="19" pathLength="100"/></g>'
    + '<circle class="orb-core" cx="60" cy="60" r="5.5"/>'
    + '<g class="orb-wave"><rect class="orb-bar orb-bar0" x="49.4" y="54" width="3.6" height="12" rx="1.8"/><rect class="orb-bar orb-bar1" x="58.2" y="54" width="3.6" height="12" rx="1.8"/><rect class="orb-bar orb-bar2" x="67" y="54" width="3.6" height="12" rx="1.8"/></g>'
    + '</svg>';
}

/** Adds ui/css/orb.css once, for pages that did not link it. */
export function ensureOrbStyles(doc = globalThis.document) {
  // polish.css imports orb.css in the desktop; other pages (the floating widget, Android) get a link.
  if (!doc || doc.querySelector(`link[href="${CSS_HREF}"], link[href$="/css/polish.css"], style[data-orb]`)) return;
  const l = doc.createElement('link');
  l.rel = 'stylesheet';
  l.href = CSS_HREF;
  doc.head.append(l);
}

/**
 * The orb as an element with a state.
 * @param {{ size?: number, state?: string, label?: string }} [o]
 * @returns {HTMLElement & { setState: (s: string) => void, setAngle: (deg: number) => void, state: string }}
 */
export function orbEl({ size = 48, state = 'idle', label = '' } = {}) {
  ensureOrbStyles();
  const wrap = /** @type {any} */ (document.createElement('span'));
  wrap.className = 'orb';
  wrap.style.setProperty('--orb-size', `${size}px`);
  wrap.innerHTML = orbMarkup({ size, title: label });
  if (label) { wrap.setAttribute('role', 'img'); wrap.setAttribute('aria-label', label); } else wrap.setAttribute('aria-hidden', 'true');
  wrap.setState = (s) => { wrap.state = orbState(s); wrap.dataset.state = wrap.state; };
  wrap.setAngle = (deg) => { const d = Number(deg); wrap.style.setProperty('--orb-angle', `${Number.isFinite(d) ? d : 0}deg`); };
  wrap.setState(state);
  return wrap;
}
