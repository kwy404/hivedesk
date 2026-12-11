// Themes shared by the three editors: one palette and one font pair applied to documents, workbooks and
// decks alike. A template from the gallery (src/files/templates or templates/, the files area's design
// tokens) becomes a theme with themeFromTemplate(), so a template picked once styles all three editors.
// Import free (served to the browser at /api/docs/lib/themes.js).

/**
 * @typedef {{ id: string, name: string, dark?: boolean,
 *   colors: { primary: string, secondary: string, accent: string, text: string, muted: string, surface: string, line: string, background: string },
 *   fonts: { heading: string, body: string }, chart: string[], source?: string, license?: string }} Theme
 */

const T = (id, name, colors, fonts, extra = {}) => ({
  id, name, colors, fonts,
  chart: extra.chart || [colors.primary, colors.accent, colors.secondary, colors.muted, '#7a8a99', '#b6894c'],
  ...(extra.dark ? { dark: true } : {})
});

/** The built-in themes (neutral, professional; one accent each). */
export const THEMES = [
  T('classic', 'Classic', { primary: '#1f3a5f', secondary: '#3d5a80', accent: '#c8a04a', text: '#1d2127', muted: '#5f6873', surface: '#f2f4f7', line: '#d6dbe2', background: '#ffffff' }, { heading: 'Georgia', body: 'Calibri' }),
  T('graphite', 'Graphite', { primary: '#22262b', secondary: '#4a525c', accent: '#2f6fdb', text: '#1b1e22', muted: '#636b75', surface: '#f3f4f6', line: '#d9dde2', background: '#ffffff' }, { heading: 'Arial', body: 'Arial' }),
  T('forest', 'Forest', { primary: '#1e4d3a', secondary: '#3b6e58', accent: '#d08c2f', text: '#1c241f', muted: '#5a6b62', surface: '#eff4f1', line: '#d3ded8', background: '#ffffff' }, { heading: 'Georgia', body: 'Calibri' }),
  T('ocean', 'Ocean', { primary: '#0f4c75', secondary: '#3282b8', accent: '#e07a2f', text: '#14202b', muted: '#56687a', surface: '#eef5fa', line: '#cfdeea', background: '#ffffff' }, { heading: 'Arial', body: 'Arial' }),
  T('burgundy', 'Burgundy', { primary: '#6b1f2e', secondary: '#8f3b4b', accent: '#b8945a', text: '#231a1c', muted: '#6d5f62', surface: '#f7f1f2', line: '#e3d6d8', background: '#ffffff' }, { heading: 'Times New Roman', body: 'Georgia' }),
  T('academic', 'Academic', { primary: '#111111', secondary: '#333333', accent: '#1f4e9a', text: '#111111', muted: '#555555', surface: '#f5f5f5', line: '#cccccc', background: '#ffffff' }, { heading: 'Times New Roman', body: 'Times New Roman' }),
  T('slate', 'Slate dark', { primary: '#8fb3ff', secondary: '#b8c7e0', accent: '#f2b84b', text: '#e8ebf0', muted: '#9aa3ae', surface: '#232830', line: '#363d48', background: '#15191f' }, { heading: 'Arial', body: 'Arial' }, { dark: true }),
  T('mono', 'Minimal', { primary: '#000000', secondary: '#444444', accent: '#d03b2f', text: '#141414', muted: '#6b6b6b', surface: '#f4f4f4', line: '#dedede', background: '#ffffff' }, { heading: 'Helvetica', body: 'Helvetica' })
];

/** A theme by id (the classic theme when unknown). Accepts a theme object as is. */
export function themeById(id, extra = []) {
  if (id && typeof id === 'object' && id.colors) return id;
  return [...extra, ...THEMES].find((t) => t.id === id) || THEMES[0];
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v, d) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : d);

/**
 * A theme from a gallery template (the files area's template JSON: tokens.colors, tokens.fonts).
 * @param {object} tpl
 * @returns {Theme}
 */
export function themeFromTemplate(tpl) {
  const base = THEMES[0];
  const c = tpl?.tokens?.colors || {};
  const f = tpl?.tokens?.fonts || {};
  const colors = {};
  for (const k of Object.keys(base.colors)) colors[k] = hex(c[k], base.colors[k]);
  const chart = Array.isArray(c.chart) ? c.chart.filter((x) => HEX.test(x)) : [];
  return {
    id: `tpl:${tpl?.id || tpl?.name || 'template'}`,
    name: String(tpl?.name || tpl?.id || 'Template'),
    colors,
    fonts: { heading: String(f.heading || base.fonts.heading), body: String(f.body || base.fonts.body) },
    chart: chart.length ? chart : [colors.primary, colors.accent, colors.secondary, colors.muted],
    ...(tpl?.source ? { source: String(tpl.source) } : {}),
    ...(tpl?.license ? { license: String(tpl.license) } : {})
  };
}

/** Black or white, whichever reads better on a fill. */
export function inkOn(fill) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(fill || '');
  if (!m) return '#111111';
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => { const v = parseInt(x, 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.0611) ? '#ffffff' : '#111111';
}

/** A color between two colors (t = 0 gives a, 1 gives b). */
export function mix(a, b, t) {
  const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const x = p(hex(a, '#000000'));
  const y = p(hex(b, '#ffffff'));
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

/** The CSS custom properties of a theme, for the editors' canvas (not the app chrome). */
export function themeCss(theme) {
  const t = themeById(theme);
  const c = t.colors;
  return {
    '--dk-primary': c.primary, '--dk-secondary': c.secondary, '--dk-accent': c.accent, '--dk-text': c.text, '--dk-muted': c.muted,
    '--dk-surface': c.surface, '--dk-line': c.line, '--dk-bg': c.background, '--dk-on-primary': inkOn(c.primary),
    '--dk-font-heading': cssFont(t.fonts.heading), '--dk-font-body': cssFont(t.fonts.body)
  };
}

/** A CSS font stack for a font name (with metric compatible fallbacks people have installed). */
export function cssFont(name) {
  const n = String(name || '');
  if (/times|georgia|garamond|cambria|serif|book/i.test(n)) return `"${n}", Georgia, "Times New Roman", serif`;
  if (/courier|mono|consol/i.test(n)) return `"${n}", "Courier New", monospace`;
  return `"${n}", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
}

/** The PDF base family for a font name. */
export function pdfFamily(name) {
  const n = String(name || '');
  if (/times|georgia|garamond|cambria|serif|book/i.test(n)) return 'Times';
  if (/courier|mono|consol/i.test(n)) return 'Courier';
  return 'Helvetica';
}
