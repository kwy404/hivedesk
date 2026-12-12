// Reminders and scheduled tasks of the chat, run on this computer: "todo dia às 8h me manda um resumo das minhas
// anotações", "remind me in 10 minutes to drink water". A reminder either just says its text or asks the model
// (ask: true) and delivers the answer. When one is due the engine sends the live frame reminder.fired, which
// the chat shows as a notification and a message, and the paired phone receives through the same live frames.
// Saved in <home>/reminders.json. parseWhen and nextRun are pure (tested with a fixed clock).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const UNIT = [
  [/^(s|sec|secs|second|seconds|seg|segs|segundo|segundos|seconde|secondes|sekunde|sekunden|secondo|secondi)$/, 1000],
  [/^(m|min|mins|minute|minutes|minuto|minutos|minuten|minuti)$/, 60_000],
  [/^(h|hr|hrs|hour|hours|hora|horas|heure|heures|stunde|stunden|ora|ore)$/, 3_600_000],
  [/^(d|day|days|dia|dias|jour|jours|tag|tage|giorno|giorni)$/, 86_400_000]
];
const DAILY = /\b(every ?day|daily|each day|todo(?:s os)? dias?|diariamente|cada dia|todos los dias|chaque jour|tous les jours|jeden tag|taglich|ogni giorno|tutti i giorni)\b/;
const TOMORROW = /\b(tomorrow|amanha|manana|demain|morgen|domani)\b/;
const IN = /\b(?:in|em|daqui a|dentro de|en|dans|tra|fra)\s+(\d{1,4})\s*([a-z]+)\b/;
// 8h, 8:30, 8h30, 8 am, 20.15, "as 8", "at 8", "a las 8", "um 8", "alle 8"
const AT = /(?:\b(?:at|as|às|a las|a la|um|alle|a|à)\s+)?\b(\d{1,2})(?:(?:h|:|\.)(\d{2})?\s*(?:h|uhr)?|\s*(am|pm)|\s*(?:h|uhr|horas?)\b)/;

/**
 * When a reminder text asks for: { kind: 'once', at } | { kind: 'daily', hour, minute } | null.
 * @param {string} text
 * @param {number} [now]
 */
export function parseWhen(text, now = Date.now()) {
  const t = fold(text).replace(/\s+/g, ' ');
  const rel = IN.exec(t);
  if (rel) {
    const unit = UNIT.find(([re]) => re.test(rel[2]));
    if (unit) return { kind: 'once', at: now + Number(rel[1]) * unit[1] };
  }
  const m = AT.exec(t.replace(DAILY, ' ').replace(TOMORROW, ' '));
  let hour = null;
  let minute = 0;
  if (m) {
    hour = Number(m[1]);
    minute = m[2] ? Number(m[2]) : 0;
    if (m[3] === 'pm' && hour < 12) hour += 12;
    if (m[3] === 'am' && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) hour = null;
  }
  if (DAILY.test(t)) return { kind: 'daily', hour: hour ?? 8, minute: hour == null ? 0 : minute };
  if (hour == null) return null;
  const d = new Date(now);
  d.setHours(hour, minute, 0, 0);
  if (TOMORROW.test(t)) d.setDate(d.getDate() + 1);
  else if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return { kind: 'once', at: d.getTime() };
}

/** The next time a reminder runs after `now` (null when a one time reminder already ran). */
export function nextRun(when, now = Date.now(), lastRun = 0) {
  if (!when) return null;
  if (when.kind === 'once') return lastRun ? null : Number(when.at);
  if (when.kind === 'daily') {
    const d = new Date(now);
    d.setHours(Number(when.hour) || 0, Number(when.minute) || 0, 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return null;
}

/** Whether the text asks the model for something (a summary, a list) rather than only a nudge. */
export function wantsAnswer(text) {
  return /\b(resum|summar|resumen|resume|zusammenfass|riassun|list|lista|liste|plan|ideia|idea|news|noticia|explica|explain|escreve|write|manda|send|envia|gera|make)/.test(fold(text));
}

/** The reminder's own words without the "when" part ("todo dia às 8h me manda X" -> "me manda X"). */
export function stripWhen(text) {
  const s = String(text || '').trim();
  const cut = fold(s).replace(DAILY, (x) => ' '.repeat(x.length)).replace(TOMORROW, (x) => ' '.repeat(x.length)).replace(IN, (x) => ' '.repeat(x.length)).replace(AT, (x) => ' '.repeat(x.length));
  let out = '';
  for (let i = 0; i < s.length; i++) out += cut[i] === ' ' && fold(s[i]) !== ' ' ? ' ' : s[i];
  out = out.replace(/^\s*(?:me lembr[ae]|lembr[ae]-?me|remind me|recuerdame|rappelle-moi|erinnere mich|ricordami)\s*(?:de|to|que|a)?\s*/i, '').replace(/\s+/g, ' ').replace(/^[,.;:\s]+|[,.;:\s]+$/g, '');
  return out || s;
}

/**
 * The reminders of this computer.
 * @param {{ home: string, live?: (type: string, data: object) => void, run?: (r: object, signal: AbortSignal) => Promise<string>, now?: () => number, tickMs?: number, log?: (s: string) => void }} o
 */
export function createReminders(o) {
  const file = path.join(o.home, 'reminders.json');
  const now = o.now || Date.now;
  let list = [];
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')).reminders || []; } catch { list = []; }
  const running = new Set();
  const save = () => {
    try { fs.mkdirSync(o.home, { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ reminders: list }, null, 1)); fs.renameSync(tmp, file); } catch (err) { o.log?.(`reminders not saved: ${err.message}`); }
  };
  const pub = (r) => ({ ...r });

  function add(d = {}) {
    const text = String(d.text || d.title || '').trim().slice(0, 500);
    const when = d.when && typeof d.when === 'object' ? clean(d.when) : parseWhen(text, now());
    if (!when) throw Object.assign(new Error('When? Say a time like "at 8 am", "in 10 minutes" or "every day at 8".'), { code: 'bad_request' });
    const title = String(d.title || stripWhen(text)).trim().slice(0, 200) || text;
    const r = {
      id: `rm_${now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, title, prompt: String(d.prompt || title).slice(0, 2000),
      ask: typeof d.ask === 'boolean' ? d.ask : wantsAnswer(title), when, convId: d.convId ? String(d.convId).slice(0, 80) : null,
      lang: d.lang ? String(d.lang).slice(0, 10) : null, enabled: true, created: now(), lastRun: 0, next: 0, last: null
    };
    r.next = nextRun(r.when, now());
    list.push(r);
    save();
    o.live?.('reminder.changed', { id: r.id });
    return pub(r);
  }

  function clean(w) {
    if (w.kind === 'daily') return { kind: 'daily', hour: Math.min(23, Math.max(0, Math.floor(Number(w.hour) || 0))), minute: Math.min(59, Math.max(0, Math.floor(Number(w.minute) || 0))) };
    if (w.kind === 'once' && Number(w.at) > 0) return { kind: 'once', at: Number(w.at) };
    return null;
  }

  function update(d = {}) {
    const r = list.find((x) => x.id === d.id);
    if (!r) throw Object.assign(new Error('no such reminder'), { code: 'not_found' });
    if (typeof d.enabled === 'boolean') r.enabled = d.enabled;
    if (typeof d.title === 'string' && d.title.trim()) r.title = d.title.trim().slice(0, 200);
    if (d.when) { const w = clean(d.when); if (w) { r.when = w; r.lastRun = 0; } }
    r.next = r.enabled ? nextRun(r.when, now(), r.when.kind === 'once' ? r.lastRun : 0) : null;
    save();
    o.live?.('reminder.changed', { id: r.id });
    return pub(r);
  }

  function remove(id) {
    const n = list.length;
    list = list.filter((x) => x.id !== id);
    if (list.length !== n) { save(); o.live?.('reminder.changed', { id }); }
    return list.length !== n;
  }

  /** Runs one reminder now: the model's answer for a task, the title for a nudge; then the live frame. */
  async function fire(r, { manual = false } = {}) {
    if (running.has(r.id)) return null;
    running.add(r.id);
    const at = now();
    let text = r.title;
    let error = null;
    try {
      if (r.ask && o.run) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10 * 60_000);
        try { text = String(await o.run(r, ctrl.signal) || '').trim() || r.title; } finally { clearTimeout(timer); }
      }
    } catch (err) { error = String(err?.message || err).slice(0, 300); }
    finally { running.delete(r.id); }
    if (!manual || r.when.kind === 'once') r.lastRun = at;
    r.last = { at, text: text.slice(0, 4000), error };
    r.next = r.enabled ? nextRun(r.when, Math.max(now(), at), r.lastRun) : null;
    if (r.when.kind === 'once' && r.lastRun) r.enabled = false;
    save();
    const out = { id: r.id, title: r.title, text, error, at, convId: r.convId, ask: r.ask };
    o.live?.('reminder.fired', out);
    return out;
  }

  /** Every due reminder (once a minute and at start; one missed while the computer was off runs at start). */
  async function tick() {
    const t = now();
    for (const r of list) {
      if (!r.enabled || !r.next || r.next > t) continue;
      await fire(r);
    }
  }

  const timer = setInterval(() => { tick().catch((err) => o.log?.(`reminders: ${err.message}`)); }, o.tickMs || 15_000);
  timer.unref?.();
  setTimeout(() => tick().catch(() => {}), 2000).unref?.();

  return {
    list: () => list.map(pub).sort((a, b) => (a.next || Infinity) - (b.next || Infinity)),
    add, update, remove, tick,
    run: async (id) => { const r = list.find((x) => x.id === id); if (!r) throw Object.assign(new Error('no such reminder'), { code: 'not_found' }); return fire(r, { manual: true }); },
    close() { clearInterval(timer); }
  };
}
