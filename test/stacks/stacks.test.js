// The stack step (src/stacks/): which recipe a request or an existing project names, toolchain
// detection with install guidance, the official CLI scaffold in the developer terminal with pinned
// versions, the planner notes, and the plug-in commands. Everything with fakes: no network, no CLIs.
import { describe, it, expect } from 'vitest';
import { detectFromText, detectFromFiles, detectStack } from '../../src/stacks/detect.js';
import { RECIPES, RECIPE_IDS, recipeOf, testCommand, verifyCommands, devCommand } from '../../src/stacks/recipes.js';
import { detectToolchain, detectToolchains, installGuide, missingFor, runInstall, TOOLCHAIN_IDS } from '../../src/stacks/toolchains.js';
import { stackStep, recipeNotes } from '../../src/stacks/step.js';
import stacksPlugin from '../../src/stacks/index.js';
import { stackText } from '../../src/stacks/text.js';

/** A runner that answers version probes from a table: { node: 'v22.12.0' } */
function fakeRunner(table) {
  return (cmd) => (table[cmd] ? { code: 0, out: table[cmd] } : null);
}

/** A small in-memory hive: workspace, toolbox and crew chat. */
function fakeHive(initial = {}, { terminal = true, fail = null } = {}) {
  const files = new Map(Object.entries(initial));
  const said = [];
  const ran = [];
  const events = [];
  const live = [];
  const ws = {
    list: () => [...files.keys()].map((p) => ({ path: p })),
    read: (p) => { if (!files.has(p)) throw new Error('missing'); return files.get(p); },
    exists: (p) => files.has(p),
    write: (p, text) => { const before = files.has(p) ? files.get(p) : null; files.set(p, text); return { before, after: text }; }
  };
  const hive = {
    bus: { live: (type, data) => live.push({ type, data }), state: { settings: {} } },
    chat: (from, text, _a, _b, jobId, extra) => said.push({ from, text, jobId, key: extra?.i18n?.key }),
    toolbox: {
      ws,
      devTerminal: () => terminal,
      fileEvent: (p) => events.push(p),
      execute: async (tool, args) => {
        ran.push(args.command);
        if (fail && fail.test(args.command)) return { ok: true, result: 'exit code 1\nnpm ERR! network' };
        if (/^npm init -y$/.test(args.command)) ws.write('package.json', JSON.stringify({ name: 'app', version: '1.0.0', scripts: { test: 'echo none' } }, null, 2));
        return { ok: true, result: 'exit code 0' };
      }
    }
  };
  return { hive, files, said, ran, events, live };
}

const offline = { online: () => false, fetch: async () => { throw new Error('no network in tests'); } };

describe('detect', () => {
  it('names the stack in English and Portuguese, with the more specific one winning', () => {
    expect(detectFromText('make me a Next.js blog with the app router').recipe).toBe('next');
    expect(detectFromText('crie um app em React Native para controlar gastos').recipe).toBe('expo');
    expect(detectFromText('um jogo de plataforma com Phaser').recipe).toBe('phaser');
    expect(detectFromText('uma API em FastAPI com Postgres')).toMatchObject({ recipe: 'fastapi', addons: ['postgres'] });
    expect(detectFromText('a REST api with express and sqlite')).toMatchObject({ recipe: 'express', addons: ['sqlite'] });
    expect(detectFromText('servidor em go para encurtar links').recipe).toBe('go');
    expect(detectFromText('app desktop com Tauri e React').recipe).toBe('tauri');
    expect(detectFromText('full-stack app with React, several pages and login').recipe).toBe('fullstack-node');
    expect(detectFromText('um sistema com banco sqlite').recipe).toBe('fullstack-node');
    expect(detectFromText('script python para renomear arquivos').recipe).toBe('python-script');
  });

  it('does not see a stack in everyday words', () => {
    for (const t of ['let us go to the beach page', 'express your feelings in a poem', 'a landing page for my bakery', 'Astro the dog wants a website']) {
      expect(detectFromText(t).recipe).toBe(null);
    }
  });

  it('an existing project keeps its stack, read from its files', () => {
    const pkg = JSON.stringify({ dependencies: { next: '15.0.0', react: '19.0.0', pg: '8.0.0' } });
    expect(detectFromFiles(['package.json'], () => pkg)).toMatchObject({ recipe: 'next', addons: ['postgres'] });
    expect(detectFromFiles(['pubspec.yaml', 'lib/main.dart'], () => '').recipe).toBe('flutter');
    expect(detectFromFiles(['requirements.txt'], () => 'fastapi==0.1\n').recipe).toBe('fastapi');
    expect(detectFromFiles(['index.html'], () => '').recipe).toBe(null);
    const s = detectStack({ text: 'add a page in vue', files: ['package.json'], read: () => pkg });
    expect(s.recipe.id).toBe('next');
    expect(s.source).toBe('files');
  });
});

describe('recipes', () => {
  it('every recipe is complete: toolchains known, verify commands, guidance, unique ids', () => {
    expect(new Set(RECIPE_IDS).size).toBe(RECIPES.length);
    for (const r of RECIPES) {
      for (const t of r.toolchains) expect(TOOLCHAIN_IDS).toContain(t);
      expect(r.guidance.length).toBeGreaterThan(0);
      expect(Array.isArray(r.docs)).toBe(true);
      if (!r.addon) expect(verifyCommands(r, { platform: 'linux', python: 'python3' }).length).toBeGreaterThan(0);
    }
    for (const id of ['react-vite', 'next', 'vue', 'svelte', 'astro', 'expo', 'flutter', 'express', 'fastify', 'fastapi', 'django', 'go', 'sqlite', 'postgres', 'electron', 'tauri', 'phaser', 'three', 'node-script', 'python-script', 'fullstack-node']) {
      expect(recipeOf(id)).toBeTruthy();
    }
  });

  it('the official CLIs are pinned to the verified version', () => {
    const v = (eco, name) => ({ 'create-vite': '8.2.0', 'create-next-app': '16.1.0', 'create-expo-app': '3.5.0', tailwindcss: '4.1.18', '@tailwindcss/vite': '4.1.18', vitest: '4.0.1' })[name] || 'latest';
    expect(recipeOf('react-vite').scaffold(v)[0]).toBe('npm create vite@8.2.0 . -- --template react-ts --no-interactive');
    expect(recipeOf('next').scaffold(v)[0]).toMatch(/^npx create-next-app@16\.1\.0 \. .*--app/);
    expect(recipeOf('expo').scaffold(v)[0]).toBe('npx create-expo-app@3.5.0 . --yes');
    expect(recipeOf('react-vite').files(v).find((f) => f.path === 'src/index.css').content).toBe('@import "tailwindcss";\n');
  });

  it('Python recipes run through the project .venv on each OS', () => {
    const fa = recipeOf('fastapi');
    expect(testCommand(fa, { platform: 'linux', python: 'python3' })).toBe('.venv/bin/python -m pytest -q');
    expect(testCommand(fa, { platform: 'win32', python: 'python' })).toBe('.venv/Scripts/python.exe -m pytest -q');
    expect(devCommand(fa, { platform: 'linux' })).toBe('.venv/bin/fastapi dev app/main.py');
    expect(testCommand(null)).toBe('');
  });

  it('Expo carries both APK routes and says honestly what each needs', () => {
    const e = recipeOf('expo');
    expect(e.apk.eas.join(' ')).toMatch(/eas-cli.*build -p android/);
    expect(e.apk.local.join(' ')).toMatch(/gradlew assembleRelease/);
    expect(e.honest).toMatch(/JDK 17/);
  });
});

describe('toolchains', () => {
  it('finds versions, checks the minimum and falls back to the next probe', () => {
    const run = fakeRunner({ node: 'v22.12.0', python: 'Python 3.12.1', go: 'go version go1.21 linux/amd64' });
    expect(detectToolchain('node', { runner: run })).toMatchObject({ found: true, version: '22.12.0', ok: true });
    expect(detectToolchain('python', { runner: run })).toMatchObject({ found: true, command: 'python', version: '3.12.1' });
    expect(detectToolchain('go', { runner: run })).toMatchObject({ found: true, version: '1.21.0', ok: false, min: '1.22.0' });
    expect(detectToolchain('flutter', { runner: run }).found).toBe(false);
    expect(detectToolchain('android', { runner: run, env: { ANDROID_HOME: '/sdk' }, exists: () => true }).found).toBe(true);
    expect(detectToolchains(['node', 'nope'], { runner: run })).toHaveLength(1);
    expect(() => detectToolchain('nope')).toThrow();
  });

  it('one click only with winget or brew; Linux shows a command to copy', () => {
    expect(installGuide('node', 'win32')).toMatchObject({ oneClick: true, manager: 'winget', command: 'winget install -e --id OpenJS.NodeJS.LTS' });
    expect(installGuide('docker', 'darwin')).toMatchObject({ oneClick: true, manager: 'brew' });
    expect(installGuide('python', 'linux')).toMatchObject({ oneClick: false, manager: null });
    expect(installGuide('python', 'linux').note).toMatch(/password/);
    expect(installGuide('rust', 'darwin').oneClick).toBe(true);
    const m = missingFor(recipeOf('tauri'), [{ id: 'node', found: true, ok: true }], 'win32');
    expect(m.map((x) => x.id)).toEqual(['rust']);
    expect(m[0].guide.url).toMatch(/rust-lang/);
  });

  it('runs a one-click install without a shell and refuses the rest', async () => {
    const calls = [];
    const spawnFn = (cmd, args) => {
      calls.push([cmd, ...args]);
      const handlers = {};
      const child = { stdout: { on: (e, f) => f('installing\n') }, stderr: { on: () => {} }, on: (e, f) => { handlers[e] = f; if (e === 'close') setTimeout(() => f(0), 0); }, kill: () => {} };
      return child;
    };
    const out = [];
    const r = await runInstall('node', { platform: 'win32', spawnFn, onOutput: (t) => out.push(t) });
    expect(r).toEqual({ exitCode: 0, command: 'winget install -e --id OpenJS.NodeJS.LTS' });
    expect(calls[0]).toEqual(['winget', 'install', '-e', '--id', 'OpenJS.NodeJS.LTS']);
    expect(out.join('')).toMatch(/installing/);
    await expect(runInstall('node', { platform: 'linux', spawnFn })).rejects.toMatchObject({ code: 'unsupported' });
  });
});

describe('stack step', () => {
  const nodeOnly = () => [{ id: 'node', label: 'Node.js', found: true, ok: true, version: '22.12.0' }];

  it('returns null when the request names no stack', async () => {
    const { hive } = fakeHive();
    const r = await stackStep({ hive, toolchains: nodeOnly, ...offline }, { job: { id: 'j', request: 'a page for my bakery' }, run: {}, files: [] });
    expect(r).toBe(null);
  });

  it('a new React project: research, the pinned official CLI in the terminal, the recipe files and notes', async () => {
    const { hive, ran, files, said } = fakeHive();
    const run = {};
    const r = await stackStep({ hive, toolchains: nodeOnly, ...offline }, { job: { id: 'j1', request: 'build a todo app in React', lang: 'en' }, run, files: [] });
    expect(r).toMatchObject({ recipe: 'react-vite', replaces: true, missing: [] });
    expect(ran[0]).toMatch(/^npm create vite@\d+\.\d+\.\d+ \. -- --template react-ts --no-interactive$/);
    expect(ran.some((c) => /^npm install -D tailwindcss@\d/.test(c))).toBe(true);
    expect(files.get('src/index.css')).toBe('@import "tailwindcss";\n');
    expect(r.notes.join('\n')).toMatch(/just created with the official create-vite/);
    expect(r.notes.join('\n')).toMatch(/npm run build/);
    expect(run.stack).toMatchObject({ recipe: 'react-vite', test: 'npm test', verify: ['npm run build'] });
    expect(said.map((s) => s.key)).toContain('stacks.say.picked');
    expect(said.map((s) => s.key)).toContain('stacks.say.researchedOffline');
  });

  it('a CLI that fails is said plainly and the crew writes the files by hand', async () => {
    const { hive, said } = fakeHive({}, { fail: /create-next-app/ });
    const r = await stackStep({ hive, toolchains: nodeOnly, ...offline }, { job: { id: 'j2', request: 'a Next.js shop' }, run: {}, files: [] });
    expect(said.find((s) => s.key === 'stacks.say.cliFailed').text).toMatch(/create-next-app/);
    expect(r.notes.join('\n')).toMatch(/create the project files by hand/);
  });

  it('a missing toolchain is reported with guidance and its commands are not run', async () => {
    const { hive, ran, said } = fakeHive();
    const tc = () => [{ id: 'python', found: false, ok: false }];
    const r = await stackStep({ hive, toolchains: tc, platform: 'linux', ...offline }, { job: { id: 'j3', request: 'uma API em FastAPI' }, run: {}, files: [] });
    expect(r.missing).toEqual(['python']);
    expect(ran).toEqual([]);
    expect(said.find((s) => s.key === 'stacks.say.missing').text).toMatch(/python\.org/);
    expect(r.notes.join('\n')).toMatch(/Python is not available on this computer/);
  });

  it('the Express recipe merges its scripts into the package.json made by npm init', async () => {
    const { hive, files } = fakeHive();
    await stackStep({ hive, toolchains: nodeOnly, ...offline }, { job: { id: 'j4', request: 'an express api for notes' }, run: {}, files: [] });
    const pkg = JSON.parse(files.get('package.json'));
    expect(pkg.type).toBe('module');
    expect(pkg.scripts.test).toBe('node --test');
    expect(files.get('src/app.js')).toMatch(/createApp/);
  });

  it('an existing project keeps its versions; older majors are reported, not changed', async () => {
    const pkg = JSON.stringify({ dependencies: { react: '^17.0.2' } }, null, 2);
    const { hive, files, said, ran } = fakeHive({ 'package.json': pkg });
    const r = await stackStep({ hive, toolchains: nodeOnly, ...offline }, { job: { id: 'j5', request: 'add a settings page' }, run: {}, files: ['package.json'] });
    expect(r.recipe).toBe('react-vite');
    expect(ran).toEqual([]);
    expect(files.get('package.json')).toBe(pkg);
    expect(said.find((s) => s.key === 'stacks.say.outdated').text).toMatch(/react \^17\.0\.2 \(now \d+/);
    expect(r.notes.join('\n')).toMatch(/already exists/);
  });

  it('notes list the commands, the tests rule and the missing tools', () => {
    const lines = recipeNotes([recipeOf('go')], { ctx: { platform: 'linux', python: 'python3' }, research: { found: [] }, docs: [], missing: [] });
    expect(lines.join('\n')).toMatch(/go vet/);
    expect(lines.join('\n')).toMatch(/Write tests for each module/);
  });
});

describe('plug-in', () => {
  it('registers its commands and the crew hook, and removes the hook on close', async () => {
    const cmds = {};
    const { hive } = fakeHive();
    const p = stacksPlugin({ bus: hive.bus, hive, server: { command: (n, f) => { cmds[n] = f; } }, config: {}, toolRunner: fakeRunner({ node: 'v22.12.0' }), platform: 'win32', ...offline });
    expect(typeof hive.stackStep).toBe('function');
    expect(Object.keys(cmds).sort()).toEqual(['research.cache', 'research.clear', 'research.lookup', 'stacks.detect', 'stacks.install', 'stacks.recipes', 'stacks.starter', 'stacks.starters', 'stacks.toolchains']);
    expect((await cmds['stacks.recipes']()).recipes.length).toBe(RECIPES.length);
    expect(await cmds['stacks.detect']({ text: 'a svelte site' })).toMatchObject({ recipe: 'svelte', source: 'words' });
    const t = await cmds['stacks.toolchains']({ ids: ['node', 'go'] });
    expect(t.toolchains.find((x) => x.id === 'node')).toMatchObject({ found: true, guide: { oneClick: true } });
    expect(t.toolchains.find((x) => x.id === 'go').found).toBe(false);
    await expect(cmds['stacks.install']({ id: 'nope' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(cmds['research.lookup']({})).rejects.toMatchObject({ code: 'bad_request' });
    expect(await cmds['research.clear']()).toEqual({ cleared: true });
    p.close();
    expect(hive.stackStep).toBe(null);
  });

  it('strings come from the stacks parts file, with the English text as the last fallback', () => {
    expect(stackText('en', 'stacks.test.none', { x: 'ok' }, 'Fallback {x}')).toBe('Fallback ok');
    expect(stackText('pt-BR', 'stacks.say.picked', { label: 'Go' }, 'Stack: {label}.')).toMatch(/Go/);
  });
});
