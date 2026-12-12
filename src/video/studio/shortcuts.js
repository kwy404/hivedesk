// Keyboard shortcut presets for the editor (pure, import free; the window loads it at
// /api/studio/lib/shortcuts.js): HiveDesk's own, and layouts that feel like the big editors, so muscle memory
// carries over. A key is written like 'ctrl+k', 'shift+delete', 's', 'arrowleft'; ctrl means Cmd on a Mac.

export const ACTIONS = [
  'play', 'stop', 'shuttleBack', 'shuttleForward', 'split', 'delete', 'rippleDelete', 'undo', 'redo', 'selectAll',
  'frameBack', 'frameForward', 'secondBack', 'secondForward', 'toStart', 'toEnd', 'marker', 'region', 'markIn', 'markOut',
  'nextEdit', 'prevEdit', 'group', 'ungroup', 'nest', 'detachAudio', 'reverse', 'zoomIn', 'zoomOut', 'toolSelect', 'toolRipple',
  'toolRoll', 'toolSlip', 'toolSlide', 'copy', 'paste', 'duplicate', 'snap', 'scopes', 'mixer', 'history'
];

const COMMON = {
  ' ': 'play', k: 'stop', j: 'shuttleBack', l: 'shuttleForward', 'ctrl+z': 'undo', 'ctrl+shift+z': 'redo', 'ctrl+y': 'redo', 'ctrl+a': 'selectAll',
  arrowleft: 'frameBack', arrowright: 'frameForward', 'shift+arrowleft': 'secondBack', 'shift+arrowright': 'secondForward', home: 'toStart', end: 'toEnd',
  delete: 'delete', backspace: 'delete', 'shift+delete': 'rippleDelete', 'shift+backspace': 'rippleDelete', 'ctrl+c': 'copy', 'ctrl+v': 'paste', 'ctrl+d': 'duplicate',
  '=': 'zoomIn', '+': 'zoomIn', '-': 'zoomOut', i: 'markIn', o: 'markOut'
};

export const PRESETS = {
  hivedesk: {
    ...COMMON, s: 'split', m: 'marker', r: 'region', 'ctrl+g': 'group', 'ctrl+shift+g': 'ungroup', 'alt+n': 'nest', 'alt+a': 'detachAudio',
    'ctrl+r': 'reverse', arrowup: 'prevEdit', arrowdown: 'nextEdit', v: 'toolSelect', b: 'toolRipple', n: 'toolRoll', y: 'toolSlip', u: 'toolSlide', 'shift+s': 'snap',
    'alt+1': 'scopes', 'alt+2': 'mixer', 'alt+3': 'history'
  },
  vegas: {
    ...COMMON, s: 'split', m: 'marker', r: 'region', g: 'group', 'ctrl+u': 'ungroup', u: 'detachAudio', 'ctrl+r': 'reverse', 'ctrl+arrowleft': 'prevEdit',
    'ctrl+arrowright': 'nextEdit', d: 'toolSelect', 'ctrl+e': 'toolRipple', f8: 'snap', 'alt+n': 'nest', 'alt+1': 'scopes', 'alt+2': 'mixer', 'alt+3': 'history'
  },
  premiere: {
    ...COMMON, 'ctrl+k': 'split', c: 'split', m: 'marker', 'shift+m': 'region', 'ctrl+g': 'group', 'ctrl+shift+g': 'ungroup', 'alt+n': 'nest', 'ctrl+l': 'detachAudio',
    arrowup: 'prevEdit', arrowdown: 'nextEdit', v: 'toolSelect', b: 'toolRipple', n: 'toolRoll', y: 'toolSlip', u: 'toolSlide', s: 'snap', 'alt+delete': 'rippleDelete',
    'alt+1': 'scopes', 'alt+2': 'mixer', 'alt+3': 'history'
  },
  resolve: {
    ...COMMON, 'ctrl+b': 'split', b: 'split', m: 'marker', 'shift+m': 'region', 'ctrl+alt+l': 'group', 'alt+n': 'nest', 'ctrl+shift+l': 'detachAudio', arrowup: 'prevEdit',
    arrowdown: 'nextEdit', a: 'toolSelect', t: 'toolRoll', n: 'snap', 'alt+1': 'scopes', 'alt+2': 'mixer', 'alt+3': 'history'
  },
  finalcut: {
    ...COMMON, 'ctrl+b': 'split', m: 'marker', 'alt+g': 'nest', 'ctrl+shift+s': 'detachAudio', arrowup: 'prevEdit', arrowdown: 'nextEdit', a: 'toolSelect',
    t: 'toolRoll', n: 'snap', 'ctrl+r': 'reverse', 'alt+1': 'scopes', 'alt+2': 'mixer', 'alt+3': 'history'
  }
};

/** The key name of a keyboard event ('ctrl+shift+z', 's', 'arrowleft'). */
export function keyName(e) {
  const k = String(e.key || '').toLowerCase();
  const base = k === ' ' || k === 'spacebar' ? ' ' : k;
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push('ctrl');
  if (e.altKey) mods.push('alt');
  if (e.shiftKey && base.length > 1) mods.push('shift');
  else if (e.shiftKey && /^[a-z]$/.test(base)) mods.push('shift');
  return [...mods, base].join('+');
}

/** The action a key does in a preset (with the person's own overrides on top), or null. */
export function actionFor(preset, name, overrides = {}) {
  if (overrides[name]) return overrides[name];
  return (PRESETS[preset] || PRESETS.hivedesk)[name] || null;
}

/** The keys that do an action in a preset (for the tooltips and the cheat sheet). */
export function keysFor(preset, action, overrides = {}) {
  const map = { ...(PRESETS[preset] || PRESETS.hivedesk), ...overrides };
  return Object.entries(map).filter(([, a]) => a === action).map(([k]) => k);
}
