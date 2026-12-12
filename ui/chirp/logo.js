// The Chirp mark: a small abstract bird drawn only from hexagon geometry (a hexagon body, a smaller hexagon
// head, a beak cut from a hexagon corner, a wing made of hexagon edges and a two line tail), thin lines in the
// text color with one honey amber accent (the eye and the wing). Also the hexagon avatars of characters that
// have no portrait yet: a stable tone from the character's seed with its initials.

const hexPts = (cx, cy, r, rot = -90) => Array.from({ length: 6 }, (_, k) => {
  const a = ((rot + 60 * k) * Math.PI) / 180;
  return [Math.round((cx + r * Math.cos(a)) * 100) / 100, Math.round((cy + r * Math.sin(a)) * 100) / 100];
});
const poly = (pts) => pts.map((p) => p.join(',')).join(' ');

/** The mark as an SVG string (24 by 24 grid, scales with font size or width). */
export function logoSvg({ size = 24, title = '' } = {}) {
  const body = hexPts(10, 14.2, 6.2, -90);
  const head = hexPts(16.6, 7.6, 3.1, -90);
  // the beak: the right corner of a third hexagon, two edges only
  const beak = [[19.3, 6.3], [22, 7.6], [19.3, 8.9]];
  // the wing: three edges of an inner hexagon, in amber
  const wing = hexPts(10.2, 14.4, 3.4, -30).slice(0, 4);
  const tail = [[4.6, 17.3], [1.8, 19.6]];
  const tail2 = [[5.2, 19.4], [2.9, 21.6]];
  return `<svg class="chp-logo" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ${title ? `role="img" aria-label="${title}"` : 'aria-hidden="true"'}>`
    + `<polygon points="${poly(body)}"/>`
    + `<polygon points="${poly(head)}"/>`
    + `<polyline points="${poly(beak)}"/>`
    + `<polyline points="${poly(tail)}"/><polyline points="${poly(tail2)}"/>`
    + `<polyline class="chp-logo-a" points="${poly(wing)}"/>`
    + '<circle class="chp-logo-eye" cx="17.1" cy="7.2" r="0.75"/>'
    + '</svg>';
}

// calm graphite and earth tones, all dark enough for white initials (at least 4.5:1)
const TONES = [[24, 10, 30], [30, 12, 36], [210, 8, 34], [200, 10, 36], [40, 14, 34], [0, 0, 36], [160, 6, 34], [260, 8, 38]];

/** Initials of a name (two letters). */
export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** A hexagon avatar with initials, as an SVG string. */
export function hexAvatar(seed, name, { human = false } = {}) {
  const s = Number(seed) >>> 0;
  const [hue, sat, light] = TONES[s % TONES.length];
  const pts = poly(hexPts(20, 20, 19, -90));
  const ring = human ? '<polygon class="chp-av-ring" points="' + poly(hexPts(20, 20, 18.2, -90)) + '"/>' : '';
  const facet = poly([[20, 20], ...hexPts(20, 20, 19, -90).slice((s >> 3) % 6, ((s >> 3) % 6) + 2)]);
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><polygon points="${pts}" fill="hsl(${hue} ${sat}% ${light}%)"/>`
    + `<polygon points="${facet}" fill="hsl(${hue} ${sat}% ${light + 4}%)"/>${ring}`
    + `<text x="20" y="24.5" text-anchor="middle" font-size="13" font-weight="600" fill="#fff" style="fill: var(--on-color, #fff); font-family: var(--font-sans, system-ui, sans-serif)">${initials(name).replace(/[<>&"]/g, '')}</text></svg>`;
}
