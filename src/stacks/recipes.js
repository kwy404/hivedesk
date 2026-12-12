// Stack recipes: how the crew starts and checks a project in each stack the person may ask for. A recipe
// names the toolchains it needs, the packages whose current versions the research step verifies and
// pins (src/research/), the official CLI that scaffolds it (run in the developer terminal, with the CLI
// version pinned too), the commands that install, build, test and prove it compiles, and the rules of the
// current docs. Add-ons (databases) join a main recipe.

/**
 * @typedef {{ ecosystem: 'npm'|'pypi'|'pub'|'go'|'docker'|'runtime', name: string, dev?: boolean }} Pkg
 * @typedef {{ platform: string, python: string }} Ctx
 * @typedef {{
 *   id: string, label: string, category: 'web'|'mobile'|'backend'|'database'|'desktop'|'game'|'script'|'fullstack',
 *   domain: string, addon?: boolean, toolchains: string[], packages: Pkg[], docs: string[],
 *   scaffold?: (v: (eco: string, name: string) => string, ctx: Ctx) => string[],
 *   files?: (v: (eco: string, name: string) => string, ctx: Ctx) => Array<{ path: string, content: string, replace?: boolean }>,
 *   scripts?: Record<string, string>,
 *   install?: string, build?: string, test?: string, dev?: string, verify: string[] | ((ctx: Ctx) => string[]),
 *   apk?: { eas: string[], local: string[] }, guidance: string[], honest?: string, cli?: string
 * }} Recipe
 */

const npm = (name, dev = false) => ({ ecosystem: 'npm', name, ...(dev ? { dev } : {}) });
const pypi = (name) => ({ ecosystem: 'pypi', name });

/** The program inside the project's .venv. */
export function venv(ctx, prog) {
  return ctx.platform === 'win32' ? `.venv/Scripts/${prog}.exe` : `.venv/bin/${prog}`;
}

const VITE_REACT_CONFIG = `import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
})
`;

const SQLITE_DB = `// The database: node:sqlite (built into Node 22.13 and newer) and numbered SQL migrations.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(file = process.env.DATABASE_FILE || 'data.db') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

/** Applies the migrations/NNN_name.sql files that did not run yet, each in a transaction. */
export function migrate(db, dir = path.join(process.cwd(), 'migrations')) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT id FROM schema_migrations').all().map((r) => r.id));
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\\d+_.+\\.sql$/.test(f)).sort() : [];
  const applied = [];
  for (const f of files) {
    if (done.has(f)) continue;
    db.exec('BEGIN');
    try {
      db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(f, new Date().toISOString());
      db.exec('COMMIT');
      applied.push(f);
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(\`migration \${f} failed: \${err.message}\`);
    }
  }
  return applied;
}
`;

/** @type {Recipe[]} */
export const RECIPES = [
  {
    id: 'react-vite', label: 'React + Vite + Tailwind CSS', category: 'web', domain: 'web', cli: 'create-vite',
    toolchains: ['node'], packages: [npm('create-vite'), npm('react'), npm('react-dom'), npm('vite', true), npm('tailwindcss', true), npm('@tailwindcss/vite', true), npm('vitest', true), npm('typescript', true)],
    docs: ['react', 'vite', 'tailwind', 'typescript'],
    scaffold: (v) => [
      `npm create vite@${v('npm', 'create-vite')} . -- --template react-ts --no-interactive`,
      'npm install',
      `npm install -D tailwindcss@${v('npm', 'tailwindcss')} @tailwindcss/vite@${v('npm', '@tailwindcss/vite')} vitest@${v('npm', 'vitest')}`
    ],
    files: () => [{ path: 'vite.config.ts', content: VITE_REACT_CONFIG, replace: true }, { path: 'src/index.css', content: '@import "tailwindcss";\n', replace: true }],
    scripts: { test: 'vitest run --passWithNoTests' },
    install: 'npm install', build: 'npm run build', test: 'npm test', dev: 'npm run dev', verify: ['npm run build'],
    guidance: ['Components in src/components/, pages in src/pages/ with react-router when there is more than one page, logic in plain modules with vitest tests next to them.']
  },
  {
    id: 'next', label: 'Next.js (App Router) + Tailwind CSS', category: 'web', domain: 'web', cli: 'create-next-app',
    toolchains: ['node'], packages: [npm('create-next-app'), npm('next'), npm('react'), npm('react-dom'), npm('tailwindcss', true), npm('typescript', true)],
    docs: ['next', 'react', 'tailwind', 'typescript'],
    scaffold: (v) => [`npx create-next-app@${v('npm', 'create-next-app')} . --ts --tailwind --eslint --app --src-dir --import-alias @/* --use-npm --yes`],
    install: 'npm install', build: 'npm run build', test: 'npm run lint', dev: 'npm run dev', verify: ['npm run build'],
    guidance: ['Routes are folders in src/app/ (page.tsx, layout.tsx), API endpoints are src/app/api/<name>/route.ts, shared code in src/lib/.']
  },
  {
    id: 'vue', label: 'Vue 3 + Vite', category: 'web', domain: 'web', cli: 'create-vue',
    toolchains: ['node'], packages: [npm('create-vue'), npm('vue'), npm('vue-router'), npm('pinia'), npm('vite', true), npm('vitest', true)],
    docs: ['vue', 'vite', 'typescript'],
    scaffold: (v) => [`npm create vue@${v('npm', 'create-vue')} . -- --ts --router --pinia --vitest --eslint`, 'npm install'],
    install: 'npm install', build: 'npm run build', test: 'npm run test:unit -- --run', dev: 'npm run dev', verify: ['npm run build'],
    guidance: ['Views in src/views/, components in src/components/, stores in src/stores/ (Pinia), routes in src/router/index.ts.']
  },
  {
    id: 'svelte', label: 'SvelteKit', category: 'web', domain: 'web', cli: 'sv',
    toolchains: ['node'], packages: [npm('sv'), npm('svelte'), npm('@sveltejs/kit'), npm('vite', true)],
    docs: ['svelte', 'vite', 'typescript'],
    scaffold: (v) => [`npx sv@${v('npm', 'sv')} create . --template minimal --types ts --no-add-ons --install npm`],
    install: 'npm install', build: 'npm run build', test: 'npm run check', dev: 'npm run dev', verify: ['npm run check', 'npm run build'],
    guidance: ['Pages in src/routes/, shared code in src/lib/ (imported as $lib), server only code in +page.server.ts or src/lib/server/.']
  },
  {
    id: 'astro', label: 'Astro', category: 'web', domain: 'web', cli: 'create-astro',
    toolchains: ['node'], packages: [npm('create-astro'), npm('astro')],
    docs: ['astro', 'typescript'],
    scaffold: (v) => [`npm create astro@${v('npm', 'create-astro')} . -- --template minimal --install --no-git --yes --skip-houston`],
    install: 'npm install', build: 'npm run build', test: 'npx astro check', dev: 'npm run dev', verify: ['npm run build'],
    guidance: ['Pages in src/pages/, layouts in src/layouts/, components in src/components/, content in src/content/ with collections.']
  },
  {
    id: 'expo', label: 'React Native with Expo', category: 'mobile', domain: 'mobile', cli: 'create-expo-app',
    toolchains: ['node'], packages: [npm('create-expo-app'), npm('expo'), npm('react-native'), npm('expo-router'), npm('eas-cli'), npm('typescript', true)],
    docs: ['expo', 'react', 'typescript'],
    scaffold: (v) => [`npx create-expo-app@${v('npm', 'create-expo-app')} . --yes`],
    install: 'npm install', build: 'npx expo export --platform android', test: 'npx tsc --noEmit', dev: 'npx expo start',
    verify: ['npx tsc --noEmit', 'npx expo export --platform android'],
    apk: {
      eas: ['npx eas-cli@latest login', 'npx eas-cli@latest build -p android --profile preview'],
      local: ['npx expo prebuild -p android', 'cd android && ./gradlew assembleRelease']
    },
    files: () => [{ path: 'eas.json', content: `${JSON.stringify({ cli: { appVersionSource: 'remote' }, build: { preview: { distribution: 'internal', android: { buildType: 'apk' } }, production: {} } }, null, 2)}\n` }],
    guidance: ['Screens are files in app/ (Expo Router), shared components in components/, logic in plain TypeScript modules; add native modules only with "npx expo install".'],
    honest: 'An APK needs either an Expo account for EAS Build (the build runs on Expo servers) or JDK 17 and the Android SDK on this computer for the local Gradle build.'
  },
  {
    id: 'flutter', label: 'Flutter', category: 'mobile', domain: 'mobile', cli: 'flutter',
    toolchains: ['flutter'], packages: [{ ecosystem: 'pub', name: 'provider' }, { ecosystem: 'pub', name: 'http' }], docs: ['flutter'],
    scaffold: () => ['flutter create --org com.example --project-name app .'],
    install: 'flutter pub get', build: 'flutter build apk --release', test: 'flutter test', dev: 'flutter run', verify: ['flutter analyze', 'flutter test'],
    apk: { eas: [], local: ['flutter build apk --release'] },
    guidance: ['Screens in lib/screens/, widgets in lib/widgets/, state with provider (or the person\'s choice), tests in test/.'],
    honest: 'Flutter projects are built only when the Flutter SDK is installed here; Android builds also need the Android SDK.'
  },
  {
    id: 'express', label: 'Node API with Express', category: 'backend', domain: 'backend',
    toolchains: ['node'], packages: [npm('express')], docs: ['express', 'node'],
    scaffold: (v) => ['npm init -y', `npm install express@${v('npm', 'express')}`],
    files: () => [
      { path: 'src/app.js', content: "import express from 'express';\n\nexport function createApp() {\n  const app = express();\n  app.use(express.json({ limit: '1mb' }));\n  app.get('/api/health', (req, res) => res.json({ ok: true }));\n  app.use((req, res) => res.status(404).json({ error: 'not found' }));\n  return app;\n}\n" },
      { path: 'src/server.js', content: "import { createApp } from './app.js';\n\nconst port = Number(process.env.PORT) || 3000;\ncreateApp().listen(port, () => console.log(`listening on http://localhost:${port}`));\n" },
      { path: 'test/app.test.js', content: "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { createApp } from '../src/app.js';\n\ntest('health answers ok', async () => {\n  const server = createApp().listen(0);\n  const { port } = server.address();\n  const res = await fetch(`http://localhost:${port}/api/health`);\n  assert.deepEqual(await res.json(), { ok: true });\n  server.close();\n});\n" }
    ],
    scripts: { start: 'node src/server.js', dev: 'node --watch src/server.js', test: 'node --test' }, module: true,
    install: 'npm install', test: 'npm test', dev: 'npm run dev', verify: ['npm test'],
    guidance: ['src/app.js builds the app (testable without a port), src/server.js listens, routes per resource in src/routes/, tests in test/ with node:test and fetch.']
  },
  {
    id: 'fastify', label: 'Node API with Fastify', category: 'backend', domain: 'backend',
    toolchains: ['node'], packages: [npm('fastify')], docs: ['fastify', 'node'],
    scaffold: (v) => ['npm init -y', `npm install fastify@${v('npm', 'fastify')}`],
    files: () => [
      { path: 'src/app.js', content: "import Fastify from 'fastify';\n\nexport function buildApp(opts = {}) {\n  const app = Fastify(opts);\n  app.get('/api/health', async () => ({ ok: true }));\n  return app;\n}\n" },
      { path: 'src/server.js', content: "import { buildApp } from './app.js';\n\nconst app = buildApp({ logger: true });\nawait app.listen({ port: Number(process.env.PORT) || 3000, host: '0.0.0.0' });\n" },
      { path: 'test/app.test.js', content: "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { buildApp } from '../src/app.js';\n\ntest('health answers ok', async () => {\n  const app = buildApp();\n  const res = await app.inject({ method: 'GET', url: '/api/health' });\n  assert.equal(res.statusCode, 200);\n  assert.deepEqual(res.json(), { ok: true });\n});\n" }
    ],
    scripts: { start: 'node src/server.js', dev: 'node --watch src/server.js', test: 'node --test' }, module: true,
    install: 'npm install', test: 'npm test', dev: 'npm run dev', verify: ['npm test'],
    guidance: ['src/app.js builds the app, routes as plugins in src/routes/, JSON schemas for every body and response, tests with app.inject().']
  },
  {
    id: 'fastapi', label: 'Python API with FastAPI', category: 'backend', domain: 'backend',
    toolchains: ['python'], packages: [pypi('fastapi'), pypi('uvicorn'), pypi('pydantic'), pypi('httpx'), pypi('pytest')], docs: ['fastapi'],
    scaffold: (v, ctx) => [`${ctx.python} -m venv .venv`, `${venv(ctx, 'pip')} install fastapi[standard]==${v('pypi', 'fastapi')} pytest==${v('pypi', 'pytest')}`],
    files: (v) => [
      { path: 'requirements.txt', content: `fastapi[standard]==${v('pypi', 'fastapi')}\npytest==${v('pypi', 'pytest')}\n` },
      { path: 'app/__init__.py', content: '' },
      { path: 'app/main.py', content: 'from fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get("/api/health")\ndef health() -> dict:\n    return {"ok": True}\n' },
      { path: 'tests/__init__.py', content: '' },
      { path: 'tests/test_main.py', content: 'from fastapi.testclient import TestClient\n\nfrom app.main import app\n\nclient = TestClient(app)\n\n\ndef test_health():\n    response = client.get("/api/health")\n    assert response.status_code == 200\n    assert response.json() == {"ok": True}\n' }
    ],
    install: '', test: '', dev: '', verify: (ctx) => [`${venv(ctx, 'python')} -m pytest -q`],
    testCmd: (ctx) => `${venv(ctx, 'python')} -m pytest -q`, devCmd: (ctx) => `${venv(ctx, 'fastapi')} dev app/main.py`,
    guidance: ['app/main.py creates the app, routers per resource in app/routers/, Pydantic models in app/models.py, tests in tests/ with TestClient; requirements.txt keeps the pinned versions.']
  },
  {
    id: 'django', label: 'Python web app with Django', category: 'backend', domain: 'backend',
    toolchains: ['python'], packages: [pypi('django'), pypi('pytest')], docs: ['django'],
    scaffold: (v, ctx) => [`${ctx.python} -m venv .venv`, `${venv(ctx, 'pip')} install django==${v('pypi', 'django')}`, `${venv(ctx, 'django-admin')} startproject config .`],
    files: (v) => [{ path: 'requirements.txt', content: `django==${v('pypi', 'django')}\n` }],
    install: '', test: '', dev: '', verify: (ctx) => [`${venv(ctx, 'python')} manage.py check`, `${venv(ctx, 'python')} manage.py test`],
    testCmd: (ctx) => `${venv(ctx, 'python')} manage.py test`, devCmd: (ctx) => `${venv(ctx, 'python')} manage.py runserver`,
    guidance: ['One app per feature (python manage.py startapp <name>), models with migrations (makemigrations, migrate), templates per app, tests in each app\'s tests.py.']
  },
  {
    id: 'go', label: 'Go service', category: 'backend', domain: 'backend',
    toolchains: ['go'], packages: [{ ecosystem: 'runtime', name: 'go' }], docs: ['go'],
    scaffold: () => ['go mod init example.com/app'],
    files: () => [
      { path: 'main.go', content: 'package main\n\nimport (\n\t"encoding/json"\n\t"log/slog"\n\t"net/http"\n\t"os"\n)\n\nfunc newMux() *http.ServeMux {\n\tmux := http.NewServeMux()\n\tmux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {\n\t\tw.Header().Set("Content-Type", "application/json")\n\t\tjson.NewEncoder(w).Encode(map[string]bool{"ok": true})\n\t})\n\treturn mux\n}\n\nfunc main() {\n\tport := os.Getenv("PORT")\n\tif port == "" {\n\t\tport = "8080"\n\t}\n\tslog.Info("listening", "port", port)\n\tif err := http.ListenAndServe(":"+port, newMux()); err != nil {\n\t\tslog.Error("server stopped", "err", err)\n\t\tos.Exit(1)\n\t}\n}\n' },
      { path: 'main_test.go', content: 'package main\n\nimport (\n\t"net/http"\n\t"net/http/httptest"\n\t"testing"\n)\n\nfunc TestHealth(t *testing.T) {\n\trec := httptest.NewRecorder()\n\tnewMux().ServeHTTP(rec, httptest.NewRequest("GET", "/api/health", nil))\n\tif rec.Code != http.StatusOK {\n\t\tt.Fatalf("status %d", rec.Code)\n\t}\n}\n' }
    ],
    install: 'go mod tidy', build: 'go build ./...', test: 'go test ./...', dev: 'go run .', verify: ['go vet ./...', 'go test ./...'],
    guidance: ['Handlers in internal/http/, storage in internal/store/, main.go wires them; table driven tests next to the code.']
  },
  {
    id: 'sqlite', label: 'SQLite with migrations', category: 'database', domain: 'backend', addon: true,
    toolchains: ['node'], packages: [], docs: ['sqlite'],
    files: () => [{ path: 'src/db.js', content: SQLITE_DB }, { path: 'migrations/001_init.sql', content: '-- First migration: write the tables of the app here.\nCREATE TABLE IF NOT EXISTS app_info (key TEXT PRIMARY KEY, value TEXT NOT NULL);\n' }],
    verify: [],
    guidance: ['Every schema change is a new numbered file in migrations/ (never edit an applied one); src/db.js applies them at start; tests use a fresh in-memory database (":memory:").']
  },
  {
    id: 'postgres', label: 'PostgreSQL in Docker with migrations', category: 'database', domain: 'backend', addon: true,
    toolchains: ['docker'], packages: [{ ecosystem: 'docker', name: 'postgres' }, npm('pg')], docs: ['postgres'],
    scaffold: (v) => [`npm install pg@${v('npm', 'pg')}`],
    files: (v) => [
      { path: 'compose.yaml', content: `services:\n  db:\n    image: postgres:${v('docker', 'postgres')}-alpine\n    environment:\n      POSTGRES_USER: app\n      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:-app}\n      POSTGRES_DB: app\n    ports:\n      - "5432:5432"\n    volumes:\n      - pgdata:/var/lib/postgresql/data\n    healthcheck:\n      test: ["CMD-SHELL", "pg_isready -U app"]\n      interval: 5s\n      retries: 10\nvolumes:\n  pgdata:\n` },
      { path: '.env.example', content: 'DATABASE_URL=postgres://app:app@localhost:5432/app\n' },
      { path: 'migrations/001_init.sql', content: '-- First migration: write the tables of the app here.\nCREATE TABLE IF NOT EXISTS app_info (key TEXT PRIMARY KEY, value TEXT NOT NULL);\n' }
    ],
    dev: 'docker compose up -d', verify: [],
    guidance: ['Start the database with "docker compose up -d"; the app reads DATABASE_URL; migrations are numbered SQL files applied in a transaction and recorded in schema_migrations.'],
    honest: 'Postgres runs in Docker: Docker Desktop (or the Docker engine) must be installed and running on this computer.'
  },
  {
    id: 'electron', label: 'Desktop app with Electron', category: 'desktop', domain: 'desktop', cli: 'create-electron-app',
    toolchains: ['node'], packages: [npm('create-electron-app'), npm('electron', true)], docs: ['electron'],
    scaffold: (v) => [`npx create-electron-app@${v('npm', 'create-electron-app')} . --template=vite`],
    install: 'npm install', build: 'npm run package', test: 'npm run lint', dev: 'npm start', verify: ['npm run package'],
    guidance: ['Main process in src/main.js, preload in src/preload.js (contextBridge only), renderer in src/renderer.js and index.html; installers with "npm run make".'],
    honest: 'Electron downloads its own runtime (about 100 MB) on install; signed installers need a certificate per OS.'
  },
  {
    id: 'tauri', label: 'Desktop app with Tauri', category: 'desktop', domain: 'desktop', cli: 'create-tauri-app',
    toolchains: ['node', 'rust'], packages: [npm('create-tauri-app'), npm('@tauri-apps/cli', true), npm('@tauri-apps/api')], docs: ['tauri', 'react', 'vite'],
    scaffold: (v) => [`npm create tauri-app@${v('npm', 'create-tauri-app')} . -- --template react-ts --manager npm --yes`, 'npm install'],
    install: 'npm install', build: 'npm run tauri build', test: 'cargo check --manifest-path src-tauri/Cargo.toml', dev: 'npm run tauri dev', verify: ['npm run build', 'cargo check --manifest-path src-tauri/Cargo.toml'],
    guidance: ['The web UI in src/ (React + Vite), the Rust side in src-tauri/src/lib.rs with commands, permissions in src-tauri/capabilities/.'],
    honest: 'Tauri needs Rust (rustup) and the system WebView build tools of this OS (on Linux, webkit2gtk development packages).'
  },
  {
    id: 'phaser', label: 'Game with Phaser', category: 'game', domain: 'game', cli: 'create-vite',
    toolchains: ['node'], packages: [npm('create-vite'), npm('phaser'), npm('vite', true), npm('vitest', true)], docs: ['phaser', 'vite'],
    scaffold: (v) => [`npm create vite@${v('npm', 'create-vite')} . -- --template vanilla-ts --no-interactive`, 'npm install', `npm install phaser@${v('npm', 'phaser')}`, `npm install -D vitest@${v('npm', 'vitest')}`],
    scripts: { test: 'vitest run --passWithNoTests' },
    install: 'npm install', build: 'npm run build', test: 'npm test', dev: 'npm run dev', verify: ['npm run build'],
    guidance: ['src/main.ts creates the Phaser.Game, one file per scene in src/scenes/, rules (score, levels, collisions you can compute) in src/logic/ with vitest tests.'],
    honest: 'Phaser\'s own project creator asks questions on screen, so the crew starts from the official Vite template and adds Phaser.'
  },
  {
    id: 'three', label: '3D with Three.js', category: 'game', domain: 'game', cli: 'create-vite',
    toolchains: ['node'], packages: [npm('create-vite'), npm('three'), npm('@types/three', true), npm('vite', true)], docs: ['three', 'vite'],
    scaffold: (v) => [`npm create vite@${v('npm', 'create-vite')} . -- --template vanilla-ts --no-interactive`, 'npm install', `npm install three@${v('npm', 'three')}`, `npm install -D @types/three@${v('npm', '@types/three')}`],
    install: 'npm install', build: 'npm run build', test: 'npx tsc --noEmit', dev: 'npm run dev', verify: ['npm run build'],
    guidance: ['src/main.ts sets up renderer, scene and camera; objects in src/objects/; resize handling and setAnimationLoop; dispose what is removed.']
  },
  {
    id: 'node-script', label: 'Node.js script or automation', category: 'script', domain: 'cli',
    toolchains: ['node'], packages: [], docs: ['node'],
    scaffold: () => ['npm init -y'],
    scripts: { start: 'node src/index.js', test: 'node --test' }, module: true,
    test: 'npm test', verify: ['npm test'],
    guidance: ['src/index.js reads arguments with util.parseArgs, the work is in src/lib.js as pure functions, tests in test/ with node:test.']
  },
  {
    id: 'python-script', label: 'Python script or automation', category: 'script', domain: 'data',
    toolchains: ['python'], packages: [pypi('pytest')], docs: [],
    scaffold: (v, ctx) => [`${ctx.python} -m venv .venv`, `${venv(ctx, 'pip')} install pytest==${v('pypi', 'pytest')}`],
    files: (v) => [{ path: 'requirements.txt', content: `pytest==${v('pypi', 'pytest')}\n` }],
    verify: (ctx) => [`${venv(ctx, 'python')} -m pytest -q`], testCmd: (ctx) => `${venv(ctx, 'python')} -m pytest -q`,
    guidance: ['main.py with argparse and a main() function, the work in functions of a module, tests in tests/ with pytest, dependencies pinned in requirements.txt.']
  },
  {
    // The owner's full-stack framework, used when the request names it (src/stacks/owner.js offers it beside
    // Next.js). create-raiko wants a new folder with a plain name, so the app lives in app/.
    id: 'raiko', label: 'Raiko.js full-stack TypeScript app', category: 'fullstack', domain: 'backend', cli: 'create-raiko',
    toolchains: ['node'], packages: [npm('create-raiko'), npm('raiko.js')], docs: ['node', 'typescript'],
    scaffold: (v) => [`npx --yes create-raiko@${v('npm', 'create-raiko')} app --yes --no-git --pm npm`],
    install: 'npm --prefix app install', build: 'npm --prefix app run build', test: 'npm --prefix app run build', dev: 'npm --prefix app run dev', verify: ['npm --prefix app run build'],
    guidance: [
      'The Raiko.js app is in app/: pages are folders in app/app/ (page.tsx, async server components), API routes are typed with t.Object schemas and get docs at /docs, the database and auth come from the choices create-raiko wrote.',
      'Run commands with --prefix app (npm --prefix app run dev serves http://localhost:3000); keep secrets in app/.env, never in code.'
    ]
  },
  {
    id: 'fullstack-node', label: 'Full-stack web app (Node API, SQLite, several pages)', category: 'fullstack', domain: 'backend',
    toolchains: ['node'], packages: [], docs: ['node', 'sqlite'],
    scaffold: () => ['npm init -y'],
    files: () => [{ path: 'src/db.js', content: SQLITE_DB }, { path: 'migrations/001_init.sql', content: '-- First migration: write the tables of the app here.\nCREATE TABLE IF NOT EXISTS app_info (key TEXT PRIMARY KEY, value TEXT NOT NULL);\n' }],
    scripts: { start: 'node src/server.js', dev: 'node --watch src/server.js', test: 'node --test' }, module: true,
    test: 'npm test', dev: 'npm run dev', verify: ['npm test'],
    guidance: [
      'src/server.js serves the API under /api/ (node:http, JSON in and out) and the pages from public/ (one HTML file per page, shared public/app.js and public/styles.css).',
      'src/db.js with migrations in migrations/; route handlers in src/routes/ as plain functions; tests in test/ start the server on port 0 and call it with fetch.'
    ]
  }
];

export const RECIPE_IDS = Object.freeze(RECIPES.map((r) => r.id));

/** @returns {Recipe | null} */
export function recipeOf(id) {
  return RECIPES.find((r) => r.id === id) || null;
}

/** The test command of a recipe for this computer (Python recipes use the .venv). */
export function testCommand(recipe, ctx) {
  if (!recipe) return '';
  if (typeof recipe.testCmd === 'function') return recipe.testCmd(ctx);
  return recipe.test || '';
}

export function devCommand(recipe, ctx) {
  if (!recipe) return '';
  if (typeof recipe.devCmd === 'function') return recipe.devCmd(ctx);
  return recipe.dev || '';
}

export function verifyCommands(recipe, ctx) {
  if (!recipe) return [];
  return typeof recipe.verify === 'function' ? recipe.verify(ctx) : [...(recipe.verify || [])];
}
