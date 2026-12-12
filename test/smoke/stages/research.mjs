// Smoke stage "research": "always current tech", the research step of the developer crew in the PACKAGED app.
//   Online part (needs the internet; skipped only when this driver itself cannot reach registry.npmjs.org):
//     1. research.lookup of npm react, vite and tailwindcss, PyPI fastapi and the Vite guide: every package comes
//        from the registry (from: 'registry') with a stable version, today's date and its source address; each npm
//        version equals the "latest" tag this driver reads from registry.npmjs.org itself; the docs digest of
//        vite.dev is read with its address and date.
//     2. The same lookup again answers from the project cache (from: 'cache'), and research.cache lists the
//        findings with their dates and sources.
//     3. pinPackageJson of the package pins "latest" and same-major ranges to exactly those versions and reports
//        an older major instead of moving it.
//   Offline part (always): with the research setting off (settings.set { research: false }) a lookup never goes
//   to the network and answers from the bundled list with its review date (from: 'snapshot'), so the crew still
//   pins real versions. The setting is put back afterwards.
import { tools, appFile, runChild } from '../lib/stage.mjs';

const NPM = ['react', 'vite', 'tailwindcss'];
const STABLE = /^\d+\.\d+\.\d+$/;
const today = () => new Date().toISOString().slice(0, 10);

async function npmLatest(name) {
  const r = await fetch(`https://registry.npmjs.org/${name}/latest`, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json' } });
  if (!r.ok) throw Object.assign(new Error(`registry.npmjs.org answered HTTP ${r.status} for ${name}`), { http: r.status });
  return (await r.json()).version;
}

const PIN_CHILD = `
const [url, foundJson] = process.argv.slice(2);
const { pinPackageJson } = await import(url);
const found = JSON.parse(foundJson);
const react = found.find((f) => f.name === 'react');
const major = Number(react.version.split('.')[0]);
const pkg = JSON.stringify({ name: 'smoke', dependencies: { react: 'latest', 'react-dom': '*', vite: '^' + found.find((f) => f.name === 'vite').version.split('.')[0] + '.0.0' }, devDependencies: { tailwindcss: '^' + (Number(found.find((f) => f.name === 'tailwindcss').version.split('.')[0]) - 1) + '.0.0' } }, null, 2);
const r = pinPackageJson(pkg, found);
process.stdout.write(JSON.stringify({ before: JSON.parse(pkg), after: JSON.parse(r.text), changed: r.changed, outdated: r.outdated, major }) + '\\n');
`;

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = { online: {}, offline: {} };

  /* ---------- offline: the setting off, the bundled list ---------- */
  const before = (await ctx.client.getJson('/api/state')).settings?.research;
  try {
    const s = await cmd('settings.set', { research: false });
    if (s.settings?.research !== false) fail('settings.set did not keep research: false (the crew cannot be kept offline)', { settings: s.settings });
    await cmd('research.clear', {});
    const t0 = Date.now();
    const off = await cmd('research.lookup', { packages: NPM.map((name) => ({ ecosystem: 'npm', name })), docs: ['react'] }, 60000);
    detail.offline = { online: off.online, ms: Date.now() - t0, found: (off.found || []).map((f) => ({ name: f.name, version: f.version, from: f.from, checkedAt: f.checkedAt })) };
    if (off.online !== false) fail('with research off the lookup still says it was online', detail.offline);
    if ((off.found || []).length !== NPM.length || off.found.some((f) => f.from !== 'snapshot' || !STABLE.test(f.version) || !f.checkedAt)) fail('offline, the lookup did not answer every package from the bundled list with a version and a date', detail.offline);
    if ((off.docs || []).length) fail('offline, the lookup read docs from the web', { docs: off.docs });
  } finally {
    await cmd('settings.set', { research: before !== false }).catch(() => {});
  }

  /* ---------- online ---------- */
  const latest = {};
  try {
    for (const n of NPM) latest[n] = await npmLatest(n);
  } catch (err) {
    if (err.http) throw err;
    detail.online = { checked: false, reason: `this computer cannot reach registry.npmjs.org: ${String(err.cause?.code || err.message).slice(0, 120)}` };
    ctx.log(`offline: ${detail.offline.found.map((f) => `${f.name}@${f.version}`).join(', ')} from the bundled list; online part not checked (${detail.online.reason})`);
    return { ok: true, detail };
  }
  await cmd('research.clear', {});
  const packages = [...NPM.map((name) => ({ ecosystem: 'npm', name })), { ecosystem: 'pypi', name: 'fastapi' }];
  const r = await cmd('research.lookup', { packages, docs: ['vite'] }, 120000);
  const found = r.found || [];
  detail.online = { online: r.online, failed: r.failed, found: found.map((f) => ({ eco: f.ecosystem, name: f.name, version: f.version, from: f.from, source: f.source, checkedAt: f.checkedAt })), docs: (r.docs || []).map((d) => ({ id: d.id, url: d.url, from: d.from, chars: (d.digest || '').length, checkedAt: d.checkedAt })) };
  const problems = [];
  if (!r.online) problems.push('the lookup says it was offline');
  for (const p of packages) {
    const f = found.find((x) => x.ecosystem === p.ecosystem && x.name === p.name);
    if (!f) { problems.push(`${p.name}: not found`); continue; }
    if (f.from !== 'registry') problems.push(`${p.name}: from ${f.from}, not the registry`);
    if (!STABLE.test(f.version)) problems.push(`${p.name}: ${f.version} is not a stable version`);
    if (String(f.checkedAt).slice(0, 10) !== today()) problems.push(`${p.name}: checked ${f.checkedAt}, not today`);
    if (!/^https:\/\//.test(f.source || '')) problems.push(`${p.name}: no source address`);
    if (p.ecosystem === 'npm' && f.version !== latest[p.name] && !f.note) problems.push(`${p.name}: ${f.version}, the registry's latest is ${latest[p.name]}`);
  }
  const doc = (r.docs || []).find((d) => d.id === 'vite');
  if (!doc || doc.from !== 'web' || !/^https:\/\//.test(doc.url || '') || (doc.digest || '').length < 80) problems.push(`the Vite docs were not read from the web (${JSON.stringify(doc ? { from: doc.from, url: doc.url, chars: (doc.digest || '').length } : null)}; failed: ${JSON.stringify((r.failed || []).filter((x) => x.ecosystem === 'docs'))})`);
  if (problems.length) fail(`the research step did not verify current versions: ${problems.join('; ')}`, detail.online);

  const again = await cmd('research.lookup', { packages }, 60000);
  const fromCache = (again.found || []).filter((f) => f.from === 'cache').length;
  const view = await cmd('research.cache', {});
  detail.cache = { fromCache, packages: (view.packages || []).length, docs: (view.docs || []).length, history: (view.history || []).length };
  if (fromCache !== packages.length) fail(`a second lookup answered ${fromCache} of ${packages.length} from the project cache`, detail.cache);
  if ((view.packages || []).some((p) => !p.checkedAt || !p.source)) fail('the project cache has findings without a date or a source', view.packages);

  const pin = await runChild(ctx, { name: 'research-pin', code: PIN_CHILD, args: [appFile(ctx, 'src/research/index.js'), JSON.stringify(found)], timeoutMs: 60000 });
  if (!pin.json) fail(`pinPackageJson did not run (exit ${pin.code})`, { stderr: pin.stderr.slice(-800) });
  const a = pin.json.after;
  detail.pin = { after: a, outdated: pin.json.outdated };
  if (a.dependencies.react !== latest.react || a.dependencies.vite !== latest.vite) fail('pinPackageJson did not pin react and vite to the verified versions', detail.pin);
  if (a.devDependencies.tailwindcss !== pin.json.before.devDependencies.tailwindcss || !pin.json.outdated.some((o) => o.name === 'tailwindcss')) fail('pinPackageJson moved an older major instead of reporting it', detail.pin);
  ctx.log(`online: ${found.map((f) => `${f.name}@${f.version}`).join(', ')} verified today, Vite docs read, second lookup from the cache; offline: bundled list of ${detail.offline.found[0]?.checkedAt?.slice(0, 10)}`);
  return { ok: true, detail };
}
