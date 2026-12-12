// Scaffolds: the boilerplate of common stacks written at once from templates, so the model spends its tokens
// on the person's own code instead of package.json, configs and empty components. Offline (the install step
// that fetches packages is left to the project's own command and says so).
import fs from 'node:fs';
import path from 'node:path';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => String(s || 'app').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'app';

/** @type {Record<string, { label: string, needs: string | null, run: string, files: (o: { name: string, title: string }) => Record<string, string> }>} */
export const SCAFFOLDS = {
  'static-site': {
    label: 'HTML, CSS and JavaScript page', needs: null, run: 'open index.html',
    files: ({ title }) => ({
      'index.html': `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${esc(title)}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <header class="top"><h1>${esc(title)}</h1></header>\n  <main id="app"></main>\n  <script type="module" src="app.js"></script>\n</body>\n</html>\n`,
      'style.css': ':root { color-scheme: light dark; --ink: #1d1d1f; --bg: #fff; --accent: #2563eb; }\n@media (prefers-color-scheme: dark) { :root { --ink: #ececf0; --bg: #141416; } }\n* { box-sizing: border-box; }\nbody { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: var(--ink); background: var(--bg); }\n.top { padding: 24px; border-bottom: 1px solid color-mix(in srgb, var(--ink) 12%, transparent); }\nmain { max-width: 960px; margin: 0 auto; padding: 24px; }\n',
      'app.js': "const app = document.getElementById('app');\napp.textContent = 'Ready.';\n"
    })
  },
  'vite-react': {
    label: 'React with Vite', needs: 'npm install', run: 'npm run dev',
    files: ({ name, title }) => ({
      'package.json': `${JSON.stringify({ name, private: true, version: '0.1.0', type: 'module', scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' }, dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' }, devDependencies: { '@vitejs/plugin-react': '^5.0.0', vite: '^7.0.0' } }, null, 2)}\n`,
      'vite.config.js': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({ plugins: [react()] });\n",
      'index.html': `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${esc(title)}</title>\n</head>\n<body>\n  <div id="root"></div>\n  <script type="module" src="/src/main.jsx"></script>\n</body>\n</html>\n`,
      'src/main.jsx': "import { StrictMode } from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './index.css';\n\ncreateRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);\n",
      'src/App.jsx': `export default function App() {\n  return (\n    <main className="app">\n      <h1>${esc(title)}</h1>\n    </main>\n  );\n}\n`,
      'src/index.css': 'body { margin: 0; font: 16px/1.5 system-ui, sans-serif; }\n.app { max-width: 960px; margin: 0 auto; padding: 24px; }\n'
    })
  },
  'node-api': {
    label: 'Node.js API (no framework)', needs: null, run: 'npm start',
    files: ({ name }) => ({
      'package.json': `${JSON.stringify({ name, private: true, version: '0.1.0', type: 'module', scripts: { start: 'node src/server.js', test: 'node --test' } }, null, 2)}\n`,
      'src/server.js': "import http from 'node:http';\nimport { handle } from './routes.js';\n\nconst port = Number(process.env.PORT) || 3000;\nhttp.createServer(handle).listen(port, () => console.log(`http://localhost:${port}`));\n",
      'src/routes.js': "/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */\nexport function handle(req, res) {\n  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };\n  if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true });\n  return send(404, { error: 'not found' });\n}\n",
      'test/routes.test.js': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { handle } from '../src/routes.js';\n\ntest('health answers ok', () => {\n  let status = 0;\n  let body = '';\n  handle({ method: 'GET', url: '/health' }, { writeHead: (s) => { status = s; }, end: (b) => { body = b; } });\n  assert.equal(status, 200);\n  assert.deepEqual(JSON.parse(body), { ok: true });\n});\n"
    })
  },
  'node-cli': {
    label: 'Node.js command line tool', needs: null, run: 'node bin/cli.js --help',
    files: ({ name }) => ({
      'package.json': `${JSON.stringify({ name, private: true, version: '0.1.0', type: 'module', bin: { [name]: 'bin/cli.js' }, scripts: { test: 'node --test' } }, null, 2)}\n`,
      'bin/cli.js': `#!/usr/bin/env node\nimport { parseArgs } from 'node:util';\n\nconst { values } = parseArgs({ options: { help: { type: 'boolean', short: 'h' } } });\nif (values.help) {\n  console.log('Usage: ${name} [options]');\n  process.exit(0);\n}\nconsole.log('Hello from ${name}.');\n`
    })
  },
  'python-cli': {
    label: 'Python script with tests', needs: null, run: 'python main.py',
    files: ({ name }) => ({
      'main.py': `"""${name}: entry point."""\nimport argparse\n\n\ndef main(argv=None):\n    parser = argparse.ArgumentParser(prog="${name}")\n    parser.parse_args(argv)\n    print("Hello from ${name}.")\n    return 0\n\n\nif __name__ == "__main__":\n    raise SystemExit(main())\n`,
      'test_main.py': 'from main import main\n\n\ndef test_main_returns_zero():\n    assert main([]) == 0\n',
      'requirements.txt': ''
    })
  },
  'flask-api': {
    label: 'Python API with Flask', needs: 'pip install -r requirements.txt', run: 'flask --app app run',
    files: () => ({
      'app.py': 'from flask import Flask, jsonify\n\napp = Flask(__name__)\n\n\n@app.get("/health")\ndef health():\n    return jsonify(ok=True)\n',
      'requirements.txt': 'flask>=3.0\n',
      'test_app.py': 'from app import app\n\n\ndef test_health():\n    assert app.test_client().get("/health").get_json() == {"ok": True}\n'
    })
  }
};

export const SCAFFOLD_IDS = Object.freeze(Object.keys(SCAFFOLDS));

/**
 * The files of a scaffold.
 * @param {string} id
 * @param {{ title?: string }} [o]
 */
export function scaffoldFiles(id, o = {}) {
  const s = SCAFFOLDS[id];
  if (!s) throw Object.assign(new Error(`no scaffold "${id}"`), { code: 'not_found' });
  const title = String(o.title || 'My app').slice(0, 80);
  return { files: s.files({ name: slug(title), title }), needs: s.needs, run: s.run, label: s.label };
}

/**
 * Writes a scaffold into a folder; never overwrites a file that is there.
 * @param {string} id
 * @param {string} dir
 * @param {{ title?: string }} [o]
 * @returns {{ written: string[], skipped: string[], needs: string | null, run: string, chars: number }}
 */
export function writeScaffold(id, dir, o = {}) {
  const { files, needs, run } = scaffoldFiles(id, o);
  const root = path.resolve(dir);
  const written = [];
  const skipped = [];
  let chars = 0;
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root + path.sep)) continue;
    if (fs.existsSync(abs)) { skipped.push(rel); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    written.push(rel);
    chars += text.length;
  }
  return { written, skipped, needs, run, chars };
}
