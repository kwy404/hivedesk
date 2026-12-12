// The desktop's line icons (24 px grid), drawn inline as SVG in the text color. They used to be <use> references
// to a sprite fetched at boot (assets/icons/sprite.svg): until that request finished, or when it failed, every
// icon was an empty box, and a name missing from the sprite ("eye", "link") stayed empty for good. The bodies
// are the sprite's symbols (test/ui/icons-contrast.test.js keeps the two in step) plus the names the sprite lacks.
export const GLYPHS = {
  branch: '<circle cx="6.5" cy="5.5" r="2"/><circle cx="6.5" cy="18.5" r="2"/><circle cx="17.5" cy="8.5" r="2"/><path d="M6.5 7.5v9M17.5 10.5c0 4-11 2.5-11 6"/>',
  compare: '<rect x="3.5" y="4.5" width="7" height="15" rx="1.5"/><rect x="13.5" y="4.5" width="7" height="15" rx="1.5"/>',
  canvas: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M13.5 4.5v15M16 9h2M16 12h2"/>',
  chevronL: '<path d="m15 6-6 6 6 6"/>',
  hive: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M4.2 10.2h15.6M4.2 13.8h15.6"/>',
  plan: '<path d="M10 6.5h9.5M10 12h9.5M10 17.5h6"/><path d="M3.8 6.4l1.4 1.4 2.6-2.8M3.8 11.9l1.4 1.4 2.6-2.8"/><circle cx="5.6" cy="17.5" r="1.6"/>',
  code: '<path d="M8.5 7l-5 5 5 5M15.5 7l5 5-5 5M13.4 4.6l-2.8 14.8"/>',
  design: '<path d="M12 3.5l5 7-5 10-5-10z"/><path d="M12 10.5v3.2"/><circle cx="12" cy="10.5" r=".6"/>',
  qa: '<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.2l2.6 2.6 5-5.2"/>',
  writer: '<path d="M4.5 19.5h4L19 9a2.8 2.8 0 0 0-4-4L4.5 15.5z"/><path d="M13.5 6.5l4 4"/>',
  hire: '<circle cx="9" cy="8" r="3.8"/><path d="M2.6 20c.8-3.6 3.3-5.6 6.4-5.6s5.6 2 6.4 5.6"/><path d="M19 7.5v6M16 10.5h6"/>',
  lend: '<rect x="3" y="4" width="8" height="6" rx="1"/><rect x="13" y="14" width="8" height="6" rx="1"/><path d="M7 13v1.5a2 2 0 0 0 2 2h2M17 11V9.5a2 2 0 0 0-2-2h-2"/>',
  words: '<rect x="2.5" y="5" width="8.5" height="5" rx="1.6"/><rect x="13" y="5" width="8.5" height="5" rx="1.6"/><rect x="2.5" y="14" width="8.5" height="5" rx="1.6"/><rect x="13" y="14" width="8.5" height="5" rx="1.6"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.2"/><path d="M8 10.5V7.6a4 4 0 0 1 8 0v2.9"/><path d="M12 14.6v2"/>',
  model: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M12 8.2l3.3 1.9v3.8L12 15.8l-3.3-1.9v-3.8z"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.4" y="9.4" width="5.2" height="5.2" rx=".9"/><path d="M9.5 2.8v3.2M14.5 2.8v3.2M9.5 18v3.2M14.5 18v3.2M2.8 9.5H6M2.8 14.5H6M18 9.5h3.2M18 14.5h3.2"/>',
  gpu: '<rect x="2.5" y="6" width="19" height="11" rx="2"/><circle cx="9.2" cy="11.5" r="3"/><path d="M15 10h3.5M15 13h3.5M5.5 17v2.6M8.5 17v2.6M11.5 17v2.6"/>',
  download: '<path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4 20h16"/>',
  terminal: '<rect x="2.5" y="4" width="19" height="16" rx="2.4"/><path d="M6.5 9l3 3-3 3M12.5 15h5"/>',
  playbook: '<path d="M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2z"/><path d="M5 20a2 2 0 0 0 2 2h12v-4"/><path d="M9 7.5h6M9 11h4"/>',
  book: '<path d="M12 6.5C10.2 5 7.6 4.5 3.5 4.8v13.4c4.1-.3 6.7.2 8.5 1.7 1.8-1.5 4.4-2 8.5-1.7V4.8c-4.1-.3-6.7.2-8.5 1.7z"/><path d="M12 6.5v13.4"/>',
  replay: '<path d="M3.6 12a8.4 8.4 0 1 0 2.5-6"/><path d="M3.6 3.6V8H8"/><path d="M12 8v4.2l2.8 1.8"/>',
  approval: '<path d="M12 3l7.5 3v5.6c0 4.2-3 7.9-7.5 9.4-4.5-1.5-7.5-5.2-7.5-9.4V6z"/><path d="M8.6 12.1l2.4 2.4 4.4-4.6"/>',
  queue: '<path d="M4 6h11M4 12h11M4 18h7"/><path d="M18.5 13.5v6.5M16 17.5l2.5 2.5 2.5-2.5"/>',
  chat: '<path d="M4.5 5h15a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H11l-4.5 3.5V16h-2a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M8 10.5h8"/>',
  preview: '<path d="M2.5 12S6 5.6 12 5.6 21.5 12 21.5 12 18 18.4 12 18.4 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3l2 2.2h8.7A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  offline: '<path d="M3 3l18 18"/><path d="M8.6 16.4a5 5 0 0 1 6.4-.3M5 12.8a10 10 0 0 1 4.6-2.5M14.6 10.4A10 10 0 0 1 19 12.8M2 9.3a15 15 0 0 1 4-2.4M10.6 5.6A15 15 0 0 1 22 9.3"/><path d="M12 20h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.8"/><path d="M12 7v5l3.4 2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.2"/><path d="M15.5 8.5V5.6a2.1 2.1 0 0 0-2.1-2.1H5.6a2.1 2.1 0 0 0-2.1 2.1v7.8a2.1 2.1 0 0 0 2.1 2.1h2.9"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  stop: '<circle cx="12" cy="12" r="8.8"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  github: '<path fill="currentColor" stroke="none" transform="scale(1.5)" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>',
  linkedin: '<path fill="currentColor" stroke="none" d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z"/>',
  windows: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 8h18"/><path d="M6 6.1h.01M8.2 6.1h.01"/><path d="M12 8v12M3 14h18"/>',
  macos: '<rect x="5" y="4.5" width="14" height="10.5" rx="2.4"/><path d="M2.5 18.5h19a0 0 0 0 1 0 0c0 .8-.7 1.5-1.5 1.5H4c-.8 0-1.5-.7-1.5-1.5z"/><path d="M10.5 17h3"/>',
  linux: '<rect x="2.5" y="4" width="19" height="16" rx="2.4"/><path d="M5.5 9l2.5 2.2L5.5 13.4"/><path d="M15.6 9.2c-1.2 0-2 .9-2 2.3 0 .9-.5 1.5-.9 2.2-.4.7-.6 1.4-.6 2 0 .6.4 1 1 1h5c.6 0 1-.4 1-1 0-.6-.2-1.3-.6-2-.4-.7-.9-1.3-.9-2.2 0-1.4-.8-2.3-2-2.3z"/><path d="M14.9 11.2h.01M16.3 11.2h.01"/><path d="M15.2 12.4l.4.3.4-.3"/>',
  npm: '<rect x="2.5" y="7" width="19" height="9" rx="1"/><path d="M6 14v-4.5h3V14M7.5 9.5V14M11 15.5v-6h3V13h-1.5M16 14v-4.5h3.5V14M17.75 9.5V14"/>',
  star: '<path d="M12 3.2l2.7 5.5 6 .9-4.35 4.25 1.03 6-5.38-2.83-5.38 2.83 1.03-6L3.3 9.6l6-.9z"/>',
  tag: '<path d="M3 12.2V4.5A1.5 1.5 0 0 1 4.5 3h7.7l8.8 8.8-9.2 9.2z"/><circle cx="7.8" cy="7.8" r="1.4"/>',
  sparkle: '<path d="M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8z"/><path d="M18.5 16v4M16.5 18h4"/>',
  globe: '<circle cx="12" cy="12" r="8.8"/><path d="M3.4 12h17.2M12 3.2c2.4 2.4 3.6 5.3 3.6 8.8s-1.2 6.4-3.6 8.8c-2.4-2.4-3.6-5.3-3.6-8.8S9.6 5.6 12 3.2z"/>',
  compass: '<circle cx="12" cy="12" r="8.8"/><path d="M15.6 8.4l-2.1 5.1-5.1 2.1 2.1-5.1z"/>',
  office: '<path d="M12 3l8 4.6v8.8L12 21l-8-4.6V7.6z"/><path d="M4 7.6l8 4.6 8-4.6M12 12.2V21"/>',
  wand: '<path d="M4.5 19.5l10-10M13 8l3 3"/><path d="M17.5 3.5v3M16 5h3M20 10v2M19 11h2M8.5 3.5v2M7.5 4.5h2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  key: '<circle cx="8" cy="15.5" r="4"/><path d="M10.9 12.7L20 3.6M16.5 7l2.6 2.6M14 9.6l2 2"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.9-4 3.9-6.2 7.5-6.2s6.6 2.2 7.5 6.2"/>',
  cap: '<path d="M2.5 9.5L12 5l9.5 4.5L12 14z"/><path d="M6.5 11.5v4.2c1.5 1.4 3.3 2.1 5.5 2.1s4-.7 5.5-2.1v-4.2M21.5 9.5v5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  // The document, spreadsheet and slide editors (ui/docs).
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 11h6M9 14.5h6M9 18h4"/>',
  sheet: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15"/>',
  slides: '<rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M12 16.5V20M8.5 20h7M7 9h6M7 12h9"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h8M6 19h8M14.5 5l-5 14"/>',
  underline: '<path d="M7 4.5v6a5 5 0 0 0 10 0v-6M5.5 20h13"/>',
  strike: '<path d="M4.5 12h15M16 7.5c-.6-1.8-2.2-2.8-4.3-2.8-2.4 0-4.2 1.3-4.2 3.3 0 1.4.9 2.3 2.4 2.9M8 16.5c.6 1.8 2.2 2.8 4.4 2.8 2.5 0 4.2-1.3 4.2-3.3"/>',
  list: '<path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10"/><circle cx="5" cy="6.5" r=".9"/><circle cx="5" cy="12" r=".9"/><circle cx="5" cy="17.5" r=".9"/>',
  listnum: '<path d="M10 6.5h10M10 12h10M10 17.5h10M4 5l1.5-1v5M3.8 13.2c.2-1 1-1.4 1.7-1.4s1.5.5 1.5 1.3c0 1.2-3 2.3-3 3.4h3"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M3.5 15h17M9.5 10v9.5M14.5 10v9.5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><circle cx="9" cy="9.5" r="1.8"/><path d="M4 18l5-5 3.5 3.5 3-3 4.5 4.5"/>',
  undo: '<path d="M9 7.5L4.5 12 9 16.5"/><path d="M4.5 12H15a4.5 4.5 0 0 1 0 9h-2"/>',
  redo: '<path d="M15 7.5l4.5 4.5-4.5 4.5"/><path d="M19.5 12H9a4.5 4.5 0 0 0 0 9h2"/>',
  'align-left': '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
  'align-center': '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
  'align-right': '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
  'align-justify': '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
  shape: '<rect x="3.5" y="10.5" width="9" height="9" rx="1"/><circle cx="15.5" cy="8.5" r="5"/>',
  text: '<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>',
  play: '<path d="M7.5 5v14l11-7z"/>',
  chart: '<path d="M4 20h16M7 20v-6M11.5 20V8M16 20v-9"/>',
  trash: '<path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9L17.5 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 15v4.5h14V15"/>',
  more: '<circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>',
  notes: '<rect x="4.5" y="3.5" width="15" height="17" rx="1.5"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  film: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M7.5 4.5v15M16.5 4.5v15M3.5 9h4M3.5 15h4M16.5 9h4M16.5 15h4"/>',
  scissors: '<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.4L19.5 17M8.6 15.6L19.5 7"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  volume: '<path d="M4.5 9.5h3l4.5-4v13l-4.5-4h-3z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  share: '<circle cx="17.5" cy="6" r="2.5"/><circle cx="6.5" cy="12" r="2.5"/><circle cx="17.5" cy="18" r="2.5"/><path d="M8.7 10.8l6.6-3.6M8.7 13.2l6.6 3.6"/>',
  people: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2"/><path d="M15.5 5.6a3 3 0 0 1 0 5.8M17.6 14.6c1.8.7 3 2.4 3.4 4.9"/>',
  music: '<path d="M9 17.5V5.5l10-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/><path d="M9 9.5l10-2"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  loop: '<path d="M17 3.5l3 3-3 3"/><path d="M20 6.5H8a4 4 0 0 0-4 4V12"/><path d="M7 20.5l-3-3 3-3"/><path d="M4 17.5h12a4 4 0 0 0 4-4V12"/>',
  metronome: '<path d="M9 3.5h6l4 17H5z"/><path d="M12 15l5-9"/><path d="M7.5 15.5h9"/>',
  camera: '<path d="M3.5 8.5a2 2 0 0 1 2-2h2.3l1.6-2h5.2l1.6 2h2.3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.6"/>',
  plane: '<path d="M10.5 3.8c0-.9.7-1.3 1.5-1.3s1.5.4 1.5 1.3v5.7l7 4.2v2l-7-2.1v4.6l2 1.6v1.7L12 20.3l-3.5 1.2v-1.7l2-1.6v-4.6l-7 2.1v-2l7-4.2z"/>',
  face: '<rect x="4.5" y="3.5" width="15" height="17" rx="6"/><circle cx="9.5" cy="10.5" r="1"/><circle cx="14.5" cy="10.5" r="1"/><path d="M9.5 15.5c1.5 1.2 3.5 1.2 5 0"/>',
  podcast: '<rect x="9" y="3" width="6" height="10" rx="3"/><path d="M5.5 10.5a6.5 6.5 0 0 0 13 0M12 17v4"/><path d="M3 7.5v4M21 7.5v4"/>',
  qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><path d="M14 14h2.5v2.5M20.5 14v.01M14 20.5h.01M17 18.5v2h3.5v-3.5"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.2"/><path d="M10.5 18.5h3"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  mouse: '<rect x="6.5" y="3" width="11" height="18" rx="5.5"/><path d="M12 7v3.5"/>',
  power: '<path d="M12 3.5v8"/><path d="M7.2 6.6a7 7 0 1 0 9.6 0"/>',
};

const NS = 'http://www.w3.org/2000/svg';
// Presentation attributes as well as the .ico rule in hive.css: the icon is a line in the text color with a size
// of its own even where hive.css is not loaded (a widget window, a page that loads only tokens.css); an SVG
// without them fills its paths black and grows to 300 by 150 px. Any stylesheet rule still wins over them.
const ATTRS = [['viewBox', '0 0 24 24'], ['width', '16'], ['height', '16'], ['fill', 'none'], ['stroke', 'currentColor'],
  ['stroke-width', '1.5'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false']];

/** True when the desktop set draws this name. */
export const hasGlyph = (name) => Object.prototype.hasOwnProperty.call(GLYPHS, name);

/** An inline SVG icon; an unknown name draws the hive mark instead of an empty box. */
export function glyph(name, cls = '') {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of ATTRS) svg.setAttribute(k, v);
  svg.setAttribute('class', `ico ${cls}`.trim());
  const key = hasGlyph(name) ? name : 'hive';
  svg.setAttribute('data-icon', key);
  svg.innerHTML = GLYPHS[key];
  return svg;
}
