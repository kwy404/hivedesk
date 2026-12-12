// What routines do, connected to the rest of the app. Each action gets (action, ctx) from the engine
// (src/routines/engine.js) and returns { text?, file?, model? }. In a dry run nothing leaves the computer and
// nothing is written: the action says what it would do. Commands of other parts run as the person at this
// computer (deps.run), so their own checks, confirmations and content rules still apply.
//   notify  the computer (live frame routines.notify: the window shows it and the desktop shell shows a native
//           notification with Abrir and Adiar) and the paired phone (its notice channel), held in quiet hours
//   quote   prices of symbols with source, time and delay, then notify
//   ask     a model answer (the chat, with live data) then notify; the model loads only now
//   speak, report (PDF, DOCX...), sheet (CSV or XLSX row), image, video, music, dev (a coding task on a folder),
//   control (PC control with its own confirmations; the routine must allow it), mcp (a connector tool),
//   webhook, script (the sandbox), mission, chirp (a post in the AI world), open, routine (run another one)
import fs from 'node:fs';
import path from 'node:path';
import { checkContent } from '../policy/content.js';
import { DISCLAIMER } from '../markets/index.js';
import { workbookXlsx } from '../files/xlsx.js';
import { expandHome } from './pc.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const cut = (s, n) => String(s ?? '').slice(0, n);

/** "R$ 5,43", "US$ 90.123,00" in the person's language. */
export function money(v, cur, lang = 'pt-BR') {
  if (v == null || !Number.isFinite(Number(v))) return '?';
  if (!cur || cur === '%') return `${new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(v)}${cur === '%' ? '%' : ''}`;
  try { return new Intl.NumberFormat(lang, { style: 'currency', currency: cur, maximumFractionDigits: Math.abs(v) < 1 ? 6 : 2 }).format(v); } catch { return `${v} ${cur}`; }
}

/** One line per quote for a notification: "Bitcoin: US$ 90.000,00 (+2,1%) - CoinGecko, 10:00, atraso 1 min". */
export function quoteLine(q, lang = 'pt-BR') {
  const pct = q.changePct == null ? '' : ` (${q.changePct > 0 ? '+' : ''}${new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(q.changePct)}%)`;
  const time = q.at ? new Date(q.at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : '';
  const delay = q.delayMin ? `, ${lang.startsWith('pt') ? 'atraso' : 'delay'} ${q.delayMin} min` : '';
  return `${q.name || q.symbol}: ${money(q.price, q.unit === '% a.a.' || q.currency === '%' ? '%' : q.currency, lang)}${pct} (${q.source}${time ? `, ${time}` : ''}${delay}${q.stale ? (lang.startsWith('pt') ? ', sem conexao: ultimo valor' : ', offline: last value') : ''})`;
}

/**
 * @param {{
 *   run: (type: string, data: object) => Promise<any>, live: (type: string, data: object) => void,
 *   markets?: object, chat?: { send: Function }, phone?: () => any, runJs?: Function, mcp?: object, fetch?: typeof fetch,
 *   home?: string, lang?: () => string, routines?: () => object, log?: (s: string) => void
 * }} deps
 */
export function createActions(deps) {
  const lang = () => deps.lang?.() || 'pt-BR';
  let seq = 0;

  function toPhone(title, text) {
    let sent = 0;
    try {
      const ph = deps.phone?.();
      const hub = ph?.hub;
      if (!hub) return 0;
      for (const p of hub.phones?.() || []) {
        if (p.grants && p.grants['phone.notify'] === false) continue;
        sent += hub.sendTo(p.deviceId, 'notice', { kind: 'routine', title: cut(title, 80), text: cut(text, 400) }) || 0;
      }
    } catch { /* no phone */ }
    return sent;
  }

  async function notify(a, ctx) {
    const title = ctx.render(a.title || ctx.routine.name);
    const text = ctx.render(a.text || '{{output}}') || ctx.vars.output || ctx.routine.name;
    if (ctx.dryRun) return { text: `${title}: ${text}` };
    if (ctx.quiet) { ctx.hold({ title, text }); return { text, held: true }; }
    const id = `n${Date.now().toString(36)}${(++seq).toString(36)}`;
    if (a.pc !== false) deps.live('routines.notify', { id, routineId: ctx.routine.id, title: cut(title, 120), text: cut(text, 2000), file: ctx.vars.file || null, at: new Date().toISOString(), actions: ['open', 'snooze'] });
    const phones = a.phone === false ? 0 : toPhone(title, text);
    return { text, phones };
  }

  async function ask(a, ctx) {
    const prompt = ctx.render(a.prompt || ctx.routine.text || ctx.routine.name);
    const verdict = checkContent(prompt, { kind: 'text' });
    if (verdict.blocked) throw fail('refused', verdict.message || 'refused');
    if (ctx.dryRun) return { text: `(${lang().startsWith('pt') ? 'perguntaria ao assistente' : 'would ask the assistant'}) ${prompt}` };
    if (!deps.chat?.send) throw fail('unsupported', 'the chat is not available');
    const res = await deps.chat.send({ reqId: `rt-${ctx.routine.id}-${Date.now().toString(36)}`, messages: [{ role: 'user', content: prompt }], lang: ctx.routine.lang || lang(), effort: 'fast' });
    const text = String(res?.text || '').trim();
    if (!text) throw fail('model_failed', 'the assistant gave no answer');
    return { text, model: true };
  }

  const A = {
    notify,
    async notifyDigest(d) {
      const items = d.items || [];
      if (!items.length) return {};
      const title = lang().startsWith('pt') ? `${items.length} avisos do horario silencioso` : `${items.length} notices from quiet hours`;
      const text = items.slice(-8).map((x) => `${x.title}: ${x.text}`).join('\n');
      deps.live('routines.notify', { id: `digest-${Date.now().toString(36)}`, title, text: cut(text, 2000), at: new Date().toISOString(), actions: ['open'] });
      toPhone(title, text);
      return {};
    },
    async quote(a, ctx) {
      if (!deps.markets) throw fail('unsupported', 'markets are not available');
      const lines = [];
      for (const s of (a.symbols || []).slice(0, 8)) {
        try { lines.push(quoteLine(await deps.markets.quote(s), lang())); } catch (err) { lines.push(`${s}: ${err.code === 'offline' ? (lang().startsWith('pt') ? 'sem conexao' : 'offline') : err.message}`); }
      }
      const text = `${lines.join('\n')}\n${lang().startsWith('pt') ? DISCLAIMER : 'information, not investment advice'}`;
      ctx.vars.output = text;
      if (a.notify === false) return { text };
      await notify({ title: ctx.routine.name, text, ...(a.notify && typeof a.notify === 'object' ? a.notify : {}) }, { ...ctx, render: (x) => x });
      return { text };
    },
    async ask(a, ctx) {
      const r = await ask(a, ctx);
      if (a.notify !== false && !ctx.dryRun) await notify({ title: ctx.routine.name, text: r.text }, { ...ctx, render: (x) => x });
      return r;
    },
    async speak(a, ctx) {
      const text = ctx.render(a.text || '{{output}}') || ctx.routine.name;
      if (ctx.dryRun || ctx.quiet) return { text: ctx.quiet ? '' : `(fala) ${text}` };
      deps.live('routines.speak', { routineId: ctx.routine.id, text: cut(text, 1500), voice: a.voice || null });
      return { text };
    },
    async report(a, ctx) {
      const r = a.prompt ? await ask(a, ctx) : { text: ctx.vars.output || '' };
      const format = ['pdf', 'docx', 'md', 'html', 'txt', 'xlsx', 'pptx'].includes(a.format) ? a.format : 'pdf';
      const name = ctx.render(a.name || `${ctx.routine.name} {{date}}`).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
      if (ctx.dryRun) return { text: `(${format}) ${name}` };
      const file = await deps.run('files.make', { format, name, title: name, content: r.text, lang: lang(), ...(a.template ? { template: a.template } : {}) });
      ctx.vars.file = file;
      return { text: r.text, file, model: !!r.model };
    },
    async sheet(a, ctx) {
      const target = path.resolve(expandHome(ctx.render(a.path || `~/Documents/${ctx.routine.name}.xlsx`)));
      const values = (a.values?.length ? a.values : ['{{date}}', '{{time}}', '{{label}}', '{{value}}']).map((v) => {
        const s = ctx.render(v);
        return s !== '' && Number.isFinite(Number(s)) ? Number(s) : s;
      });
      if (ctx.dryRun) return { text: `${target}: ${values.join(' | ')}` };
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (/\.csv$/i.test(target)) {
        const line = values.map((v) => (typeof v === 'number' ? String(v) : `"${String(v).replace(/"/g, '""')}"`)).join(',');
        if (!fs.existsSync(target) && a.columns?.length) fs.appendFileSync(target, `${a.columns.map((c) => `"${c}"`).join(',')}\n`);
        fs.appendFileSync(target, `${line}\n`);
      } else {
        // the rows live in a JSON beside the workbook, so the workbook is written again whole each time
        const store = `${target}.rows.json`;
        let rows = [];
        try { rows = JSON.parse(fs.readFileSync(store, 'utf8')); } catch { rows = []; }
        rows.push(values);
        rows = rows.slice(-5000);
        fs.writeFileSync(store, JSON.stringify(rows));
        const columns = a.columns?.length ? a.columns : values.map((_, i) => ['Data', 'Hora', 'Item', 'Valor'][i] || `C${i + 1}`);
        fs.writeFileSync(target, workbookXlsx({ sheets: [{ name: cut(a.sheet || 'Rotina', 30), columns, rows }] }).bytes);
      }
      return { text: `${path.basename(target)}: ${values.join(' | ')}`, file: { path: target } };
    },
    async image(a, ctx) {
      const prompt = ctx.render(a.prompt);
      if (ctx.dryRun) return { text: prompt };
      const r = await deps.run('image.generate', { prompt, count: 1, ...(a.size ? { size: a.size } : {}) });
      if (r?.refused || r?.blocked) throw fail('refused', r.message || 'refused');
      return { text: prompt, file: r?.images?.[0] || r?.items?.[0] || null, model: true };
    },
    async video(a, ctx) {
      const prompt = ctx.render(a.prompt);
      if (ctx.dryRun) return { text: prompt };
      const r = await deps.run('video.make', { text: prompt, prompt, seconds: a.seconds || 8 });
      return { text: prompt, file: r?.video || r || null, model: true };
    },
    async music(a, ctx) {
      const prompt = ctx.render(a.prompt);
      if (ctx.dryRun) return { text: prompt };
      const r = await deps.run('music.generate', { prompt, seconds: a.seconds || 30 });
      return { text: prompt, file: r?.file || r || null, model: true };
    },
    async dev(a, ctx) {
      const task = ctx.render(a.task);
      const folder = expandHome(a.folder || '');
      if (!folder) throw fail('bad_request', 'a Dev task needs a folder');
      if (ctx.dryRun) return { text: `${folder}: ${task}` };
      const r = await deps.run('code.longrun.start', { root: folder, folder, dir: folder, request: task });
      return { text: `${task} (${folder})`, output: r, model: true };
    },
    async control(a, ctx) {
      const task = ctx.render(a.task || (a.app ? `abrir ${a.app}` : ''));
      if (ctx.dryRun) return { text: task };
      const r = await deps.run('control.start', { task, goal: task, confirm: a.confirm !== false });
      return { text: task, output: r, model: true };
    },
    async mcp(a, ctx) {
      if (!deps.mcp?.call) throw fail('unsupported', 'connectors are not available');
      const args = JSON.parse(ctx.render(JSON.stringify(a.args || {})));
      if (ctx.dryRun) return { text: `${a.server}/${a.tool} ${JSON.stringify(args).slice(0, 200)}` };
      const list = await Promise.resolve(deps.mcp.allTools?.()).catch(() => null);
      const tool = (list?.tools || []).find((t) => (t.server === a.server || t.serverId === a.server || t.serverName === a.server) && (t.name === a.tool || t.id === a.tool));
      const r = await deps.mcp.call({ toolId: tool?.id || tool?.toolId || `${a.server}:${a.tool}`, args });
      const text = typeof r === 'string' ? r : (r?.content || []).map((c) => c.text || '').join('\n') || 'ok';
      return { text: cut(text, 2000) };
    },
    async webhook(a, ctx) {
      if (ctx.routine.options?.permissions?.webhook === false) throw fail('forbidden', 'webhooks are off for this routine');
      const url = ctx.render(a.url);
      const body = a.body ? ctx.render(typeof a.body === 'string' ? a.body : JSON.stringify(a.body)) : JSON.stringify({ routine: ctx.routine.name, value: ctx.vars.value ?? null, label: ctx.vars.label || '', text: ctx.vars.output || '', at: new Date().toISOString() });
      if (ctx.dryRun) return { text: `${a.method || 'POST'} ${url}` };
      const f = deps.fetch || globalThis.fetch;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      try {
        const res = await f(url, { method: a.method || 'POST', headers: { 'content-type': 'application/json', ...(a.headers || {}) }, body: a.method === 'GET' ? undefined : body, signal: ctrl.signal });
        if (!res.ok) throw fail('webhook_failed', `the address answered ${res.status}`);
        return { text: `${res.status} ${cut(await res.text().catch(() => ''), 300)}` };
      } finally { clearTimeout(timer); }
    },
    async script(a, ctx) {
      if (ctx.routine.options?.permissions?.script === false) throw fail('forbidden', 'scripts are off for this routine');
      if (!deps.runJs) throw fail('unsupported', 'the sandbox is not available');
      const input = JSON.stringify({ value: ctx.vars.value ?? null, label: ctx.vars.label || '', text: ctx.vars.output || '', items: ctx.payload?.items || [] });
      const code = `const input = ${input};\n${a.code || ''}`;
      if (ctx.dryRun) return { text: `${(a.code || '').split('\n').length} lines` };
      const r = await deps.runJs(code, { timeoutMs: 10000 });
      if (!r.ok) throw fail('script_failed', r.error || 'the script failed');
      return { text: cut([r.output, r.result].filter((x) => x != null && x !== '').join('\n'), 4000) };
    },
    async mission(a, ctx) {
      const goal = ctx.render(a.goal);
      if (ctx.dryRun) return { text: goal };
      const r = await deps.run('matrix.start', { goal });
      return { text: goal, output: r?.mission?.id || null, model: true };
    },
    async chirp(a, ctx) {
      const text = ctx.render(a.text || '{{output}}');
      if (ctx.dryRun) return { text };
      const r = await deps.run('chirp.post', { authorId: a.as || 'me', text: cut(text, 1000), kind: 'text', tab: 'feed' });
      return { text, output: r?.id || r?.post?.id || null };
    },
    async open(a, ctx) {
      const target = ctx.render(a.target);
      if (ctx.dryRun) return { text: target };
      deps.live('routines.open', { routineId: ctx.routine.id, target });
      return { text: target };
    },
    async routine(a, ctx) {
      if (ctx.dryRun) return { text: a.id };
      const r = await deps.routines?.()?.runNow(a.id);
      return { text: r?.steps?.map((s) => s.text).filter(Boolean).join('\n') || '' };
    }
  };
  return A;
}
