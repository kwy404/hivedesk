// Color palettes for the bundled templates. Each one takes its colors from an openly licensed palette or
// design system (source and license in TEMPLATES-LICENSES at the repository root); "hivedesk" palettes
// are our own. Roles: primary (headings, bands), secondary, accent (one highlight), text, muted (captions),
// surface (tinted boxes), line (rules and borders).

/** @type {Record<string, { source: string, colors: Record<string, string> }>} */
export const PALETTES = {
  navy: { source: 'hivedesk', colors: { primary: '#1f3a5f', secondary: '#3d5a80', accent: '#c8a04a', text: '#1d2127', muted: '#5f6873', surface: '#f2f4f7', line: '#d6dbe2' } },
  graphite: { source: 'hivedesk', colors: { primary: '#22262b', secondary: '#4a5058', accent: '#2f6fde', text: '#1b1e22', muted: '#62686f', surface: '#f3f4f6', line: '#d9dce1' } },
  slate: { source: 'tailwind', colors: { primary: '#0f172a', secondary: '#334155', accent: '#0284c7', text: '#1e293b', muted: '#64748b', surface: '#f1f5f9', line: '#cbd5e1' } },
  emerald: { source: 'tailwind', colors: { primary: '#065f46', secondary: '#047857', accent: '#f59e0b', text: '#1f2937', muted: '#6b7280', surface: '#ecfdf5', line: '#d1d5db' } },
  rose: { source: 'tailwind', colors: { primary: '#881337', secondary: '#be123c', accent: '#f59e0b', text: '#1c1917', muted: '#78716c', surface: '#fff1f2', line: '#e7e5e4' } },
  stone: { source: 'tailwind', colors: { primary: '#292524', secondary: '#44403c', accent: '#b45309', text: '#1c1917', muted: '#78716c', surface: '#f5f5f4', line: '#d6d3d1' } },
  teal: { source: 'tailwind', colors: { primary: '#115e59', secondary: '#0f766e', accent: '#0ea5e9', text: '#1e293b', muted: '#64748b', surface: '#f0fdfa', line: '#cbd5e1' } },
  indigo: { source: 'open-color', colors: { primary: '#364fc7', secondary: '#4c6ef5', accent: '#f76707', text: '#212529', muted: '#868e96', surface: '#edf2ff', line: '#dee2e6' } },
  grape: { source: 'open-color', colors: { primary: '#862e9c', secondary: '#ae3ec9', accent: '#0ca678', text: '#212529', muted: '#868e96', surface: '#f8f0fc', line: '#dee2e6' } },
  orange: { source: 'open-color', colors: { primary: '#d9480f', secondary: '#f76707', accent: '#1c7ed6', text: '#212529', muted: '#868e96', surface: '#fff4e6', line: '#dee2e6' } },
  crimson: { source: 'radix', colors: { primary: '#1c2024', secondary: '#60646c', accent: '#e93d82', text: '#1c2024', muted: '#60646c', surface: '#f9f9fb', line: '#d9d9e0' } },
  plum: { source: 'radix', colors: { primary: '#53195d', secondary: '#ab4aba', accent: '#29a383', text: '#211f26', muted: '#65636d', surface: '#fbf7fc', line: '#dcdbdd' } },
  jade: { source: 'radix', colors: { primary: '#1d3b31', secondary: '#29a383', accent: '#ffc53d', text: '#1a211e', muted: '#5f6563', surface: '#f4fbf7', line: '#d7dad9' } },
  bronze: { source: 'radix', colors: { primary: '#43302b', secondary: '#a18072', accent: '#a18072', text: '#21201c', muted: '#63635e', surface: '#fcf9f6', line: '#dad9d6' } },
  govuk: { source: 'govuk', colors: { primary: '#0b0c0c', secondary: '#505a5f', accent: '#1d70b8', text: '#0b0c0c', muted: '#505a5f', surface: '#f3f2f1', line: '#b1b4b6' } },
  govgreen: { source: 'govuk', colors: { primary: '#00703c', secondary: '#0b0c0c', accent: '#ffdd00', text: '#0b0c0c', muted: '#505a5f', surface: '#f3f2f1', line: '#b1b4b6' } },
  primer: { source: 'primer', colors: { primary: '#1f2328', secondary: '#59636e', accent: '#0969da', text: '#1f2328', muted: '#59636e', surface: '#f6f8fa', line: '#d1d9e0' } },
  primerviolet: { source: 'primer', colors: { primary: '#8250df', secondary: '#59636e', accent: '#1a7f37', text: '#1f2328', muted: '#59636e', surface: '#fbefff', line: '#d1d9e0' } },
  nord: { source: 'nord', colors: { primary: '#2e3440', secondary: '#5e81ac', accent: '#88c0d0', text: '#2e3440', muted: '#4c566a', surface: '#eceff4', line: '#d8dee9' } },
  solarized: { source: 'solarized', colors: { primary: '#073642', secondary: '#268bd2', accent: '#b58900', text: '#073642', muted: '#586e75', surface: '#fdf6e3', line: '#eee8d5' } },
  latte: { source: 'catppuccin', colors: { primary: '#4c4f69', secondary: '#1e66f5', accent: '#8839ef', text: '#4c4f69', muted: '#6c6f85', surface: '#eff1f5', line: '#ccd0da' } },
  dracula: { source: 'dracula', colors: { primary: '#282a36', secondary: '#6272a4', accent: '#bd93f9', text: '#21222c', muted: '#6272a4', surface: '#f4f3fa', line: '#d6d6e3' } },
  ink: { source: 'hivedesk', colors: { primary: '#111111', secondary: '#444444', accent: '#111111', text: '#111111', muted: '#555555', surface: '#f4f4f4', line: '#cccccc' } }
};

/** Where each palette source comes from (the same list as TEMPLATES-LICENSES). */
export const SOURCES = {
  hivedesk: { name: 'hivedesk', url: '', license: 'MIT (this project)' },
  tailwind: { name: 'Tailwind CSS default color palette', url: 'https://github.com/tailwindlabs/tailwindcss', license: 'MIT' },
  'open-color': { name: 'Open Color', url: 'https://github.com/yeun/open-color', license: 'MIT' },
  radix: { name: 'Radix Colors', url: 'https://github.com/radix-ui/colors', license: 'MIT' },
  govuk: { name: 'GOV.UK Frontend colour palette', url: 'https://github.com/alphagov/govuk-frontend', license: 'MIT' },
  primer: { name: 'Primer Primitives', url: 'https://github.com/primer/primitives', license: 'MIT' },
  nord: { name: 'Nord', url: 'https://github.com/nordtheme/nord', license: 'MIT' },
  solarized: { name: 'Solarized', url: 'https://github.com/altercation/solarized', license: 'MIT' },
  catppuccin: { name: 'Catppuccin palette (Latte)', url: 'https://github.com/catppuccin/palette', license: 'MIT' },
  dracula: { name: 'Dracula theme', url: 'https://github.com/dracula/dracula-theme', license: 'MIT' }
};
