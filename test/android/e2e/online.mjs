// The Android emulator test with the network ON (drive.mjs runs it before it turns the network off): the app's
// own network paths reach the internet on a phone.
//   1. a web request to an outside site that does not allow the app's page (no CORS needed): Open-Meteo
//      through N.request (HiveNative.request, native HTTP)
//   2. the update check's path (N.httpGet) follows GitHub's release redirect to the signed manifest
//   3. a real model download through the app's own download manager (download.js + HiveNative.download): a
//      small GGUF from Hugging Face through its redirect chain (huggingface.co, then the signed CDN link),
//      with progress events, size and SHA-256 checked, then paused and resumed (Range)
//   4. the phone chat's own web search (DuckDuckGo, with sources) and weather, no computer paired
//   5. failures say exactly why: an unknown host and an HTTP 404 come back with the host and the status
// The downloaded file is removed afterwards, so the offline journeys see the phone as before.
// usage: await runOnline({ adb, adbTry, sleep, record, out }) from drive.mjs, with the app installed.
import fs from 'node:fs';
import path from 'node:path';

const PKG = 'io.github.kwy404.hivedesk';
const PORT = 9334;

/** A small real GGUF (llama2.c stories15M, Q2_K, about 19 MB), pinned to a revision with its size and SHA-256 (Hugging Face API). */
export const TEST_FILE = Object.freeze({
  id: 'e2e-stories15m', repo: 'mradermacher/llama2.c-stories15M-GGUF', rev: '7f13cd6df2c1e9c3ddf84d7ac09753d458a3b750',
  file: 'llama2.c-stories15M.Q2_K.gguf', size: 18901824, sha256: '18c65e5d40d793bf1bd6a5eccfece9e5913a2463f6e6f9624fc41f4a2ff1a937'
});

/** Opens the app page over DevTools: { page(body, ms), close() }. */
async function connect({ adb, adbTry, sleep }) {
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  let pid = '';
  for (let i = 0; i < 30 && !pid; i++) { pid = adbTry('shell', 'pidof', PKG).split(/\s+/)[0]; if (!/^\d+$/.test(pid)) { pid = ''; await sleep(1000); } }
  if (!pid) throw new Error('the app did not start');
  let sock = '';
  for (let i = 0; i < 60 && !sock; i++) {
    const m = adbTry('shell', 'cat', '/proc/net/unix').match(new RegExp(`@(webview_devtools_remote_${pid})`));
    if (m) sock = m[1]; else await sleep(1000);
  }
  if (!sock) throw new Error('no WebView debugging socket');
  adbTry('forward', '--remove', `tcp:${PORT}`);
  adb('forward', `tcp:${PORT}`, `localabstract:${sock}`);
  let target = null;
  for (let i = 0; i < 30 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && /^(https?|capacitor):\/\/localhost/.test(t.url));
    } catch { /* not yet */ }
    if (!target) await sleep(1000);
  }
  if (!target) throw new Error('the app page was not found over DevTools');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const send = (method, params, ms) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, ms);
      pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    });
  };
  const page = async (body, ms = 5 * 60 * 1000) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true }, ms);
    if (r.error) throw new Error(r.error.message);
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  // the page's modules are ready once the app has drawn
  for (let i = 0; i < 60; i++) {
    const kids = await page('const a = document.getElementById("app"); return a ? a.children.length : 0;').catch(() => 0);
    if (kids > 0) break;
    await sleep(1000);
  }
  return { page, close: () => { try { ws.close(); } catch { /* closed */ } adbTry('forward', '--remove', `tcp:${PORT}`); } };
}

export async function runOnline({ adb, adbTry, sleep, record, out }) {
  // the emulator's network comes up a little after boot
  let up = '';
  for (let i = 0; i < 20; i++) {
    up = adbTry('shell', 'ping', '-c', '1', '-W', '2', '8.8.8.8');
    if (/1 received|1 packets received/.test(up)) break;
    await sleep(2000);
  }
  console.log('network (online stage):', adbTry('shell', 'dumpsys', 'connectivity').split('\n').filter((l) => /Active default network/.test(l)).slice(0, 1).join(' ') || 'unknown');
  let app;
  try {
    app = await connect({ adb, adbTry, sleep });
  } catch (err) {
    record('online: the app opens with the network on', false, { error: String(err?.message || err) });
    return;
  }
  const { page } = app;
  const run = async (name, fn) => {
    const t0 = Date.now();
    try { await fn(); } catch (err) { record(name, false, { error: String(err?.message || err).slice(0, 600), ms: Date.now() - t0 }); }
  };
  const N = 'const N = await import("/android/native.js");';

  await run('online: a web request to an outside site (Open-Meteo) through the app', async () => {
    const r = await page(`${N}
      const r = await N.request('https://api.open-meteo.com/v1/forecast?latitude=-23.55&longitude=-46.63&current=temperature_2m', { timeout: 30000 });
      let j = null; try { j = JSON.parse(r.text); } catch {}
      // the same site from the page itself, for the record (CORS decides there)
      const page = await fetch('https://api.open-meteo.com/v1/forecast?latitude=0&longitude=0&current=temperature_2m').then((x) => 'status ' + x.status, (e) => 'failed: ' + e.message);
      return { native: N.isNative(), status: r.status, ms: r.ms, temperature: j?.current?.temperature_2m, page };`);
    record('online: a web request to an outside site (Open-Meteo) through the app', r.native && r.status === 200 && typeof r.temperature === 'number', r);
  });

  await run('online: the update check reaches GitHub through its redirects', async () => {
    const r = await page(`${N}
      const r = await N.httpGet('https://github.com/kwy404/hivedesk/releases/latest/download/latest.json');
      let version = null; try { version = JSON.parse(new TextDecoder().decode(r.bytes)).version; } catch {}
      return { status: r.status, bytes: r.bytes.length, version, error: r.error };`);
    record('online: the update check reaches GitHub through its redirects', r.status === 200 && !!r.version, r);
  });

  await run('online: a model downloads from Hugging Face with progress, checked, paused and resumed', async () => {
    const r = await page(`${N}
      const { createDownloads } = await import('/android/download.js');
      const { modelUrl } = await import('/android/models.js');
      const m = ${JSON.stringify(TEST_FILE)};
      await N.hive.deleteModel({ file: m.file }).catch(() => {});
      const d = createDownloads({ hive: N.hive, info: N.deviceInfo, url: modelUrl });
      const seen = [];
      const t0 = Date.now();
      // first try: pause as soon as some bytes arrived, so the second one has to resume with a Range request
      let paused = null;
      const first = d.get(m, { onProgress: (p) => { if (p.phase === 'download') { seen.push(p.received); if (!paused && p.received > 0 && p.received < m.size) paused = d.cancel(); } } })
        .then(() => 'done', (e) => e.code);
      const firstEnd = await first;
      await paused;
      const part = ((await N.hive.models()).models || []).find((x) => x.file === m.file + '.part');
      const resumedFrom = part ? part.size : 0;
      const second = await d.get(m, { onProgress: (p) => { if (p.phase === 'download') seen.push(p.received); } }).then(() => 'done', (e) => 'failed: ' + e.code + ' ' + e.message);
      const list = (await N.hive.models()).models || [];
      const file = list.find((x) => x.file === m.file);
      await N.hive.deleteModel({ file: m.file }).catch(() => {});
      return { firstEnd, resumedFrom, second, size: file?.size || 0, events: seen.length, first: seen[0], last: seen.at(-1), ms: Date.now() - t0 };`, 10 * 60 * 1000);
    const growing = r.events >= 2 && r.last === TEST_FILE.size;
    record('online: a model downloads from Hugging Face with progress, checked, paused and resumed', r.second === 'done' && r.size === TEST_FILE.size && growing, r);
    record('online: a paused download resumes from its saved part', r.firstEnd === 'done' || r.resumedFrom > 0,
      { ...r, note: r.firstEnd === 'done' ? 'the file came before the pause could stop it' : '' }, { soft: true });
  });

  await run('online: the phone chat searches the web and answers the weather by itself', async () => {
    const r = await page(`${N}
      const { createOnline } = await import('/android/online.js');
      const { chatBackend } = await import('/android/logic.js');
      const { t, locale } = await import('/js/i18n.js');
      const online = createOnline({ request: N.request, t, locale });
      const found = await online.lookup('search for capital of France');
      // the chat path with a stand-in model, so only the web part is measured here
      let seen = '';
      const chat = chatBackend({ backend: { mode: 'local', status: async () => ({}), chat: async (q) => { seen = q.messages[0].content; return { text: 'Paris [1].' }; } }, systemPrompt: () => 'S', online });
      const answer = await chat.chat({ messages: [{ role: 'user', content: 'search for capital of France' }] });
      const weather = await chat.chat({ messages: [{ role: 'user', content: 'weather in Lisbon' }] });
      return { results: found.results.length, first: found.results[0], withResults: seen.includes('Web search results'), answer: answer.text.slice(0, 400), weather: weather.text.slice(0, 400) };`);
    const ok = r.results > 0 && /^https:\/\//.test(r.first?.url || '') && r.withResults && /\]\(https:\/\//.test(r.answer) && /Open-Meteo/.test(r.weather) && /°C/.test(r.weather);
    record('online: the phone chat searches the web and answers the weather by itself', ok, r);
  });

  // The real first run on a small phone: the small chat model (Qwen2.5 0.5B Q4, models.js MODELS[0]) comes down
  // through the app's own download manager, loads, and answers one message through the phone chat path with
  // streamed pieces. Saved under its own name, so the copy the offline stage pushed is not touched.
  await run('online: the small model downloads and answers a message on the phone', async () => {
    const name = 'online: the small model downloads and answers a message on the phone';
    const r = await page(`${N}
      const M = await import('/android/models.js');
      const reach = await N.request('https://huggingface.co/api/models/' + M.MODELS[0].repo, { timeout: 20000 }).then((x) => x.status, (e) => 'failed: ' + (e.code || '') + ' ' + e.message);
      if (reach !== 200) return { skipped: 'Hugging Face is not reachable from the emulator (' + reach + ')' };
      const { createDownloads } = await import('/android/download.js');
      const { createAndroidBackend } = await import('/chat/backend-android.js');
      const { chatBackend } = await import('/android/logic.js');
      const { systemPrompt } = await import('/src/chat/prompts.js');
      const small = M.MODELS[0];
      const entry = { ...small, id: 'e2e-small', file: 'e2e-small-' + small.file };
      await N.hive.deleteModel({ file: entry.file }).catch(() => {});
      const d = createDownloads({ hive: N.hive, info: N.deviceInfo, url: () => M.modelUrl(small) });
      const models = { ...M, byId: (id) => (id === entry.id ? entry : null), pickModel: () => entry };
      const backend = createAndroidBackend({ hive: N.hive, models, info: N.deviceInfo, modelId: entry.id, download: (m, o) => d.get(m, o) });
      const chat = chatBackend({ backend, systemPrompt: (o) => systemPrompt(o) });
      const t0 = Date.now();
      let events = 0, received = 0;
      try {
        await backend.ensureModel({ onProgress: (p) => { if (p.phase === 'download') { events++; received = p.received; } } });
      } catch (e) {
        await N.hive.deleteModel({ file: entry.file }).catch(() => {});
        if (['network', 'http', 'incomplete'].includes(e.code)) return { skipped: 'the download did not finish on this runner (' + e.code + ': ' + e.message + ')' };
        return { error: 'download or load failed: ' + e.code + ' ' + e.message };
      }
      const downloadMs = Date.now() - t0;
      let pieces = 0;
      const t1 = Date.now();
      const answer = await chat.chat({ messages: [{ role: 'user', content: 'What is the capital of France? Answer with one word.' }], onToken: () => { pieces++; } })
        .then((x) => x, (e) => ({ error: e.code + ' ' + e.message }));
      const answerMs = Date.now() - t1;
      await N.hive.deleteModel({ file: entry.file }).catch(() => {});
      return { downloadMs, answerMs, events, received, size: small.size, pieces, text: String(answer.text || '').slice(0, 200), error: answer.error };`, 20 * 60 * 1000);
    if (r.skipped) { console.log(name + ': skipped, ' + r.skipped); record(name, false, { note: 'skipped: ' + r.skipped }, { soft: true }); return; }
    record(name, !r.error && r.received === r.size && r.pieces > 0 && r.text.trim().length > 0, r);
    record('online: the small model answers right (Paris)', /paris/i.test(r.text || ''), { answer: r.text }, { soft: true });
  });

  await run('online: a failed request says the host and why', async () => {
    const r = await page(`${N}
      const bad = await N.request('https://no-such-host.invalid/x', { timeout: 10000 }).then(() => null, (e) => ({ code: e.code, message: e.message }));
      const { createDownloads } = await import('/android/download.js');
      const d = createDownloads({ hive: N.hive, info: N.deviceInfo, url: (m) => 'https://huggingface.co/' + m.repo + '/resolve/' + m.rev + '/missing-' + m.file, delays: [10] });
      const m = { ...${JSON.stringify(TEST_FILE)}, file: 'e2e-missing.gguf' };
      const missing = await d.get(m).then(() => null, (e) => ({ code: e.code, status: e.status, message: e.message, attempts: e.attempts }));
      await N.hive.deleteModel({ file: m.file }).catch(() => {});
      return { bad, missing };`);
    const okBad = r.bad?.code === 'network' && /no-such-host\.invalid/.test(r.bad.message);
    const okMissing = r.missing?.code === 'http' && /HTTP 404/.test(r.missing.message) && /huggingface\.co/.test(r.missing.message);
    record('online: a failed request says the host and why', okBad && okMissing, r);
  });

  try { fs.writeFileSync(path.join(out, 'online-logcat.txt'), adbTry('logcat', '-d', '-v', 'time')); } catch { /* no log */ }
  app.close();
  adbTry('shell', 'am', 'force-stop', PKG);
}
