// The desktop's line icons (24 px grid), drawn inline as SVG in the text color. They used to be <use> references
// to a sprite fetched at boot (assets/icons/sprite.svg): until that request finished, or when it failed, every
// icon was an empty box, and a name missing from the sprite ("eye", "link") stayed empty for good. The bodies
// are the sprite's symbols (test/ui/icons-contrast.test.js keeps the two in step) plus the names the sprite lacks.
// The drawings come from glyphfox 1.4.1 (https://github.com/kwy404/glyphfox, MIT, Copyright (c) 2026 Alexandre
// Kohler; npm integrity sha512-C+Eki8N79zuSnfpdgIyMactIHHOkJrEvawbUjl4vSVNsuCzbYkS83ZJqzDBsjVQOcD6Y6AyWvQppL9bR7r5Rqg==),
// the outline style without its duotone layer, drawn at 1.5 px in currentColor. The HiveDesk names stay; where the
// glyphfox name differs it is: branch git-branch, compare columns, canvas sidebar-right, chevronL chevron-left,
// plan list-checks, design palette, qa circle-check, writer pencil, replay history, approval shield-check,
// queue playlist, chat message, preview eye, offline wifi-off, arrow arrow-right, github brand-github,
// linkedin brand-linkedin, windows app-window, macos laptop, npm package, wand magic-wand, doc file-text,
// sheet file-spreadsheet, slides presentation, strike strikethrough, listnum list-ordered, shape shapes, text type,
// chart chart-bar, more more-horizontal, notes notebook, people users, loop repeat, face smile, podcast mic-vintage,
// qr qr-code, playbook clipboard-list, office building. glyphfox has no drawing for hive and model (the HiveDesk
// marks), hire, lend, words, gpu and linux: those stay HiveDesk's own.
export const GLYPHS = {
  branch: '<circle cx="6" cy="4.5" r="2.5"/><path d="M6 7v10"/><circle cx="6" cy="19.5" r="2.5"/><circle cx="18" cy="10" r="2.5"/><path d="M15.5 10H10a4 4 0 0 0-4 4"/>',
  compare: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/>',
  canvas: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
  chevronL: '<path d="M15 5l-7 7 7 7"/>',
  hive: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M4.2 10.2h15.6M4.2 13.8h15.6"/>',
  plan: '<path d="M3 5.5l1.5 1.5 3-3"/><path d="M3 12l1.5 1.5 3-3"/><rect x="3.5" y="16.5" width="4" height="4" rx="1"/><path d="M11 5.5h10"/><path d="M11 12h10"/><path d="M11 18.5h10"/>',
  code: '<path d="M8 6l-6 6 6 6"/><path d="M16 6l6 6-6 6"/>',
  design: '<path d="M12 2a10 10 0 1 0 1.5 19.89c1.18-.18 1.66-1.6 .95-2.55-.95-1.27-.05-3.09 1.54-3.09H19a3 3 0 0 0 3-3C22 7.03 17.52 2 12 2Z"/><path d="M6.1 11.1a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/><path d="M10.5 7a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/><path d="M15.6 10.1a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/>',
  qa: '<circle cx="12" cy="12" r="10"/><path d="M7.5 12l3 3 6-6"/>',
  writer: '<path d="M15 4l5 5L9 20H4v-5Z"/><path d="M12 7l5 5"/>',
  hire: '<circle cx="9" cy="8" r="3.8"/><path d="M2.6 20c.8-3.6 3.3-5.6 6.4-5.6s5.6 2 6.4 5.6"/><path d="M19 7.5v6M16 10.5h6"/>',
  lend: '<rect x="3" y="4" width="8" height="6" rx="1"/><rect x="13" y="14" width="8" height="6" rx="1"/><path d="M7 13v1.5a2 2 0 0 0 2 2h2M17 11V9.5a2 2 0 0 0-2-2h-2"/>',
  words: '<rect x="2.5" y="5" width="8.5" height="5" rx="1.6"/><rect x="13" y="5" width="8.5" height="5" rx="1.6"/><rect x="2.5" y="14" width="8.5" height="5" rx="1.6"/><rect x="13" y="14" width="8.5" height="5" rx="1.6"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><path d="M11 15.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/><path d="M12 15.5v2"/>',
  model: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M12 8.2l3.3 1.9v3.8L12 15.8l-3.3-1.9v-3.8z"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3"/><path d="M15 2v3"/><path d="M9 19v3"/><path d="M15 19v3"/><path d="M2 9h3"/><path d="M2 15h3"/><path d="M19 9h3"/><path d="M19 15h3"/>',
  gpu: '<rect x="2.5" y="6" width="19" height="11" rx="2"/><circle cx="9.2" cy="11.5" r="3"/><path d="M15 10h3.5M15 13h3.5M5.5 17v2.6M8.5 17v2.6M11.5 17v2.6"/>',
  download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  terminal: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 9l3 3-3 3"/><path d="M12 15h6"/>',
  playbook: '<path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2"/><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M8 12h8"/><path d="M8 16h5"/>',
  book: '<path d="M4 5a3 3 0 0 1 3-3h13v15H7a3 3 0 0 0-3 3Z"/><path d="M4 20a2 2 0 0 0 2 2h14v-5"/>',
  replay: '<path d="M5.11 17.79A9 9 0 1 0 3.84 8.2"/><path d="M8.33 7.8L3.84 8.2L3.45 3.71"/><path d="M12 7.5V12l3 2"/>',
  approval: '<path d="M12 2l8 3v6.5c0 4.8-3.3 8.6-8 10.5-4.7-1.9-8-5.7-8-10.5V5Z"/><path d="M8.5 12l2.5 2.5 5-5"/>',
  queue: '<path d="M3 6h11"/><path d="M3 11h11"/><path d="M3 16h7"/><circle cx="16.5" cy="18" r="2.5"/><path d="M19 18V6.5l3 1.5"/>',
  chat: '<path d="M5 3h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7.5c-1.5 1.8-3.4 3.2-6 4 .9-1.3 1.4-2.6 1.5-4H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z"/>',
  preview: '<path d="M2 12C4.5 7.33 8 5 12 5s7.5 2.33 10 7c-2.5 4.67-6 7-10 7s-7.5-2.33-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  folder: '<path d="M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/><path d="M2 11h20"/>',
  offline: '<path d="M8.82 15.32A4.5 4.5 0 0 1 9.27 14.93"/><path d="M5.99 12.49A8.5 8.5 0 0 1 6.43 12.08"/><path d="M3.16 9.66A12.5 12.5 0 0 1 3.59 9.25"/><path d="M11.66 6A12.5 12.5 0 0 1 20.84 9.66"/><path d="M12 18.5h.01"/><path d="M3 3l18 18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  check: '<path d="M5 13l4 4L19 7"/>',
  x: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  arrow: '<path d="M4 12h16"/><path d="M14 6l6 6-6 6"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  github: '<path d="M9.5 21.5v-3c0-1.2 .3-2 .9-2.6A6.3 6.3 0 0 1 5 10a5.9 5.9 0 0 1 1.3-3.6V2.6l3.2 1.9a10.5 10.5 0 0 1 5 0l3.2-1.9v3.8A5.9 5.9 0 0 1 19 10a6.3 6.3 0 0 1-5.4 5.9c.6 .6 .9 1.4 .9 2.6v3"/><path d="M9.5 19.4c-2.7 .7-4.2-.3-5.2-1.6-.6-.8-1.2-1.2-2-1.3"/>',
  linkedin: '<rect x="2" y="2" width="20" height="20" rx="3"/><path d="M7 7h.01M7 10.5V17"/><path d="M11.5 10.5V17m0-3.75a2.75 2.75 0 0 1 5.5 0V17"/>',
  windows: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20"/>',
  macos: '<rect x="4" y="4" width="16" height="11" rx="2"/><path d="M2.5 19.5L4 15h16l1.5 4.5a1 1 0 0 1-.95 1.5H3.45a1 1 0 0 1-.95-1.5Z"/>',
  linux: '<rect x="2.5" y="4" width="19" height="16" rx="2.4"/><path d="M5.5 9l2.5 2.2L5.5 13.4"/><path d="M15.6 9.2c-1.2 0-2 .9-2 2.3 0 .9-.5 1.5-.9 2.2-.4.7-.6 1.4-.6 2 0 .6.4 1 1 1h5c.6 0 1-.4 1-1 0-.6-.2-1.3-.6-2-.4-.7-.9-1.3-.9-2.2 0-1.4-.8-2.3-2-2.3z"/><path d="M14.9 11.2h.01M16.3 11.2h.01"/><path d="M15.2 12.4l.4.3.4-.3"/>',
  npm: '<path d="M12 2l9 5v10l-9 5-9-5V7Z"/><path d="M3 7l9 5 9-5"/><path d="M12 12v10"/><path d="M7.5 4.5l9 5"/>',
  star: '<path d="M13.46 4.08L15.14 7.84A.7 .7 0 0 0 15.7 8.25L19.8 8.68A1.6 1.6 0 0 1 20.7 11.46L17.64 14.22A.7 .7 0 0 0 17.43 14.88L18.28 18.91A1.6 1.6 0 0 1 15.91 20.62L12.35 18.57A.7 .7 0 0 0 11.65 18.57L8.09 20.62A1.6 1.6 0 0 1 5.72 18.91L6.57 14.88A.7 .7 0 0 0 6.36 14.22L3.3 11.46A1.6 1.6 0 0 1 4.2 8.68L8.3 8.25A.7 .7 0 0 0 8.86 7.84L10.54 4.08A1.6 1.6 0 0 1 13.46 4.08Z"/>',
  tag: '<path d="M6.56 5.59L13.1 5.31A1.5 1.5 0 0 1 14.23 5.75L20.49 12A2 2 0 0 1 20.49 14.83L14.83 20.49A2 2 0 0 1 12 20.49L5.75 14.23A1.5 1.5 0 0 1 5.31 13.1L5.59 6.56A1 1 0 0 1 6.56 5.59Z"/><path d="M8.53 9.53a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/>',
  sparkle: '<path d="M12 2Q13.2 10.8 22 12Q13.2 13.2 12 22Q10.8 13.2 2 12Q10.8 10.8 12 2Z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.5" ry="10"/><path d="M2 12h20"/>',
  compass: '<circle cx="12" cy="12" r="10"/><path d="M16.24 7.76l-2.12 6.36-6.36 2.12 2.12-6.36Z"/>',
  office: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M9 6h.01"/><path d="M15 6h.01"/><path d="M9 10h.01"/><path d="M15 10h.01"/><path d="M9 14h.01"/><path d="M15 14h.01"/><path d="M10 22v-4h4v4"/>',
  wand: '<path d="M3 21L14 10"/><path d="M18 2Q18.48 5.52 22 6Q18.48 6.48 18 10Q17.52 6.48 14 6Q17.52 5.52 18 2Z"/><path d="M11 4h.01"/><path d="M20.5 13h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M16 16l4 4"/><path d="M7.62 10.09A3.5 3.5 0 0 1 10.09 7.62"/>',
  key: '<circle cx="7.5" cy="16.5" r="4.5"/><path d="M10.68 13.32L20 4"/><path d="M18 6l2.5 2.5"/><path d="M15 9l2 2"/>',
  eye: '<path d="M2 12C4.5 7.33 8 5 12 5s7.5 2.33 10 7c-2.5 4.67-6 7-10 7s-7.5-2.33-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><path d="M12 18v4"/>',
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21a8 6 0 0 1 16 0Z"/><path d="M10 15.2l2 2.3 2-2.3"/>',
  cap: '<path d="M4 16v-2a7 7 0 0 1 14 0v2"/><path d="M4 16h17.5"/><path d="M11 6.5v.5"/><path d="M11 7c-2 2-3 4.5-3 9"/>',
  link: '<path d="M7.4 10.23L4.58 13.06A4.5 4.5 0 0 0 10.94 19.42L13.77 16.6"/><path d="M10.23 7.4L13.06 4.58A4.5 4.5 0 0 1 19.42 10.94L16.6 13.77"/><path d="M9.17 14.83L14.83 9.17"/>',
  // The document, spreadsheet and slide editors (ui/docs).
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M8 9h3"/><path d="M8 13h8"/><path d="M8 17h6"/>',
  sheet: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M8 11h8v7H8Z"/><path d="M8 14.5h8M12 11v7"/>',
  slides: '<rect x="3" y="3" width="18" height="12" rx="2"/><path d="M12 15v4"/><path d="M8 21l4-2 4 2"/>',
  bold: '<path d="M7 12h6.5a4 4 0 0 1 0 8H7V4h5.5a4 4 0 0 1 0 8"/>',
  italic: '<path d="M11 4h8"/><path d="M5 20h8"/><path d="M15 4L9 20"/>',
  underline: '<path d="M7 3v7a5 5 0 0 0 10 0V3"/><path d="M5 21h14"/>',
  strike: '<path d="M4 12h16"/><path d="M16.5 6.5C15.7 4.9 14 4 12 4C9.5 4 7.5 5.4 7.5 7.5C7.5 7.87 7.58 8.2 7.72 8.5"/><path d="M16.41 15.5C16.47 15.81 16.5 16.14 16.5 16.5C16.5 18.6 14.5 20 12 20C9.8 20 8 19 7.2 17.4"/>',
  list: '<path d="M4 6h.01"/><path d="M8 6h12"/><path d="M4 12h.01"/><path d="M8 12h12"/><path d="M4 18h.01"/><path d="M8 18h12"/>',
  listnum: '<path d="M4 4l1.5-1v4"/><path d="M4 11a1.5 1.5 0 0 1 3 0c0 1.2-3 1.8-3 3h3"/><path d="M4 17h2.5a1 1 0 0 1 0 2h-1h1a1 1 0 0 1 0 2H4"/><path d="M11 5h10"/><path d="M11 12h10"/><path d="M11 19h10"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 9v12"/><path d="M15 9v12"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/><path d="M3 16l5.5-5.5 4.5 4.5 2-2 6 6"/>',
  undo: '<path d="M11 20h3.5a5.5 5.5 0 0 0 0-11H4"/><path d="M9 4L4 9l5 5"/>',
  redo: '<path d="M13 20L9.5 20A5.5 5.5 0 0 1 9.5 9L20 9"/><path d="M15 4l5 5-5 5"/>',
  'align-left': '<path d="M3 6h18"/><path d="M3 10h12"/><path d="M3 14h18"/><path d="M3 18h12"/>',
  'align-center': '<path d="M3 6h18"/><path d="M6 10h12"/><path d="M3 14h18"/><path d="M6 18h12"/>',
  'align-right': '<path d="M3 6h18"/><path d="M9 10h12"/><path d="M3 14h18"/><path d="M9 18h12"/>',
  'align-justify': '<path d="M3 6h18"/><path d="M3 10h18"/><path d="M3 14h18"/><path d="M3 18h18"/>',
  shape: '<circle cx="6.5" cy="6.5" r="3.5"/><path d="M17.5 3l3.5 7h-7Z"/><rect x="8" y="14" width="8" height="8" rx="1.5"/>',
  'text': '<path d="M5 7V4h14v3"/><path d="M12 4v16"/><path d="M9 20h6"/>',
  play: '<path d="M7 4v16l12-8Z"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M8 17v-5"/><path d="M13 17V7"/><path d="M18 17v-8"/>',
  trash: '<path d="M5 6h14l-1.2 14.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8Z"/><path d="M3 6h18"/><path d="M9 6V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  save: '<path d="M5 3h11.5L21 7.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M7 21v-6a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v6"/><path d="M7 3v3a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V3"/>',
  upload: '<path d="M12 15V3"/><path d="M7 8l5-5 5 5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  more: '<path d="M4 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/><path d="M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/><path d="M18 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/>',
  notes: '<rect x="5" y="3" width="15" height="18" rx="2"/><path d="M3 7h4M3 12h4M3 17h4"/><path d="M10.5 8h6M10.5 12h4"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 3v18"/><path d="M16 3v18"/><path d="M3 9h5"/><path d="M3 15h5"/><path d="M16 9h5"/><path d="M16 15h5"/>',
  scissors: '<circle cx="6" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><path d="M8.36 8.85L20 18"/><path d="M8.36 15.15L20 6"/>',
  pause: '<rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/>',
  volume: '<path d="M3 10a1 1 0 0 1 1-1h3l5-4.5v15L7 15H4a1 1 0 0 1-1-1Z"/><path d="M15.18 8.82A4.5 4.5 0 0 1 15.18 15.18"/><path d="M18.01 5.99A8.5 8.5 0 0 1 18.01 18.01"/>',
  share: '<path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2"/><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 5.5 0 0 1 14 0Z"/><path d="M14.78 4.05A3 3 0 0 1 19.5 6.5A3 3 0 0 1 15.85 9.43"/><path d="M17.4 15.57A5.5 5.5 0 0 1 22 21"/>',
  music: '<circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/><path d="M9 18V5.5l11-2.5v13"/>',
  cube: '<path d="M12 2l9 5v10l-9 5-9-5V7Z"/><path d="M3 7l9 5 9-5"/><path d="M12 12v10"/>',
  loop: '<path d="M4 12V9a3 3 0 0 1 3-3h13"/><path d="M17 3l3 3-3 3"/><path d="M20 12v3a3 3 0 0 1-3 3H4"/><path d="M7 21l-3-3 3-3"/>',
  metronome: '<path d="M8.5 3h7l5 18h-17Z"/><path d="M5.17 15h13.66"/><path d="M12 15l1.5-8"/><path d="M12.07 9.32a1 1 0 1 0 2 0a1 1 0 1 0-2 0Zm1 0h.01"/>',
  camera: '<path d="M2 8a2 2 0 0 1 2-2h3l1.5-2.5h7L17 6h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/><circle cx="12" cy="13.5" r="3.5"/>',
  plane: '<path d="M12 2c1.24 0 2.25 1.01 2.25 2.25V9L21 13.5V16l-6.75-2.25v3.75l2.5 2V22L12 20.75 7.25 22v-2.5l2.5-2v-3.75L3 16v-2.5L9.75 9V4.25C9.75 3.01 10.76 2 12 2Z"/>',
  face: '<circle cx="12" cy="12" r="10"/><path d="M9 9.5h.01"/><path d="M15 9.5h.01"/><path d="M8 14a4.5 4.5 0 0 0 8 0"/>',
  podcast: '<rect x="7" y="2" width="10" height="13" rx="5"/><path d="M7 7.5h10"/><path d="M7 10.5h10"/><path d="M12 15v6.5"/><path d="M8 21.5h8"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M15 15h.01"/><path d="M19 15h.01"/><path d="M15 19h.01"/><path d="M19 19h.01"/>',
  phone: '<path d="M5 3h3l2 5-2.5 1.5a11 11 0 0 0 7 7L16 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
  bell: '<path d="M4 16c1.2-1.2 2-2.9 2-5V9a6 6 0 0 1 12 0v2c0 2.1 .8 3.8 2 5Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/>',
  power: '<path d="M7.5 5.2A9 9 0 1 0 16.5 5.2"/><path d="M12 2v9"/>',
  // the video player's controls (HiveDesk's own, same 1.5 px line)
  back10: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 3.5v3.7h3.7"/><path d="M10 10v5"/><path d="M13 10h2.5v5H13z"/>',
  fwd10: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M20 3.5v3.7h-3.7"/><path d="M9 10v5"/><path d="M12 10h2.5v5H12z"/>',
  fullscreen: '<path d="M4 9V5a1 1 0 0 1 1-1h4"/><path d="M15 4h4a1 1 0 0 1 1 1v4"/><path d="M20 15v4a1 1 0 0 1-1 1h-4"/><path d="M9 20H5a1 1 0 0 1-1-1v-4"/>',
  pip: '<rect x="2.5" y="4" width="19" height="16" rx="2"/><rect x="12" y="12" width="7" height="5.5" rx="1"/>',
  cc: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6"/><path d="M17 10.2a2.3 2.3 0 1 0 0 3.6"/>',
  settings: '<path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/>',
  theater: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10v4"/><path d="M18 10v4"/>',
  mute: '<path d="M3 10a1 1 0 0 1 1-1h3l5-4.5v15L7 15H4a1 1 0 0 1-1-1Z"/><path d="M16 9.5l5 5"/><path d="M21 9.5l-5 5"/>',
  pen: '<path d="M12 20l7-7 3 3-7 7z"/><path d="M18 13l-1.5-7.5L3 3l2.5 13.5L13 18z"/><path d="M3 3l7.6 7.6"/><circle cx="11.5" cy="11.5" r="1.5"/>',
  pointer: '<path d="M5 3l6.5 17 2.5-7 7-2.5z"/>',
  square: '<rect x="4" y="4" width="16" height="16" rx="2"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  line: '<path d="M5 19L19 5"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  magnet: '<path d="M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0z"/><path d="M5 8h4"/><path d="M15 8h4"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11V4a1.5 1.5 0 0 1 3 0v7"/><path d="M14 11V5.5a1.5 1.5 0 0 1 3 0V13"/><path d="M17 9.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-4.8-2.4L4.5 14.6a1.5 1.5 0 0 1 2.3-2l1.2 1.4"/>'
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
