// The built in tools, served like an MCP server named "hivedesk": files in one folder the person chose,
// the clipboard, opening a web address, system information, and web search (off until the person turns it on;
// it is the only built in tool that goes to the internet). Deleting and overwriting ask first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';

export const BUILTIN_ID = 'hivedesk';
const MAX_READ = 512 * 1024;
const MAX_LIST = 500;

const fail = (code, message) => Object.assign(new Error(message), { code });

/** Runs a program with optional stdin text; resolves { stdout, stderr, code }. A signal stops the program. */
export function runIO(cmd, args, { input, env, timeoutMs = 10000, spawn = nodeSpawn, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    let child;
    try { child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: env ? { ...process.env, ...env } : process.env }); } catch (err) { reject(err); return; }
    let out = '', err = '';
    const kill = () => { try { child.kill(); } catch { /* gone */ } };
    const t = setTimeout(kill, timeoutMs);
    const onAbort = () => { kill(); reject(signal.reason); };
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => { clearTimeout(t); signal?.removeEventListener('abort', onAbort); };
    child.stdout.on('data', (d) => { if (out.length < 4 * 1024 * 1024) out += d; });
    child.stderr.on('data', (d) => { if (err.length < 65536) err += d; });
    child.on('error', (e) => { done(); reject(e); });
    child.on('close', (code) => { done(); resolve({ stdout: out, stderr: err, code }); });
    child.stdin.on('error', () => {});
    if (input != null) child.stdin.end(String(input)); else child.stdin.end();
  });
}

/** A path inside the chosen folder, or an error. Symbolic links that lead outside are refused too. */
export function insideRoot(root, rel) {
  if (!root) throw fail('no_folder', 'Choose a folder for the assistant in the tool settings first.');
  const base = path.resolve(root);
  const p = path.resolve(base, String(rel ?? '.').replace(/^[\\/]+/, ''));
  const within = (a) => a === base || a.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  if (!within(p)) throw fail('path_denied', 'That path is outside the folder you chose.');
  let real = null;
  try { real = fs.realpathSync(p); } catch { /* does not exist yet: check its parent */ }
  if (!real) { try { real = path.join(fs.realpathSync(path.dirname(p)), path.basename(p)); } catch { real = null; } }
  let realBase = base;
  try { realBase = fs.realpathSync(base); } catch { /* missing root is reported by the call */ }
  if (real && !(real === realBase || real.startsWith(realBase.endsWith(path.sep) ? realBase : realBase + path.sep))) throw fail('path_denied', 'That path leads outside the folder you chose.');
  return p;
}

/** Parses the result links of html.duckduckgo.com. */
export function parseDuckDuckGo(html, max = 8) {
  const out = [];
  const decode = (s) => String(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && out.length < max) {
    let url = m[1].replace(/&amp;/g, '&');
    const u = /[?&]uddg=([^&]+)/.exec(url);
    if (u) { try { url = decodeURIComponent(u[1]); } catch { /* keep */ } }
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const rest = html.slice(m.index + m[0].length, m.index + m[0].length + 3000);
    const s = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(rest);
    out.push({ title: decode(m[2]), url, snippet: s ? decode(s[1]).slice(0, 400) : '' });
  }
  return out;
}

const text = (t) => ({ content: [{ type: 'text', text: String(t) }], isError: false });

/**
 * @param {{ settings: () => { folder?: string | null, webSearch?: boolean }, platform?: string, run?: typeof runIO,
 *           fetch?: typeof fetch, spawn?: Function, env?: object }} o
 */
export function createBuiltin(o) {
  const platform = o.platform || process.platform;
  const run = o.run || ((c, a, x) => runIO(c, a, { ...x, spawn: o.spawn }));
  const env = o.env || process.env;
  const root = () => o.settings()?.folder || null;
  const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
  // The caller's signal (a deadline or a stop) reaches every program a tool starts.
  const withSignal = (ctx) => (c, a, x) => run(c, a, { ...x, ...(ctx?.signal ? { signal: ctx.signal } : {}) });

  const tools = [
    {
      name: 'files_list', title: 'List files', description: 'Lists the files and folders in a folder inside the folder the person chose for the assistant.',
      inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'A folder, relative to the chosen folder. Default: the chosen folder itself.' } } },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async call({ path: rel = '.' }) {
        const dir = insideRoot(root(), rel);
        const items = fs.readdirSync(dir, { withFileTypes: true }).slice(0, MAX_LIST).map((d) => {
          let st = null;
          try { st = fs.statSync(path.join(dir, d.name)); } catch { /* broken link */ }
          return { name: d.name, type: d.isDirectory() ? 'folder' : 'file', size: st && !d.isDirectory() ? st.size : undefined, modified: st ? st.mtime.toISOString() : undefined };
        });
        return { content: [{ type: 'text', text: JSON.stringify(items) }], isError: false, structuredContent: { items } };
      }
    },
    {
      name: 'files_read', title: 'Read a file', description: 'Reads a text file inside the chosen folder.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async call({ path: rel }) {
        const p = insideRoot(root(), rel);
        const st = fs.statSync(p);
        if (st.isDirectory()) throw fail('bad_request', 'That is a folder, not a file.');
        const fd = fs.openSync(p, 'r');
        try {
          const buf = Buffer.alloc(Math.min(st.size, MAX_READ));
          fs.readSync(fd, buf, 0, buf.length, 0);
          if (buf.includes(0)) return text(`This is a binary file (${st.size} bytes); it cannot be shown as text.`);
          return text(buf.toString('utf8') + (st.size > MAX_READ ? `\n[only the first ${MAX_READ} bytes of ${st.size}]` : ''));
        } finally { fs.closeSync(fd); }
      }
    },
    {
      name: 'files_write', title: 'Write a file', description: 'Writes a text file inside the chosen folder. Replacing a file that exists needs overwrite: true and a yes from the person.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['path', 'content'] },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      confirm(args) {
        try { const p = insideRoot(root(), args?.path); return exists(p) ? { kind: 'overwrite', reason: 'replaces a file that exists' } : null; } catch { return null; }
      },
      async call({ path: rel, content = '', overwrite = false }) {
        const p = insideRoot(root(), rel);
        if (exists(p) && overwrite !== true) throw fail('exists', 'A file with that name exists. Ask the person, then call again with overwrite: true to replace it.');
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, String(content));
        return text(`Saved ${path.relative(path.resolve(root()), p)} (${Buffer.byteLength(String(content))} bytes).`);
      }
    },
    {
      name: 'files_move', title: 'Move or rename', description: 'Moves or renames a file or folder inside the chosen folder.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['from', 'to'] },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      confirm(args) {
        try { const p = insideRoot(root(), args?.to); return exists(p) ? { kind: 'overwrite', reason: 'replaces a file that exists' } : null; } catch { return null; }
      },
      async call({ from, to, overwrite = false }) {
        const a = insideRoot(root(), from), b = insideRoot(root(), to);
        if (!exists(a)) throw fail('not_found', 'There is nothing at that path.');
        if (exists(b) && overwrite !== true) throw fail('exists', 'Something with that name exists at the destination. Ask the person, then call again with overwrite: true.');
        fs.mkdirSync(path.dirname(b), { recursive: true });
        if (exists(b)) fs.rmSync(b, { recursive: true, force: true });
        fs.renameSync(a, b);
        return text('Moved.');
      }
    },
    {
      name: 'files_delete', title: 'Delete', description: 'Deletes a file or a folder inside the chosen folder. Always asks the person first.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      confirm() { return { kind: 'delete', reason: 'deletes files' }; },
      async call({ path: rel }) {
        const p = insideRoot(root(), rel);
        if (p === path.resolve(root())) throw fail('path_denied', 'The chosen folder itself cannot be deleted from here.');
        if (!exists(p)) throw fail('not_found', 'There is nothing at that path.');
        fs.rmSync(p, { recursive: true, force: true });
        return text('Deleted.');
      }
    },
    {
      name: 'clipboard_read', title: 'Read the clipboard', description: 'Reads the text that is on the clipboard.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async call(_, ctx) { return text(await readClipboard(platform, withSignal(ctx), env)); }
    },
    {
      name: 'clipboard_write', title: 'Copy to the clipboard', description: 'Puts text on the clipboard.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      confirm() { return null; },
      async call({ text: t = '' }, ctx) { await writeClipboard(platform, withSignal(ctx), env, String(t)); return text('Copied.'); }
    },
    {
      name: 'open_url', title: 'Open a web address', description: 'Opens a web address (http or https) in the default browser.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      confirm() { return null; },
      async call({ url }, ctx) {
        const run = withSignal(ctx);
        let u;
        try { u = new URL(String(url)); } catch { throw fail('bad_request', 'That is not a web address.'); }
        if (!['http:', 'https:'].includes(u.protocol)) throw fail('bad_request', 'Only http and https addresses are opened.');
        if (platform === 'win32') await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:HD_URL'], { env: { HD_URL: u.href } });
        else if (platform === 'darwin') await run('open', [u.href]);
        else await run('xdg-open', [u.href]);
        return text(`Opened ${u.href}`);
      }
    },
    {
      name: 'system_info', title: 'System information', description: 'Tells the operating system, processor, memory, free disk space and battery of this computer.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async call(_, ctx) {
        const info = await systemInfo(platform, withSignal(ctx));
        return { content: [{ type: 'text', text: JSON.stringify(info) }], isError: false, structuredContent: info };
      }
    },
    {
      name: 'web_search', title: 'Search the web', description: 'Searches the web with DuckDuckGo and returns titles, links and snippets. This goes to the internet.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      annotations: { readOnlyHint: true, openWorldHint: true },
      internet: true,
      async call({ query }, ctx) {
        if (!o.settings()?.webSearch) throw fail('disabled', 'Web search is off. The person can turn it on in the tool settings.');
        const q = String(query || '').trim().slice(0, 300);
        if (!q) throw fail('bad_request', 'Say what to search for.');
        const f = o.fetch || globalThis.fetch;
        const res = await f(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; hivedesk)', accept: 'text/html' }, signal: ctx?.signal });
        if (!res.ok) throw fail('http_error', `The search did not work (HTTP ${res.status}).`);
        const results = parseDuckDuckGo(await res.text());
        return { content: [{ type: 'text', text: JSON.stringify(results) }], isError: false, structuredContent: { results } };
      }
    }
  ];

  const byName = new Map(tools.map((t) => [t.name, t]));
  return {
    id: BUILTIN_ID,
    /** The tools as an MCP server lists them (web search only when it is on). */
    listTools() {
      const s = o.settings() || {};
      return tools.filter((t) => (t.name !== 'web_search' || s.webSearch) && (!t.name.startsWith('files_') || s.folder)).map(({ name, title, description, inputSchema, annotations, internet }) => ({ name, title, description, inputSchema, annotations, ...(internet ? { internet: true } : {}) }));
    },
    /** A confirmation the call itself needs (delete, overwrite), or null. Undefined: use the general rule. */
    confirmFor(name, args) {
      const t = byName.get(name);
      if (!t) return undefined;
      if (typeof t.confirm === 'function') return t.confirm(args || {});
      return t.annotations?.readOnlyHint ? null : undefined;
    },
    /** @param {{ signal?: AbortSignal }} [ctx] the deadline or stop of this call */
    async callTool(name, args = {}, ctx = {}) {
      const t = byName.get(name);
      if (!t) throw fail('not_found', `no tool called ${name}`);
      try {
        return await t.call(args && typeof args === 'object' ? args : {}, ctx);
      } catch (err) {
        if (ctx.signal?.aborted) throw ctx.signal.reason;
        return { content: [{ type: 'text', text: String(err.message || err) }], isError: true, code: err.code || 'failed' };
      }
    }
  };
}

async function readClipboard(platform, run, env) {
  if (platform === 'win32') return (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw'])).stdout.replace(/\r?\n$/, '');
  if (platform === 'darwin') return (await run('pbpaste', [])).stdout;
  const wayland = env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY;
  const tries = wayland ? [['wl-paste', ['--no-newline']], ['xclip', ['-selection', 'clipboard', '-o']]] : [['xclip', ['-selection', 'clipboard', '-o']], ['xsel', ['--clipboard', '--output']], ['wl-paste', ['--no-newline']]];
  for (const [c, a] of tries) { try { const r = await run(c, a); if (r.code === 0 || r.code == null) return r.stdout; } catch { /* next */ } }
  throw fail('not_installed', wayland ? 'Install wl-clipboard (for example: sudo apt install wl-clipboard) to use the clipboard.' : 'Install xclip (for example: sudo apt install xclip) to use the clipboard.');
}

async function writeClipboard(platform, run, env, t) {
  if (platform === 'win32') { await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$input | Set-Clipboard'], { input: t }); return; }
  if (platform === 'darwin') { await run('pbcopy', [], { input: t }); return; }
  const wayland = env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY;
  const tries = wayland ? [['wl-copy', []], ['xclip', ['-selection', 'clipboard']]] : [['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']], ['wl-copy', []]];
  for (const [c, a] of tries) { try { const r = await run(c, a, { input: t }); if (r.code === 0 || r.code == null) return; } catch { /* next */ } }
  throw fail('not_installed', wayland ? 'Install wl-clipboard (for example: sudo apt install wl-clipboard) to use the clipboard.' : 'Install xclip (for example: sudo apt install xclip) to use the clipboard.');
}

/** OS, CPU, memory, disk and battery (when the system reports one). */
export async function systemInfo(platform = process.platform, run = runIO, home = os.homedir()) {
  const cpus = os.cpus() || [];
  const info = {
    os: { platform, release: os.release(), type: os.type(), arch: os.arch(), hostname: os.hostname() },
    cpu: { model: cpus[0]?.model?.trim() || null, cores: cpus.length },
    memory: { totalBytes: os.totalmem(), freeBytes: os.freemem() },
    disk: null,
    battery: null,
    uptimeSeconds: Math.round(os.uptime())
  };
  try {
    const s = fs.statfsSync(home);
    info.disk = { path: home, totalBytes: s.blocks * s.bsize, freeBytes: s.bavail * s.bsize };
  } catch { /* not reported */ }
  try {
    if (platform === 'linux') {
      const dir = '/sys/class/power_supply';
      const bat = fs.readdirSync(dir).find((d) => /^BAT/i.test(d));
      if (bat) info.battery = { percent: Number(fs.readFileSync(path.join(dir, bat, 'capacity'), 'utf8').trim()), status: fs.readFileSync(path.join(dir, bat, 'status'), 'utf8').trim().toLowerCase() };
    } else if (platform === 'darwin') {
      const r = await run('pmset', ['-g', 'batt']);
      const m = /(\d+)%;\s*([\w ]+);/.exec(r.stdout);
      if (m) info.battery = { percent: Number(m[1]), status: m[2].trim().toLowerCase() };
    } else if (platform === 'win32') {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress)']);
      const b = r.stdout.trim() ? JSON.parse(r.stdout) : null;
      if (b && b.EstimatedChargeRemaining != null) info.battery = { percent: Number(b.EstimatedChargeRemaining), status: b.BatteryStatus === 2 ? 'charging' : 'discharging' };
    }
  } catch { /* no battery, or it is not reported */ }
  return info;
}
