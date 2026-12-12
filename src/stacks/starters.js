// Starters that use the owner's own libraries for real (src/stacks/owner.js lists them as options beside the
// official choices). A starter is a small project that runs as written:
//   static-page   Monsoon (utility CSS) + Voodoo.js (JSX style reactivity) in one HTML page with no build step.
//                 The two files are copied from the app's own vendored copies (ui/vendor, checked against their npm
//                 sha512 integrity), so the page works offline and the versions are pinned.
//   node-service  envyak (typed environment variables, one error for every problem, secrets never printed) and
//                 edgegoat (edge case inputs) in the tests of a small Node service: npm install, npm test, npm start.
// The person's words (title) go through as text; nothing else of a request is guessed here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VENDOR_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui', 'vendor');
export const PINNED = Object.freeze({ monsooncss: '0.2.1', voodoojs: '1.1.1', envyak: '0.1.1', edgegoat: '1.1.1' });

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fail = (code, message) => Object.assign(new Error(message), { code });

function staticPage({ title }) {
  const css = `monsoon-${PINNED.monsooncss}.min.css`;
  const js = `voodoo-${PINNED.voodoojs}.full.min.js`;
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <!-- Monsoon ${PINNED.monsooncss} (utility CSS, no build) and Voodoo.js ${PINNED.voodoojs} (JSX in plain HTML): https://github.com/kwy404 -->
  <link rel="stylesheet" href="vendor/${css}">
  <style>:root { --seed: oklch(.55 .18 150); }</style>
  <script src="vendor/${js}" defer></script>
</head>
<body>
  <main class="container mx-auto px-4 py-8">
    <h1 class="text-3xl font-bold">${esc(title)}</h1>
    <p class="text-muted">Uma pagina feita com Monsoon e Voodoo.js, sem etapa de build.</p>
    <section id="order" class="card p-4 rounded" v-data="{ count: 0, items: ['Cafe', 'Pao de queijo', 'Bolo'] }">
      <ul class="grid md:grid-cols-3 gap-4">
        <li v-for="item in items">{ item }</li>
      </ul>
      <p id="count">Pedidos: { count }</p>
      <button id="add" type="button" class="btn btn-primary" @click="count++">Adicionar pedido</button>
    </section>
  </main>
</body>
</html>
`;
  return {
    files: [{ path: 'index.html', text: html }],
    copies: [{ from: path.join(VENDOR_DIR, css), to: `vendor/${css}` }, { from: path.join(VENDOR_DIR, js), to: `vendor/${js}` }],
    run: { open: 'index.html' }
  };
}

function nodeService({ title }) {
  const pkg = {
    name: String(title).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'service',
    version: '0.1.0', private: true, type: 'module',
    scripts: { start: 'node src/index.js', test: 'node --test' },
    dependencies: { envyak: PINNED.envyak },
    devDependencies: { edgegoat: PINNED.edgegoat },
    engines: { node: '>=18' }
  };
  return {
    files: [
      { path: 'package.json', text: `${JSON.stringify(pkg, null, 2)}\n` },
      { path: '.env.example', text: 'PORT=3000\nSHOP_NAME=Minha loja\nAPI_KEY=troque-esta-chave\n' },
      { path: '.gitignore', text: 'node_modules/\n.env\n' },
      {
        path: 'src/config.js',
        text: `// Every setting of the service, checked once at start (envyak): a missing or invalid variable stops it with one
// report listing all of them, and the API key is never printed.
import { env, port, str } from 'envyak';

export function loadConfig(source = process.env) {
  return env({
    PORT: port({ default: 3000 }),
    SHOP_NAME: str({ default: ${JSON.stringify(String(title))} }),
    API_KEY: str({ secret: true, minLength: 8 })
  }, { source });
}
`
      },
      {
        path: 'src/price.js',
        text: `// Prices in cents to Brazilian reais. Anything that is not a finite, exact number is refused, never printed as
// "NaN" or in exponent notation (edgegoat's MAX_VALUE case found that one).
export function formatPrice(cents) {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) throw new TypeError('the price must be a finite number of cents');
  if (Math.abs(cents) > Number.MAX_SAFE_INTEGER) throw new RangeError('the price is too large to be exact');
  const negative = cents < 0 || Object.is(cents, -0);
  const abs = Math.round(Math.abs(cents));
  const reais = Math.floor(abs / 100).toString().replace(/\\B(?=(\\d{3})+(?!\\d))/g, '.');
  const centavos = String(abs % 100).padStart(2, '0');
  return \`\${negative && abs ? '-' : ''}R$ \${reais},\${centavos}\`;
}
`
      },
      {
        path: 'src/index.js',
        text: `import http from 'node:http';
import { loadConfig } from './config.js';
import { formatPrice } from './price.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(String(err.message || err));
  process.exit(1);
}
const menu = [{ name: 'Cafe', cents: 650 }, { name: 'Pao de queijo', cents: 1290 }];
const body = () => JSON.stringify({ shop: config.SHOP_NAME, menu: menu.map((m) => ({ ...m, price: formatPrice(m.cents) })) });
if (process.argv.includes('--once')) {
  console.log(body());
} else {
  http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(body()); })
    .listen(config.PORT, () => console.log(\`\${config.SHOP_NAME} on http://localhost:\${config.PORT}\`));
}
`
      },
      {
        path: 'test/price.test.js',
        text: `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numbers } from 'edgegoat';
import { formatPrice } from '../src/price.js';

test('formats cents as reais', () => {
  assert.equal(formatPrice(123456), 'R$ 1.234,56');
  assert.equal(formatPrice(-990), '-R$ 9,90');
});

// edgegoat's edge case numbers (NaN, Infinity, -0, the safe integer limits...): a price is text or a clear error.
for (const { label, value } of numbers()) {
  test(\`edge case: \${label}\`, () => {
    let out;
    try { out = formatPrice(value); } catch (err) { assert.ok(err instanceof TypeError || err instanceof RangeError, label); return; }
    assert.match(out, /^-?R\\$ \\d{1,3}(\\.\\d{3})*,\\d{2}$/, label);
  });
}
`
      },
      {
        path: 'test/config.test.js',
        text: `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

test('reads the settings with their defaults', () => {
  const c = loadConfig({ API_KEY: 'a-long-secret' });
  assert.equal(c.PORT, 3000);
});

test('one error lists every problem and never shows the secret', () => {
  assert.throws(() => loadConfig({ PORT: 'abc', API_KEY: 'short' }), (err) => err.name === 'EnvError' && err.issues.length === 2 && !String(err.message).includes('short'));
});
`
      }
    ],
    copies: [],
    run: { install: 'npm install --no-audit --no-fund', test: 'npm test', start: 'npm start' }
  };
}

export const STARTERS = Object.freeze({
  'static-page': { id: 'static-page', label: 'One page with Monsoon and Voodoo.js (no build step)', libs: ['monsooncss', 'voodoojs'], make: staticPage },
  'node-service': { id: 'node-service', label: 'Node service with envyak settings and edgegoat edge case tests', libs: ['envyak', 'edgegoat'], make: nodeService }
});

/** The starters for a list (without the file makers). */
export function starterList() {
  return Object.values(STARTERS).map(({ make, ...s }) => ({ ...s, versions: Object.fromEntries(s.libs.map((l) => [l, PINNED[l]])) }));
}

/**
 * Writes a starter into a folder. Existing files are never overwritten.
 * @param {{ id: string, dir: string, title?: string }} o
 * @returns {{ id: string, libs: string[], written: string[], kept: string[], run: object }}
 */
export function scaffoldStarter(o) {
  const s = STARTERS[o.id];
  if (!s) throw fail('bad_request', `there is no starter "${o.id}"`);
  const dir = path.resolve(String(o.dir || ''));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw fail('not_found', 'the project folder does not exist');
  const title = String(o.title || '').trim().slice(0, 80) || 'Meu projeto';
  const made = s.make({ title });
  const written = [];
  const kept = [];
  const put = (rel, write) => {
    const abs = path.join(dir, ...rel.split('/'));
    if (fs.existsSync(abs)) { kept.push(rel); return; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    write(abs);
    written.push(rel);
  };
  for (const f of made.files) put(f.path, (abs) => fs.writeFileSync(abs, f.text));
  for (const c of made.copies) {
    if (!fs.existsSync(c.from)) throw fail('not_found', `the app has no copy of ${path.basename(c.from)}`);
    put(c.to, (abs) => fs.copyFileSync(c.from, abs));
  }
  return { id: s.id, libs: s.libs, versions: Object.fromEntries(s.libs.map((l) => [l, PINNED[l]])), written, kept, run: made.run };
}
