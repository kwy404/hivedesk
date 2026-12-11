// The hivedesk live assistant: an original, minimal orb (assets/mascot/orb.svg) used by the chat panel,
// the floating widget and the in app annotated screenshots. States, animated in ui/live/live.css:
//   idle       a slow breath of the glow
//   listening  a soft pulse of the glow and the core
//   thinking   the inner accent ring turns slowly
//   pointing   a directional tip on the edge (rotate it with setAngle)
//   talking    three short bars in the core move like a voice
// Usage: const m = mascotEl({ size: 48, state: 'idle' }); m.setState('talking'); m.setAngle(135);
const NS = 'http://www.w3.org/2000/svg';
export const MASCOT_STATES = Object.freeze(['idle', 'listening', 'thinking', 'pointing', 'talking']);
let seq = 0;

function svg(tag, attrs = {}, kids = []) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  for (const k of kids) n.append(k);
  return n;
}

/** The SVG markup of the orb as a string (for places that need text, like a data URL). */
export function mascotMarkup({ id = 'hd-m', size = 48 } = {}) {
  return `<svg xmlns="${NS}" viewBox="0 0 120 120" width="${size}" height="${size}"><defs>`
    + `<radialGradient id="${id}-g"><stop offset="0" stop-color="#F2A93B" stop-opacity=".38"/><stop offset=".55" stop-color="#F2A93B" stop-opacity=".12"/><stop offset="1" stop-color="#F2A93B" stop-opacity="0"/></radialGradient>`
    + `<linearGradient id="${id}-b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A3F48"/><stop offset="1" stop-color="#101216"/></linearGradient></defs>`
    + `<circle cx="60" cy="60" r="50" fill="url(#${id}-g)"/><circle cx="60" cy="60" r="30" fill="url(#${id}-b)" stroke="#fff" stroke-opacity=".22" stroke-width="1.2"/>`
    + '<circle cx="60" cy="60" r="20" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="2"/>'
    + '<circle cx="60" cy="60" r="20" fill="none" stroke="#F2A93B" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="104.7 125.7" transform="rotate(-90 60 60)"/>'
    + '<circle cx="60" cy="60" r="5.4" fill="#F2A93B"/></svg>';
}

/**
 * @param {{ size?: number, state?: string, label?: string }} [o]
 * @returns {HTMLElement & { setState: (s: string) => void, setAngle: (deg: number) => void, state: string }}
 */
export function mascotEl({ size = 48, state = 'idle', label = '' } = {}) {
  const id = `hd-m${++seq}`;
  const wrap = document.createElement('span');
  wrap.className = 'hd-mascot';
  wrap.style.setProperty('--m-size', `${size}px`);
  if (label) { wrap.setAttribute('role', 'img'); wrap.setAttribute('aria-label', label); } else wrap.setAttribute('aria-hidden', 'true');
  const root = svg('svg', { viewBox: '0 0 120 120', width: size, height: size, class: 'hd-m-svg' }, [
    svg('defs', {}, [
      svg('radialGradient', { id: `${id}-g` }, [
        svg('stop', { offset: 0, 'stop-color': 'var(--accent, #F2A93B)', 'stop-opacity': 0.38 }),
        svg('stop', { offset: 0.55, 'stop-color': 'var(--accent, #F2A93B)', 'stop-opacity': 0.12 }),
        svg('stop', { offset: 1, 'stop-color': 'var(--accent, #F2A93B)', 'stop-opacity': 0 })
      ]),
      svg('linearGradient', { id: `${id}-b`, x1: 0, y1: 0, x2: 1, y2: 1 }, [
        svg('stop', { offset: 0, 'stop-color': '#3A3F48' }),
        svg('stop', { offset: 1, 'stop-color': '#101216' })
      ]),
      svg('radialGradient', { id: `${id}-s`, cx: '35%', cy: '28%', r: '45%' }, [
        svg('stop', { offset: 0, 'stop-color': '#fff', 'stop-opacity': 0.18 }),
        svg('stop', { offset: 1, 'stop-color': '#fff', 'stop-opacity': 0 })
      ])
    ]),
    svg('circle', { class: 'hd-m-glow', cx: 60, cy: 60, r: 50, fill: `url(#${id}-g)` }),
    svg('g', { class: 'hd-m-tipg' }, [svg('path', { class: 'hd-m-tip', d: 'M84 74 L108 108 L74 84 Z' })]),
    svg('circle', { class: 'hd-m-body', cx: 60, cy: 60, r: 30, fill: `url(#${id}-b)` }),
    svg('circle', { cx: 60, cy: 60, r: 30, fill: `url(#${id}-s)` }),
    svg('circle', { class: 'hd-m-track', cx: 60, cy: 60, r: 20 }),
    svg('g', { class: 'hd-m-ringg' }, [svg('circle', { class: 'hd-m-ring', cx: 60, cy: 60, r: 20 })]),
    svg('circle', { class: 'hd-m-core', cx: 60, cy: 60, r: 5.4 }),
    svg('g', { class: 'hd-m-wave' }, [0, 1, 2].map((i) => svg('rect', { class: `hd-m-bar hd-m-bar${i}`, x: 54.6 + (i - 1) * 7.2, y: 54, width: 3.6, height: 12, rx: 1.8 })))
  ]);
  wrap.append(root);
  const api = /** @type {any} */ (wrap);
  api.setState = (s) => { api.state = MASCOT_STATES.includes(s) ? s : 'idle'; wrap.dataset.state = api.state; };
  // the tip points to the lower right at 45 degrees; angle is where the target is (0 = right, 90 = down)
  api.setAngle = (deg) => { wrap.style.setProperty('--m-tip', `${(Number(deg) || 45) - 45}deg`); };
  api.setState(state);
  return api;
}
