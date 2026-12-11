// The official documentation and migration guides of the technologies the stack recipes use, plus the
// current practices to follow with them. The practice lines are bundled (reviewed on REVIEWED); when the
// person is online the research step also reads the official pages through the web reader
// (src/assist/web.js) and keeps a short digest of the lines about setup, breaking changes and migrations,
// with the URL and the date, so the crew works from today's docs and not from what a model remembers.
import { readPage } from '../assist/web.js';

export const REVIEWED = '2026-12-11';

/**
 * @typedef {{ id: string, title: string, url: string, changelog?: string, practices: string[] }} DocTopic
 */

/** @type {Record<string, DocTopic>} */
export const DOCS = {
  react: {
    id: 'react', title: 'React', url: 'https://react.dev/reference/react', changelog: 'https://react.dev/blog',
    practices: [
      'React 19 or newer: function components and hooks only; ref is a normal prop (no forwardRef in new code); createRoot from react-dom/client (never ReactDOM.render).',
      'Forms use Actions: useActionState and useFormStatus; the use() hook reads promises and context; no propTypes or defaultProps on function components.'
    ]
  },
  vite: {
    id: 'vite', title: 'Vite', url: 'https://vite.dev/guide/', changelog: 'https://vite.dev/guide/migration',
    practices: ['vite.config with defineConfig and the framework plugin; environment values come from import.meta.env.VITE_*; "npm run build" must pass before the work is done.']
  },
  tailwind: {
    id: 'tailwind', title: 'Tailwind CSS v4', url: 'https://tailwindcss.com/docs/installation/using-vite', changelog: 'https://tailwindcss.com/docs/upgrade-guide',
    practices: [
      'Tailwind v4: install tailwindcss and @tailwindcss/vite, add tailwindcss() to the Vite plugins, and start the CSS with @import "tailwindcss"; (no tailwind.config.js, no @tailwind base/components/utilities, no PostCSS config with Vite).',
      'Theme values go in CSS with @theme { --color-brand: oklch(...); }; with PostCSS (Next.js) use @tailwindcss/postcss.'
    ]
  },
  next: {
    id: 'next', title: 'Next.js', url: 'https://nextjs.org/docs/app/getting-started/installation', changelog: 'https://nextjs.org/docs/app/guides/upgrading',
    practices: [
      'App Router only: app/layout.tsx, app/page.tsx, nested folders per route; Server Components by default and "use client" only where state or effects are needed.',
      'API endpoints are Route Handlers (app/api/<name>/route.ts exporting GET, POST); mutations can be Server Actions; params and searchParams are Promises (await them); use next/font and next/image.'
    ]
  },
  vue: {
    id: 'vue', title: 'Vue', url: 'https://vuejs.org/guide/quick-start.html', changelog: 'https://github.com/vuejs/core/blob/main/CHANGELOG.md',
    practices: ['Vue 3 with <script setup lang="ts"> and the Composition API, Vue Router for pages, Pinia for shared state (no Vuex, no Options API in new code).']
  },
  svelte: {
    id: 'svelte', title: 'SvelteKit', url: 'https://svelte.dev/docs/kit/creating-a-project', changelog: 'https://svelte.dev/docs/svelte/v5-migration-guide',
    practices: [
      'Scaffold with "npx sv create" (create-svelte is retired); Svelte 5 runes: $state, $derived, $effect, $props; event attributes are onclick, not on:click.',
      'Pages are src/routes/<path>/+page.svelte with data from +page.server.ts load functions and form actions.'
    ]
  },
  astro: {
    id: 'astro', title: 'Astro', url: 'https://docs.astro.build/en/install-and-setup/', changelog: 'https://docs.astro.build/en/upgrade-astro/',
    practices: ['Static pages in src/pages, content collections defined in src/content.config.ts with loaders, interactive islands only where needed with client:* directives.']
  },
  expo: {
    id: 'expo', title: 'Expo and React Native', url: 'https://docs.expo.dev/get-started/create-a-project/', changelog: 'https://expo.dev/changelog',
    practices: [
      'Create with create-expo-app; screens are files in app/ with Expo Router (app/_layout.tsx, app/index.tsx, app/(tabs)/...); the New Architecture is on by default.',
      'Add native packages with "npx expo install <pkg>" so their versions match the SDK; check the project with "npx expo-doctor"; TypeScript strict.',
      'Android APK: EAS Build with an eas.json profile whose android.buildType is "apk" (needs an Expo account), or locally with "npx expo prebuild -p android" then Gradle (needs JDK 17 and the Android SDK).'
    ]
  },
  flutter: {
    id: 'flutter', title: 'Flutter', url: 'https://docs.flutter.dev/get-started/install', changelog: 'https://docs.flutter.dev/release/release-notes',
    practices: ['flutter create, Material 3 widgets, packages added with "flutter pub add", "flutter analyze" and "flutter test" clean before done, "flutter build apk --release" for Android.']
  },
  express: {
    id: 'express', title: 'Express 5', url: 'https://expressjs.com/en/guide/migrating-5.html', changelog: 'https://github.com/expressjs/express/releases',
    practices: ['Express 5: async handlers may throw (rejections reach the error handler), express.json() for bodies, wildcard routes are named (/*splat), no app.del or res.send(status).']
  },
  fastify: {
    id: 'fastify', title: 'Fastify', url: 'https://fastify.dev/docs/latest/Guides/Getting-Started/', changelog: 'https://github.com/fastify/fastify/releases',
    practices: ['Fastify 5 on Node 20+: JSON schemas for body and response, async handlers that return values, plugins for routes, app.inject() in tests.']
  },
  fastapi: {
    id: 'fastapi', title: 'FastAPI', url: 'https://fastapi.tiangolo.com/tutorial/', changelog: 'https://fastapi.tiangolo.com/release-notes/',
    practices: [
      'Install "fastapi[standard]" in a .venv; run with "fastapi dev" (development) and "fastapi run"; Pydantic v2 models (model_config, field_validator).',
      'Startup and shutdown with a lifespan context manager (not on_event); tests with fastapi.testclient.TestClient and pytest.'
    ]
  },
  django: {
    id: 'django', title: 'Django', url: 'https://docs.djangoproject.com/en/stable/intro/tutorial01/', changelog: 'https://docs.djangoproject.com/en/stable/releases/',
    practices: ['django-admin startproject config . in a .venv; one app per feature; makemigrations then migrate; secrets and DEBUG from environment variables; tests with manage.py test.']
  },
  go: {
    id: 'go', title: 'Go', url: 'https://go.dev/doc/', changelog: 'https://go.dev/doc/devel/release',
    practices: ['Go modules; net/http ServeMux patterns with methods and wildcards ("GET /items/{id}", r.PathValue); log/slog; context on every request path; table driven tests with "go test ./...".']
  },
  sqlite: {
    id: 'sqlite', title: 'SQLite', url: 'https://nodejs.org/api/sqlite.html', changelog: 'https://www.sqlite.org/changes.html',
    practices: ['node:sqlite (DatabaseSync, built into Node 22.13 and newer, no native build) or better-sqlite3; numbered SQL migrations in migrations/ applied in a transaction and recorded in a schema_migrations table; parameterized queries only.']
  },
  postgres: {
    id: 'postgres', title: 'PostgreSQL in Docker', url: 'https://hub.docker.com/_/postgres', changelog: 'https://www.postgresql.org/docs/release/',
    practices: ['compose.yaml (no version key) with a pinned postgres image, a named volume and a pg_isready healthcheck; DATABASE_URL from the environment; the pg Pool; numbered SQL migrations.']
  },
  electron: {
    id: 'electron', title: 'Electron', url: 'https://www.electronforge.io/', changelog: 'https://www.electronjs.org/docs/latest/tutorial/security',
    practices: ['Electron Forge (create-electron-app with the vite template); contextIsolation on, nodeIntegration off, sandboxed renderers, a preload that exposes a small API with contextBridge.']
  },
  tauri: {
    id: 'tauri', title: 'Tauri 2', url: 'https://v2.tauri.app/start/create-project/', changelog: 'https://v2.tauri.app/release/',
    practices: ['Tauri 2: permissions in src-tauri/capabilities/*.json, official plugins (@tauri-apps/plugin-*), Rust commands with #[tauri::command] called through invoke from @tauri-apps/api/core.']
  },
  phaser: {
    id: 'phaser', title: 'Phaser', url: 'https://docs.phaser.io/', changelog: 'https://github.com/phaserjs/phaser/releases',
    practices: ['Phaser bundled with Vite: scenes as classes extending Phaser.Scene (preload, create, update), Arcade physics, Scale.FIT with autoCenter, game rules in plain modules that tests can import.']
  },
  three: {
    id: 'three', title: 'Three.js', url: 'https://threejs.org/docs/', changelog: 'https://github.com/mrdoob/three.js/wiki/Migration-Guide',
    practices: ['import from "three" and "three/addons/..." (not examples/jsm); renderer.setAnimationLoop; pixel ratio capped at 2; dispose geometries, materials and textures that are removed.']
  },
  typescript: {
    id: 'typescript', title: 'TypeScript', url: 'https://www.typescriptlang.org/docs/', changelog: 'https://devblogs.microsoft.com/typescript/',
    practices: ['"strict": true; moduleResolution "bundler" for Vite apps; "tsc --noEmit" clean before done.']
  },
  node: {
    id: 'node', title: 'Node.js', url: 'https://nodejs.org/docs/latest/api/', changelog: 'https://nodejs.org/en/blog/release',
    practices: ['ES modules ("type": "module"), the built-in test runner (node --test), fetch, util.parseArgs and process.loadEnvFile instead of extra packages where they do the job.']
  }
};

const KEYWORDS = /\b(install\w*|npm|npx|pnpm|pip|import|config\w*|plugin\w*|setup|set up|breaking|deprecat\w*|removed|migrat\w*|upgrad\w*|replace\w*|instead|now|default|requires?|minimum|new)\b/i;

/**
 * The lines of a docs page that matter for setup and upgrades, up to max characters.
 * @param {string} text
 * @param {number} [max]
 */
export function digest(text, max = 900) {
  const out = [];
  let used = 0;
  for (const raw of String(text || '').split(/\n+/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (line.length < 25 || line.length > 400 || !KEYWORDS.test(line)) continue;
    if (out.includes(line)) continue;
    if (used + line.length > max) break;
    out.push(line);
    used += line.length + 1;
  }
  return out.join('\n');
}

/**
 * Reads the official page of a topic and returns a dated digest with its source.
 * @param {string} id a DOCS key
 * @param {{ fetch?: Function, signal?: AbortSignal, read?: typeof readPage, now?: () => number, changelog?: boolean }} [o]
 * @returns {Promise<{ id: string, title: string, url: string, checkedAt: string, digest: string }>}
 */
export async function readDoc(id, o = {}) {
  const topic = DOCS[id];
  if (!topic) throw Object.assign(new Error(`no docs topic ${id}`), { code: 'not_found' });
  const url = o.changelog && topic.changelog ? topic.changelog : topic.url;
  const page = await (o.read || readPage)(url, { fetch: o.fetch, signal: o.signal, maxChars: 30000 });
  return { id, title: page.title || topic.title, url: page.url || url, checkedAt: new Date(o.now ? o.now() : Date.now()).toISOString(), digest: digest(page.text) };
}

/** The bundled practice lines of some topics, each tagged with the topic. */
export function practicesOf(ids) {
  const out = [];
  for (const id of ids || []) for (const p of DOCS[id]?.practices || []) out.push(p);
  return out;
}
