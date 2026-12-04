// Builds docs/assets/icons.svg, the icon sprite of the website, from glyphfox (pinned, from jsDelivr).
// The ids stay the ones the pages use (i-city, i-gpu, ...); only the brand marks glyphfox does not
// draw (GitHub, LinkedIn, npm and the three systems) are kept from the current sprite.
//
//   node scripts/site-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './files.mjs';

const GLYPHFOX = 'https://cdn.jsdelivr.net/npm/glyphfox@1.3.1/dist/icons.json';
const SPRITE = path.join(ROOT, 'docs', 'assets', 'icons.svg');
const MAP = {
  approval: 'badge-check', arrow: 'arrow-right', branch: 'git-branch', check: 'check', city: 'city', clock: 'clock',
  code: 'code', compass: 'compass', copy: 'copy', design: 'palette', download: 'download', folder: 'folder-open',
  globe: 'globe', gpu: 'fan', key: 'key', lend: 'hand-point', lock: 'lock', log: 'file-text', model: 'brain',
  offline: 'wifi-off', 'phone-remote': 'smartphone', plan: 'clipboard-list', queue: 'list-ordered', screen: 'monitor',
  search: 'search', shield: 'shield-check', star: 'star', stop: 'hand-stop', terminal: 'terminal', words: 'message-dots',
  x: 'x', sun: 'sun', moon: 'moon', play: 'play', pause: 'pause', volume: 'volume', mute: 'volume-x',
  expand: 'maximize', shrink: 'minimize', bee: 'bee', hex: 'hexagon', chev: 'chevron-down', sprout: 'sprout', menu: 'menu'
};
const BRANDS = ['github', 'linkedin', 'npm', 'windows', 'macos', 'linux'];

const icons = await (await fetch(GLYPHFOX)).json();
const old = fs.readFileSync(SPRITE, 'utf8');
const out = ['<svg xmlns="http://www.w3.org/2000/svg" style="display:none">', '<!-- glyphfox 1.3.1 (MIT, https://github.com/kwy404/glyphfox); brand marks are their owners\' -->'];
for (const [id, name] of Object.entries(MAP)) {
  const icon = icons[name];
  if (!icon) throw new Error(`glyphfox has no ${name}`);
  out.push(`<symbol id="i-${id}" viewBox="0 0 24 24">${icon.body.replace(/\s*\n\s*/g, '')}</symbol>`);
}
for (const id of BRANDS) {
  const m = old.match(new RegExp(`<symbol id="i-${id}"[\\s\\S]*?</symbol>`));
  if (!m) throw new Error(`the sprite has no i-${id}`);
  out.push(m[0]);
}
out.push('</svg>');
fs.writeFileSync(SPRITE, out.join('\n') + '\n');
console.log(`icons.svg: ${Object.keys(MAP).length} glyphfox icons, ${BRANDS.length} brand marks`);
