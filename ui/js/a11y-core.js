// Accessibility preferences without the DOM (also imported by the engine, src/a11y/plugin.js, to check what it
// saves): the choices, their defaults, a normalizer that turns anything into a valid set, and the html
// attributes and CSS variables a set of choices becomes. ui/js/a11y.js applies them to the page.
//
//   font           default | legible (Atkinson Hyperlegible, vendored, OFL) | dyslexic (OpenDyslexic when the
//                  computer has it, else Atkinson Hyperlegible with wider letters and words)
//   contrast       default | high (the high contrast theme for the light or dark scheme, WCAG AAA for text)
//   text           text size in percent: 100, 112, 125, 150, 175, 200
//   line           default | relaxed (1.6) | loose (1.9)
//   letter         default | wide (0.05em) | wider (0.12em, the WCAG 1.4.12 amount)
//   motion         system (follow the system setting) | reduce (no animations at all) | full
//   reader         screen reader friendly mode: finished answers are read once, landmarks and labels, strong focus
//   focus          ADHD focus mode: { on, minutes (0 = no timer, 10, 15, 25, 45), reminders }

export const FONTS = ['default', 'legible', 'dyslexic'];
export const CONTRASTS = ['default', 'high'];
export const TEXT_SIZES = [100, 112, 125, 150, 175, 200];
export const LINES = ['default', 'relaxed', 'loose'];
export const LETTERS = ['default', 'wide', 'wider'];
export const MOTIONS = ['system', 'reduce', 'full'];
export const FOCUS_MINUTES = [0, 10, 15, 25, 45];

export const DEFAULTS = Object.freeze({
  font: 'default', contrast: 'default', text: 100, line: 'default', letter: 'default', motion: 'system', reader: false,
  focus: Object.freeze({ on: false, minutes: 25, reminders: true })
});

const LINE_HEIGHT = { default: '', relaxed: '1.6', loose: '1.9' };
const LETTER_SPACING = { default: '', wide: '0.05em', wider: '0.12em' };
const WORD_SPACING = { default: '', wide: '0.08em', wider: '0.16em' };

const pick = (list, v, fallback) => (list.includes(v) ? v : fallback);

/** The nearest allowed text size. */
export function textSize(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 100;
  return TEXT_SIZES.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best), 100);
}

/** Any input as a full, valid set of choices (unknown keys dropped). */
export function normalizePrefs(input) {
  const p = input && typeof input === 'object' ? input : {};
  const f = p.focus && typeof p.focus === 'object' ? p.focus : {};
  const minutes = Number(f.minutes);
  return {
    font: pick(FONTS, p.font, DEFAULTS.font),
    contrast: pick(CONTRASTS, p.contrast, DEFAULTS.contrast),
    text: p.text == null ? DEFAULTS.text : textSize(p.text),
    line: pick(LINES, p.line, DEFAULTS.line),
    letter: pick(LETTERS, p.letter, DEFAULTS.letter),
    motion: pick(MOTIONS, p.motion, DEFAULTS.motion),
    reader: p.reader === true,
    focus: {
      on: f.on === true,
      minutes: FOCUS_MINUTES.includes(minutes) ? minutes : DEFAULTS.focus.minutes,
      reminders: f.reminders !== false
    }
  };
}

/** A partial change applied over a set of choices (focus is merged, not replaced). */
export function mergePrefs(prefs, patch) {
  const cur = normalizePrefs(prefs);
  const p = patch && typeof patch === 'object' ? patch : {};
  return normalizePrefs({ ...cur, ...p, focus: { ...cur.focus, ...(p.focus && typeof p.focus === 'object' ? p.focus : {}) } });
}

/** True when nothing differs from the defaults (the settings show "Reset" only otherwise). */
export function isDefault(prefs) {
  return JSON.stringify(normalizePrefs(prefs)) === JSON.stringify(normalizePrefs(DEFAULTS));
}

/**
 * What the choices become on <html>: data attributes (CSS in ui/css/a11y.css reads them) and custom properties.
 * An attribute that is null is removed.
 * @returns {{ attrs: Record<string, string|null>, vars: Record<string, string|null> }}
 */
export function prefsToDom(input) {
  const p = normalizePrefs(input);
  const letter = p.font === 'dyslexic' && p.letter === 'default' ? 'wide' : p.letter;
  return {
    attrs: {
      'data-a11y-font': p.font === 'default' ? null : p.font,
      'data-a11y-contrast': p.contrast === 'high' ? 'high' : null,
      'data-a11y-text': p.text === 100 ? null : String(p.text),
      'data-a11y-spacing': p.line !== 'default' || letter !== 'default' ? 'on' : null,
      'data-a11y-motion': p.motion === 'system' ? null : p.motion,
      'data-a11y-reader': p.reader ? 'on' : null,
      'data-a11y-focus': p.focus.on ? 'on' : null
    },
    vars: {
      '--a11y-zoom': p.text === 100 ? null : String(p.text / 100),
      '--a11y-line': LINE_HEIGHT[p.line] || null,
      '--a11y-letter': LETTER_SPACING[letter] || null,
      '--a11y-word': WORD_SPACING[letter] || null
    }
  };
}

/** The id of the high contrast theme for a scheme (themes/alto-contraste*.hivedesk-theme.json). */
export const highContrastTheme = (scheme) => (scheme === 'light' ? 'alto-contraste-claro' : 'alto-contraste');

/**
 * The focus timer as plain state, so the reminders are testable without waiting:
 * returns what to say at `now` for a session that started at `start` (ms) with `minutes` (0 = no timer).
 * @returns {{ left: number|null, phase: 'running'|'half'|'done'|'none', remind: null|'half'|'done' }}
 */
export function focusTick({ start, minutes, now, said = {} }) {
  if (!minutes) return { left: null, phase: 'none', remind: null };
  const total = minutes * 60000;
  const left = Math.max(0, start + total - now);
  if (left === 0) return { left, phase: 'done', remind: said.done ? null : 'done' };
  if (left <= total / 2 && minutes >= 10) return { left, phase: 'half', remind: said.half ? null : 'half' };
  return { left, phase: 'running', remind: null };
}

/** "mm:ss" for the focus bar. */
export function clock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
