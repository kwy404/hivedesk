// Line icons of the picture screens (24 px grid, 1.6 stroke, currentColor). Trusted constant strings.
const P = {
  hand: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 10V5a1.5 1.5 0 0 1 3 0v6M14 10.5V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5.5 5.5 0 0 1-4.4-2.2L4 15a1.5 1.5 0 0 1 2.3-1.9L8 15"/>',
  brush: '<path d="M14.5 4.5l5 5-7.5 7.5-5-5z"/><path d="M7 12c-2 0-3 1.5-3 3.5S3 19 3 19s3.5 1 5.5-1 1-3 1-3"/>',
  eraser: '<path d="M4 15.5 13.5 6l4.5 4.5L8.5 20H5z"/><path d="M9 20h11"/>',
  rect: '<rect x="4.5" y="6" width="15" height="12" rx="1" stroke-dasharray="3 2"/>',
  lasso: '<path d="M6 15c-2-1.5-2.5-4-1-6.5C7 5 13 4 17 6s4 6.5 0 8.5c-3 1.5-7 1.5-9 .5"/><path d="M8 15c0 2 1 4 3 5"/>',
  wand: '<path d="m4 20 10-10M14 10l2-2M15 4v2M20 9h-2M18.5 5.5 17 7M10 5.5l1 1M18 14l-1-1"/>',
  zoomIn: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M10.5 8v5M8 10.5h5"/>',
  zoomOut: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M8 10.5h5"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  undo: '<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9a5 5 0 0 1 0 10h-2"/>',
  redo: '<path d="m15 7 4.5 4.5L15 16"/><path d="M19 11.5h-9a5 5 0 0 0 0 10h2"/>',
  crop: '<path d="M7 3v14h14M3 7h14v14"/>',
  rotL: '<path d="M4 4v5h5"/><path d="M4.5 9A8 8 0 1 1 6 16.5"/>',
  rotR: '<path d="M20 4v5h-5"/><path d="M19.5 9A8 8 0 1 0 18 16.5"/>',
  flip: '<path d="M12 3v18M8 7 3.5 17H8zM16 7l4.5 10H16z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M4 4l16 16M10 6a8 8 0 0 1 2-.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.4M6.5 7.6A15 15 0 0 0 2.5 12S6 18.5 12 18.5a8 8 0 0 0 3.3-.7"/>',
  layers: '<path d="m12 4 8.5 4.5L12 13 3.5 8.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  open: '<path d="M4 7.5V18a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 18V9.5A1.5 1.5 0 0 0 18.5 8H12l-2-2.5H5.5A1.5 1.5 0 0 0 4 7z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  spark: '<path d="M12 3.5 13.8 9 19.5 10.5 13.8 12 12 17.5 10.2 12 4.5 10.5 10.2 9z"/><path d="M18.5 16v4M16.5 18h4"/>',
  fill: '<path d="M5 11.5 11.5 5l7 7-6.5 6.5a2 2 0 0 1-2.8 0L5 14.3a2 2 0 0 1 0-2.8z"/><path d="M19.5 15.5s1.5 2 1.5 3a1.5 1.5 0 0 1-3 0c0-1 1.5-3 1.5-3z"/>',
  remove: '<path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9L17.5 7M10 11v5M14 11v5"/>',
  expand: '<rect x="8" y="8" width="8" height="8" rx="1"/><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  styleIc: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.5 0 1.5-1.5 1-2.5s0-2 1.5-2H17a3.5 3.5 0 0 0 3.5-3.5"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="10" r="1"/>',
  variations: '<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="1"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="1"/><rect x="13" y="13" width="7.5" height="7.5" rx="1"/>',
  upscale: '<rect x="3.5" y="12" width="8.5" height="8.5" rx="1"/><path d="M12 3.5h8.5V12M20.5 3.5 13 11"/>',
  face: '<circle cx="12" cy="12" r="8.5"/><path d="M9 10h.01M15 10h.01M8.5 14.5a4.5 4.5 0 0 0 7 0"/>',
  chat: '<path d="M4.5 6A1.5 1.5 0 0 1 6 4.5h12A1.5 1.5 0 0 1 19.5 6v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5v-3.5A1.5 1.5 0 0 1 4.5 15z"/>',
  invert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>',
  clear: '<rect x="4.5" y="6" width="15" height="12" rx="1" stroke-dasharray="3 2"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m4 18 5.5-5 4 3.5 3-2.5 3.5 3"/>',
  gallery: '<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.2"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="1.2"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="1.2"/><path d="M13 16.75h7.5M16.75 13v7.5"/>',
  retry: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4.6h-4.6"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  trash: '<path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9L17.5 7"/>',
  compare: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M12 2.5v19M9 9.5 6.5 12 9 14.5M15 9.5l2.5 2.5-2.5 2.5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  ref: '<circle cx="9" cy="9" r="3.5"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><rect x="14.5" y="11" width="6" height="8" rx="1"/>'
};

/** An inline SVG icon span. */
export function ii(name, cls = '') {
  const s = document.createElement('span');
  s.className = `im-ic ${cls}`.trim();
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`;
  return s;
}
