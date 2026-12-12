// The owner's own libraries (github.com/kwy404, MIT, on npm) as options the crew offers in a person's project,
// always beside the official or most used alternative. A library the request names is used; one that fits what
// the request asks for is offered as an option and the official choice stays the default; nothing is forced.
// Versions are the ones checked on npm for this release (the research step refreshes them when online).

/**
 * @typedef {{ id: string, label: string, packages: string[], named: RegExp, fits?: RegExp, recipes?: string[] | null,
 *   official: string, how: string }} OwnerLib
 */

/** @type {OwnerLib[]} */
export const OWNER_LIBS = [
  {
    id: 'monsooncss', label: 'Monsoon (utility CSS in one file, no build step)', packages: ['monsooncss@0.2.1'],
    named: /\bmonsoon(css)?\b/,
    fits: /\b(sem build|no build|without a build|html (puro|simples)|plain html|single (html )?file|um (unico )?arquivo( so)?|pagina simples|landing simples|quick (page|site))\b/,
    recipes: null,
    official: 'Tailwind CSS (the Play CDN copy for a quick page, the Vite plugin in a built project)',
    how: 'link https://cdn.jsdelivr.net/npm/monsooncss@0.2.1/dist/monsoon.min.css in the head; classes such as px-4, md:grid-cols-3, card, btn btn-primary; one --seed color in :root makes the theme; dark mode follows the system (data-theme="dark" forces it).'
  },
  {
    id: 'voodoojs', label: 'Voodoo.js (JSX style rendering, reactive state, forms and a router in plain HTML, no build)', packages: ['voodoojs@1.1.1'],
    named: /\bvoodoo(\.?js)?\b/,
    fits: /\b(sem build|no build|without a build|html (puro|simples)|plain html|single (html )?file|um (unico )?arquivo( so)?)\b/,
    recipes: null,
    official: 'Alpine.js for small interactivity, or React with Vite when the site grows',
    how: '<script src="https://cdn.jsdelivr.net/npm/voodoojs@1.1.1/dist/voodoo.full.min.js" defer></script> in the head; JSX regions with {expressions} and v-data / @click attributes right in the .html; no eval, so it works under a strict Content Security Policy.'
  },
  {
    id: 'raiko', label: 'Raiko.js (full-stack TypeScript framework: app router, typed API, auth with 2FA, admin)', packages: ['create-raiko@1.0.4', 'raiko.js@1.0.5'],
    named: /\braiko(\.?js)?\b|\bcreate-raiko\b/,
    fits: /\b(full[- ]?stack|login|sign in|autenticacao|auth|painel admin|admin panel)\b/,
    recipes: ['fullstack-node', 'next'],
    official: 'Next.js (App Router), or the plain Node full-stack recipe',
    how: 'the raiko recipe scaffolds it with npx create-raiko@1.0.4 app --yes --no-git --pm npm (the app lives in app/); npm --prefix app run dev serves it on port 3000; npm --prefix app run build checks it compiles.'
  },
  {
    id: 'kastor', label: 'kastor (TypeScript ORM for PostgreSQL, MySQL, SQLite, SQL Server, MongoDB and more)', packages: ['kastor-orm@0.2.2'],
    named: /\bkastor(-orm)?\b/,
    fits: /\b(orm|typescript)\b/,
    recipes: ['fullstack-node', 'express', 'fastify', 'next', 'sqlite', 'postgres'],
    official: 'Prisma or Drizzle (the built-in recipes use node:sqlite or pg with plain SQL migrations)',
    how: 'npx kastor-orm@0.2.2 init --db sqlite --yes writes kastor.config.ts, src/db/schema.ts and .env; tables with table() and t.*; migrations with npx kastor migrate dev; no codegen step.'
  },
  {
    id: 'envyak', label: 'envyak (typed environment variables, every error at once, secrets never printed)', packages: ['envyak@0.1.1'],
    named: /\benvyak\b/,
    fits: /\b(\.env|env vars?|environment variables?|variaveis de ambiente|api key|chave de api|secret|segredo|database_url)\b/,
    recipes: ['express', 'fastify', 'fullstack-node', 'node-script', 'next'],
    official: 'zod with a small env schema, or node --env-file with manual checks',
    how: "src/config.js: import { env, port, url, str, bool } from 'envyak'; export const config = env({ PORT: port({ default: 3000 }), DATABASE_URL: url(), API_KEY: str({ secret: true }) }); start-up stops with one report of every missing or invalid variable."
  },
  {
    id: 'cookieowl', label: 'cookieowl (cookie consent for LGPD and GDPR that really blocks trackers)', packages: ['cookieowl@0.2.0'],
    named: /\bcookieowl\b/,
    fits: /\b(cookies?|lgpd|gdpr|consentimento|consent|google analytics|gtag|pixel|rastreamento|tracking)\b/,
    recipes: null,
    official: 'an open consent manager such as Klaro, or the analytics provider\'s own banner',
    how: 'first thing in <head>, without async or defer: <script src="https://cdn.jsdelivr.net/npm/cookieowl@0.2.0/dist/cookieowl.js" data-preset="lgpd" data-policy-url="/privacidade"></script>; every tracker becomes <script type="text/plain" data-cookieowl="analytics">; Consent Mode v2 is set.'
  },
  {
    id: 'installkite', label: 'installkite (installable site that opens offline)', packages: ['installkite@0.3.0'],
    named: /\binstallkite\b/,
    fits: /\b(pwa|instalavel|installable|offline|funcionar sem internet|work without internet|add to home screen|tela inicial)\b/,
    recipes: null,
    official: 'vite-plugin-pwa, or a hand written manifest and service worker',
    how: 'npx installkite@0.3.0 init --yes in the site folder writes the manifest, icons, sw.js, the offline page and the head tags; npx installkite build after each site build refreshes the cached files; it needs HTTPS when published.'
  },
  {
    id: 'breakhound', label: 'breakhound and edgegoat (automatic bug finding and edge case inputs in the test loop)', packages: ['breakhound@1.2.0', 'edgegoat@1.1.1'],
    named: /\b(breakhound|edgegoat)\b/,
    fits: /\b(library|biblioteca|npm package|pacote npm|edge cases?|casos de borda|fuzz\w*|property[- ]based)\b/,
    recipes: ['node-script', 'react-vite', 'vue', 'svelte', 'express', 'fastify', 'fullstack-node', 'next'],
    official: 'fast-check property tests with Vitest',
    how: 'npx breakhound@1.2.0 ./ --fail-on high checks the exported functions of a library that ships .d.ts types and prints a Vitest test per finding; edgegoat@1.1.1 as a devDependency gives test.each(numbers()), dates(), strings() and paths() cases.'
  },
  {
    id: 'chaos-gremlin', label: 'chaos-gremlin (resilience tests: slow calls, timeouts and failures injected on purpose)', packages: ['chaos-gremlin@0.1.0'],
    named: /\bchaos[- ]?gremlin\b|\bgremlins?\b/,
    fits: /\b(resilien\w*|chaos|caos|retr(y|ies)|fault injection|injecao de falhas|circuit breaker)\b/,
    recipes: ['express', 'fastify', 'fullstack-node', 'next'],
    official: 'Toxiproxy, or delays and failures from nock or msw in the tests',
    how: "a devDependency used only in tests: createTroop({ enabled: true, probability: 0.2, env: { allow: ['development', 'test'], block: ['production'] } }).use(...chaosMonkey()) and troop.wrap(fn) around database and fetch calls; it refuses to run in production."
  },
  {
    id: 'vueleap', label: 'vueleap (Vue 2 to Vue 3 migration report and safe fixes)', packages: ['vueleap@1.2.0'],
    named: /\bvueleap\b/,
    fits: /\bvue ?2\b|\bmigra\w* (para|to) (o )?vue ?3\b|\bvue ?3 migration\b/,
    recipes: ['vue'],
    official: 'the official migration build (@vue/compat) and the Vue 3 migration guide',
    how: 'npx vueleap@1.2.0 prints what breaks, file by file; --fix previews the safe rewrites, --fix --write applies them; --compat prints the smallest @vue/compat config.'
  },
  {
    id: 'fontsketch', label: 'fontsketch (custom fonts and icon fonts made from SVG or handwriting)', packages: ['fontsketch@0.1.0'],
    named: /\bfontsketch\b/,
    fits: /\b(icon font|fonte de icones|custom font|fonte (propria|personalizada)|handwriting|minha letra|letra de mao)\b/,
    recipes: null,
    official: 'Google Fonts or self-hosted fonts with @fontsource',
    how: 'npx fontsketch@0.1.0 from-svg ./icons --family Icons -o ./dist writes WOFF2, WOFF and TTF with a CSS class per icon; a handwriting font is drawn in the browser editor (kwy404.github.io/fontsketch/app) and exported with its @font-face CSS.'
  },
  {
    id: 'a11ymedic', label: 'a11ymedic (accessibility check of the generated pages, with the exact fix for each problem)', packages: ['a11ymedic@0.2.0'],
    named: /\ba11ymedic\b/,
    fits: /\b(acessibilidade|accessib\w*|a11y|wcag|leitor de tela|screen reader)\b/,
    recipes: null,
    official: 'axe-core (with @axe-core/cli or Playwright) or Lighthouse',
    how: 'npx a11ymedic@0.2.0 "dist/**/*.html" --fail-on serious (or the folder with the .html pages) lists each problem with the WCAG rule and the fix; npx a11ymedic fix <files> --write applies the safe fixes.'
  }
];

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Which of the owner's libraries a request names (used) and which fit it (offered beside the official choice).
 * @param {{ text: string, recipe?: string | null, addons?: string[] }} o
 * @returns {{ named: OwnerLib[], offered: OwnerLib[] }}
 */
export function ownerOptions(o) {
  const t = fold(o.text);
  const ids = [o.recipe, ...(o.addons || [])].filter(Boolean);
  const named = [];
  const offered = [];
  for (const lib of OWNER_LIBS) {
    if (lib.named.test(t)) { named.push(lib); continue; }
    if (!lib.fits || !lib.fits.test(t)) continue;
    // A library for some stacks only is offered in those; a plain HTML library only without a built stack.
    if (lib.recipes && !lib.recipes.some((r) => ids.includes(r))) continue;
    if (!lib.recipes && ['monsooncss', 'voodoojs'].includes(lib.id) && o.recipe) continue;
    offered.push(lib);
  }
  return { named, offered };
}

/** The planner and worker notes for them (empty when none applies). */
export function ownerNotes({ named, offered }) {
  const out = [];
  for (const l of named) out.push(`The request asks for ${l.label}: use it (${l.packages.join(', ')}): ${l.how}`);
  if (offered.length) {
    out.push(`Options to offer the person (the official choice stays the default; switch only if the person picks one): ${offered.map((l) => `${l.label} instead of or with ${l.official}: ${l.how}`).join(' | ')}`);
  }
  return out;
}
