// Smoke stage "update": the PACKAGED app's updater (desktop/update/service.js) against a local fake release
// server, run with the bundled Node.js. A throwaway Ed25519 key is made for this run only (never the real
// release key); its public half goes in through the update service's own constructor option (publicKey),
// the same hook the unit tests use: nothing in the app reads a key from the environment or a file, so the
// shipped app cannot be pointed at another key. GitHub URLs are mapped to the local server by the fetch the
// service is given (fetchImpl). Checks:
//   newer, signed     latest.json for a higher version with a good signature: status "available" with that
//                     version and its notes in the app language (auto update off, so nothing downloads by itself);
//   checksum          the download of a package whose bytes do not match the manifest's SHA-256 is refused
//                     (status "error", reason "checksum") and nothing is staged;
//   same version      a signed manifest of the running version: "current";
//   bad signature     the same newer manifest with one byte changed after signing: refused ("signature"), no
//                     version offered;
//   real key          the throwaway-signed manifest checked with the app's built-in public key: refused.
import { tools, runChild, appFile } from '../lib/stage.mjs';

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const r = await runChild(ctx, {
    name: 'update-fake-server',
    timeoutMs: 120000,
    code: `
      import fs from 'node:fs';
      import os from 'node:os';
      import path from 'node:path';
      import http from 'node:http';
      import crypto from 'node:crypto';
      const M = await import(${JSON.stringify(appFile(ctx, 'desktop/update/manifest.js'))});
      const { UpdateService } = await import(${JSON.stringify(appFile(ctx, 'desktop/update/service.js'))});
      const { UPDATE_PUBLIC_KEY } = await import(${JSON.stringify(appFile(ctx, 'desktop/update/pubkey.js'))});
      const { VERSION } = await import(${JSON.stringify(appFile(ctx, 'src/version.js'))});
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
      const testKey = M.rawPublicKey(pem);
      const [maj, min, pat] = VERSION.split(/[.-]/).map(Number);
      const newer = maj + '.' + min + '.' + (pat + 1);
      const asset = process.platform === 'win32' ? 'windows-x64' : process.platform === 'darwin' ? 'macos-universal' : 'linux-x64';
      const file = M.ASSETS[asset];
      const pkgBytes = crypto.randomBytes(64 * 1024);
      const notes = { en: 'Test notes', 'pt-BR': 'Notas de teste' };
      const make = (version, sha) => {
        const m = M.buildManifest({ version, date: new Date().toISOString(), notes, files: { [file]: { size: pkgBytes.length, sha256: sha } } });
        const bytes = Buffer.from(JSON.stringify(m, null, 2));
        return { bytes, sig: M.signManifest(bytes, pem) };
      };
      // the manifest promises other bytes than the server sends: the download must be refused
      const wrongSha = crypto.createHash('sha256').update('not the package').digest('hex');
      const releases = {
        newer: make(newer, wrongSha),
        same: make(VERSION, wrongSha)
      };
      const tampered = { bytes: Buffer.from(releases.newer.bytes.toString().replace('Test notes', 'Test notez')), sig: releases.newer.sig };
      let serve = releases.newer;
      const hits = [];
      const server = http.createServer((req, res) => {
        hits.push(req.url);
        if (req.url.endsWith('/latest.json')) { res.end(serve.bytes); return; }
        if (req.url.endsWith('/latest.json.sig')) { res.end(serve.sig); return; }
        if (req.url.endsWith('/' + file)) { res.writeHead(200, { 'content-length': pkgBytes.length }); res.end(pkgBytes); return; }
        res.statusCode = 404; res.end();
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const local = 'http://127.0.0.1:' + server.address().port;
      const fetchImpl = (url, o) => fetch(String(url).replace(/^https:\\/\\/(github\\.com|api\\.github\\.com)/, local), o);
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-update-'));
      const install = { kind: 'versioned', asset, root, stateFile: path.join(root, 'update-state.json') };
      const svc = (key) => {
        const home = fs.mkdtempSync(path.join(root, 'home-'));
        const s = new UpdateService({ home, version: VERSION, locale: 'pt-BR', install, fetchImpl, publicKey: key });
        s.setSettings({ autoUpdate: false });
        return s;
      };
      const out = { version: VERSION, target: newer };
      try {
        serve = releases.newer;
        const a = svc(testKey);
        const st = await a.check({ manual: false });
        out.newer = { status: st.status, version: st.version, notes: st.notes, error: st.error || null };
        let dl = null;
        try { await a.download(); dl = 'downloaded'; } catch (err) { dl = err.code || err.message; }
        const after = a.state();
        out.checksum = { thrown: dl, status: after.status, error: after.error || null, staged: fs.existsSync(path.join(root, 'versions')) && fs.readdirSync(path.join(root, 'versions')).length > 0 };
        a.stop();

        serve = releases.same;
        const b = svc(testKey);
        const st2 = await b.check({ manual: true });
        out.same = { status: st2.status, version: st2.version || null };
        b.stop();

        serve = tampered;
        const c = svc(testKey);
        const st3 = await c.check({ manual: true });
        out.tampered = { status: st3.status, error: st3.error || null, version: st3.version || null };
        c.stop();

        serve = releases.newer;
        const d = svc(UPDATE_PUBLIC_KEY);
        const st4 = await d.check({ manual: true });
        out.realKey = { status: st4.status, error: st4.error || null, version: st4.version || null };
        d.stop();
        out.realKeyDiffers = UPDATE_PUBLIC_KEY !== testKey;
        out.requests = hits.length;
      } finally {
        server.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
      console.log(JSON.stringify(out));
      process.exit(0);
    `
  });
  const d = r.json;
  if (!d) fail(`the update check did not run: ${(r.stderr || r.stdout).slice(-800)}`);
  const bad = [];
  if (d.newer.status !== 'available' || d.newer.version !== d.target) bad.push(`the newer signed release ${d.target} was not offered: ${JSON.stringify(d.newer)}`);
  else {
    if (d.newer.notes !== 'Notas de teste') bad.push(`the notes were not in the app language: ${JSON.stringify(d.newer.notes)}`);
  }
  if (!(d.checksum.thrown === 'checksum' && d.checksum.status === 'error' && d.checksum.error === 'checksum' && !d.checksum.staged)) bad.push(`a package with the wrong SHA-256 was not refused: ${JSON.stringify(d.checksum)}`);
  if (d.same.status !== 'current') bad.push(`the running version was not "current": ${JSON.stringify(d.same)}`);
  if (!(d.tampered.status === 'error' && d.tampered.error === 'signature' && !d.tampered.version)) bad.push(`a changed manifest was not refused: ${JSON.stringify(d.tampered)}`);
  if (!(d.realKeyDiffers && d.realKey.status === 'error' && d.realKey.error === 'signature' && !d.realKey.version)) bad.push(`the built-in key accepted a manifest signed by the test key: ${JSON.stringify(d.realKey)}`);
  if (bad.length) fail(`${bad.length} update checks failed: ${bad.join(' | ')}`, d);
  ctx.log(`${d.version} -> ${d.newer.version} offered with signed notes; wrong SHA-256 refused; same version current; changed manifest and the real key refused (${d.requests} requests to the fake server)`);
  return { ok: true, detail: d };
}
