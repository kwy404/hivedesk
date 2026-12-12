// Smoke stage "devvite": Dev mode builds a Vite + Tailwind CSS project the way the coding agent does, in the
// terminal of the PACKAGED app (code.exec: the commands run in the project folder, sandboxed to it, with the
// output streamed live as code.event frames). A second engine runs on a scripted model; the point is the engine
// (terminal, checks, the fix loop, git, preview), not the words of a model:
//   1. scaffold with the official CLI (create-vite, vanilla template, versions pinned), npm install, and Tailwind
//      CSS v4 with its Vite plugin; the page uses Tailwind classes;
//   2. npm run build passes; then an error is injected (an import of a file that does not exist) and the build
//      fails;
//   3. the agent's fix loop: code.act runs the project check (npm run build), the build error reaches the model,
//      the fix is written, the check runs again and passes;
//   4. commit automatico commits the passing fix with a generated message;
//   5. the preview of that engine serves the built page (dist), and in Chrome the heading is styled by the
//      generated Tailwind CSS (computed color and size are the Tailwind values, not the browser defaults).
// Needs the npm registry: skipped (with the reason) only when this runner cannot reach it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tools, openPage, collect } from '../lib/stage.mjs';
import { startScriptedModel, startSecondEngine, systemOf, act } from '../lib/scripted.mjs';

const V = { createVite: '9.4.0', tailwind: '4.3.5' };
const git = (dir, ...args) => spawnSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@hivedesk.local', ...args], { cwd: dir, encoding: 'utf8' });

const PAGE = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Padaria Bella</title>
  </head>
  <body class="bg-amber-50">
    <main class="mx-auto max-w-3xl p-8">
      <h1 id="title" class="text-4xl font-bold text-amber-700">Padaria Bella</h1>
      <p class="mt-4 text-lg text-stone-700">Pao fresco todo dia, das 7h as 19h.</p>
      <a id="cta" href="#menu" class="mt-6 inline-block rounded-lg bg-amber-600 px-5 py-3 font-semibold text-white">Ver o cardapio</a>
    </main>
    <script type="module" src="/src/main.js"></script>
  </body>
</html>
`;
const CONFIG = "import { defineConfig } from 'vite';\nimport tailwindcss from '@tailwindcss/vite';\n\nexport default defineConfig({\n  plugins: [tailwindcss()],\n});\n";
const MAIN_OK = "import './style.css';\n\ndocument.querySelector('#cta')?.addEventListener('click', () => console.log('menu'));\n";
const MAIN_BROKEN = "import './style.css';\nimport { hours } from './hours.js';\n\ndocument.querySelector('#cta')?.addEventListener('click', () => console.log('menu', hours));\n";

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-devvite-')));
  const home = path.join(base, 'home');
  // The engine's folder; its workspace (what the preview serves) is <folder>/.hivedesk/workspace, and create-vite
  // makes the project in its subfolder app/ (create-vite only scaffolds into an empty folder).
  const work = path.join(base, 'bella');
  const space = path.join(work, '.hivedesk', 'workspace');
  const dir = path.join(space, 'app');
  fs.mkdirSync(space, { recursive: true });
  const ping = spawnSync('npm ping', { shell: true, encoding: 'utf8', timeout: 30000, windowsHide: true });
  if (ping.status !== 0) { fs.rmSync(base, { recursive: true, force: true }); return { skipped: true, detail: { reason: `the npm registry is not reachable from this runner: ${String(ping.stderr || ping.error?.message || '').trim().split('\n').pop()}` } }; }
  const seen = { buildError: '' };
  const model = await startScriptedModel(({ messages }) => {
    const sys = systemOf(messages);
    if (/git commit message/.test(sys)) return 'Fix the build: drop the import of a file that does not exist';
    if (!/senior software engineer/.test(sys)) return 'ok';
    const turn = messages.filter((m) => m.role === 'assistant').length;
    const last = String(messages[messages.length - 1]?.content || '');
    if (turn === 0) return act('check', {}, 'run the build first');
    if (/hours\.js/.test(last) && !seen.buildError) {
      seen.buildError = last;
      return act('edit', { path: 'src/main.js', search: "import { hours } from './hours.js';\n", replace: "const hours = '7h as 19h';\n" }, 'the import points at a file that does not exist');
    }
    return act('done', { summary: 'The build works again: main.js no longer imports a missing file.' });
  });
  let eng = null;
  let tab = null;
  try {
    eng = await startSecondEngine(ctx, { modelUrl: model.url, home, dir: work, name: 'devvite' });
    const cmd = (type, data, ms = 600000) => eng.client.command(type, { root: dir, ...data }, { timeoutMs: ms });
    const out = collect(eng.client, (type, d) => (type === 'code.event' && d.type === 'output' ? 1 : null));
    const run = async (command, label, root = dir) => {
      const t0 = Date.now();
      const r = await cmd('code.exec', { command, root });
      const row = { command, exitCode: r.exitCode, seconds: Math.round((Date.now() - t0) / 1000), refused: !!r.refused };
      (detail.terminal ||= []).push(row);
      if (label && r.exitCode !== 0) fail(`${label} failed in the app's terminal`, { ...row, out: `${r.stdout || ''}\n${r.stderr || ''}`.slice(-1500) });
      return r;
    };

    /* 1. scaffold, install, Tailwind */
    await run(`npm create vite@${V.createVite} app -- --template vanilla --no-interactive`, 'create-vite', space);
    if (!fs.existsSync(path.join(dir, 'package.json'))) fail('create-vite wrote no package.json', detail.terminal);
    await run('npm install --no-audit --no-fund', 'npm install');
    await run(`npm install -D --no-audit --no-fund tailwindcss@${V.tailwind} @tailwindcss/vite@${V.tailwind}`, 'installing Tailwind CSS');
    await cmd('code.write', { path: 'vite.config.js', text: CONFIG });
    await cmd('code.write', { path: 'src/style.css', text: '@import "tailwindcss";\n' });
    await cmd('code.write', { path: 'src/main.js', text: MAIN_OK });
    await cmd('code.write', { path: 'index.html', text: PAGE });
    for (const f of ['src/counter.js', 'public/vite.svg', 'src/javascript.svg']) fs.rmSync(path.join(dir, f), { force: true });
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\ndist/\n.hivedesk/\n');
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    detail.versions = { vite: pkg.devDependencies?.vite, tailwindcss: pkg.devDependencies?.tailwindcss, plugin: pkg.devDependencies?.['@tailwindcss/vite'] };

    /* 2. a passing build, then the injected error */
    await run('npm run build', 'the first build');
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'Bakery site with Vite and Tailwind CSS');
    await cmd('code.write', { path: 'src/main.js', text: MAIN_BROKEN });
    const broken = await run('npm run build');
    detail.broken = { exitCode: broken.exitCode };
    if (broken.exitCode === 0) fail('the build passed with an import of a missing file', detail.broken);

    /* 3 and 4. the fix loop with commit automatico */
    await cmd('code.settings', { patch: { mode: 'act', autoCommit: true, checks: { test: 'npm run build' } } });
    const before = Number(git(dir, 'rev-list', '--count', 'HEAD').stdout.trim());
    const fixed = await cmd('code.act', { task: 'The build is broken. Make npm run build pass.' });
    detail.fix = { changed: fixed.changed, checks: fixed.checks?.ok, steps: fixed.steps, git: fixed.git?.committed?.message || fixed.git?.skipped || fixed.git?.error || null, sawError: /hours\.js/.test(seen.buildError) };
    if (!detail.fix.sawError) fail('the build error did not reach the model in the fix loop', detail.fix);
    if (fixed.checks?.ok !== true || !(fixed.changed || []).includes('src/main.js')) fail('the fix loop did not end with the build passing', detail.fix);
    const after = Number(git(dir, 'rev-list', '--count', 'HEAD').stdout.trim());
    detail.fix.commits = after - before;
    detail.fix.message = git(dir, 'log', '-1', '--format=%s').stdout.trim();
    if (after !== before + 1 || !/build/i.test(detail.fix.message)) fail('commit automatico did not commit the fix', detail.fix);
    if (!out.list.length && eng.client.wsState === 'open') fail('no terminal output came live as code.event frames');
    out.off();

    /* 5. the preview */
    const css = fs.readdirSync(path.join(dir, 'dist', 'assets')).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(path.join(dir, 'dist', 'assets', f), 'utf8')).join('\n');
    detail.css = { bytes: css.length, amber700: /\.text-amber-700\s*\{/.test(css), text4xl: /\.text-4xl\s*\{/.test(css) };
    if (!detail.css.amber700 || !detail.css.text4xl) fail('the built CSS has no Tailwind utilities for the classes of the page', detail.css);
    const info = await eng.client.command('preview.info', {});
    detail.preview = { origin: info.origin, rel: info.root, needsBuild: info.needsBuild };
    const res = await fetch(`${info.origin}/`);
    const html = await res.text();
    detail.preview.status = res.status;
    if (res.status !== 200 || !html.includes('Padaria Bella') || !/assets\/[^"]+\.css/.test(html)) fail('the preview does not serve the built page', { ...detail.preview, html: html.slice(0, 300) });
    const { page, why } = await openPage(ctx);
    if (page) {
      tab = await page.context().newPage();
      await tab.goto(`${info.origin}/`, { waitUntil: 'load' });
      const look = await tab.evaluate(() => {
        const h = getComputedStyle(document.querySelector('#title'));
        const a = getComputedStyle(document.querySelector('#cta'));
        return { color: h.color, size: h.fontSize, weight: h.fontWeight, ctaBg: a.backgroundColor, ctaRadius: a.borderRadius, bodyBg: getComputedStyle(document.body).backgroundColor };
      });
      detail.preview.browser = look;
      // Tailwind v4 colors are oklch; the browser may report them as oklch() or rgb(). The defaults are 32px black.
      if (look.size !== '36px' || /^rgb\(0, 0, 0\)$/.test(look.color) || /rgba\(0, 0, 0, 0\)/.test(look.ctaBg) || look.ctaRadius === '0px') fail('the preview page is not styled by Tailwind', look);
    } else detail.preview.browser = { notChecked: why };

    ctx.log(`devvite: vite ${detail.versions.vite}, tailwind ${detail.versions.tailwindcss}, build broken then fixed by the loop in ${detail.fix.steps} steps, committed "${detail.fix.message}", preview ${detail.preview.browser?.size ? `styled (h1 ${detail.preview.browser.size})` : 'served'}`);
    return { ok: true, detail };
  } finally {
    await tab?.close().catch(() => {});
    await eng?.stop().catch(() => {});
    await model.close().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
  }
}
