// The routines plug-in: the engine (src/routines/engine.js) connected to markets, live info, the chat, the
// phone, connectors, files and the PC, its commands for the Rotinas screen, the chat tools that let the model
// create routines from plain words, and smart suggestions. Commands are for the person at this computer.
//   routines.list {}                         -> { routines, settings }
//   routines.get { id }                      -> { routine, history }
//   routines.create { routine }              -> { routine }         routines.update { id, patch } -> { routine }
//   routines.remove { id }                   -> { removed }         routines.toggle { id, enabled } -> { routine }
//   routines.run { id }                      -> { run }             routines.dryRun { routine } | { id } -> { run }
//   routines.history { id, n? }              -> { runs }
//   routines.parse { text, lang?, model? }   -> { routine, needs, confidence, via }  (nothing saved)
//   routines.fromText { text, lang? }        -> { routine } saved, or { draft, needs } when something is missing
//   routines.templates { profile? }          -> { templates, examples, areas }
//   routines.settings { ...patch }           -> { settings }        (paused, quiet { on, from, to }, catchUp, proactive, tipSeen)
//   routines.cost { id? }                    -> { rows, total }
//   routines.export { ids? }                 -> file object         routines.import { data } -> { routines }
//   routines.event { name, data }            an event from the phone link or another part (phone.charging, render.done...)
//   routines.snooze { title, text, minutes } shows the notice again later
//   routines.autostart { on? }               -> { supported, on, asked }   routines.autostart.dismiss {}
//   routines.suggest.dismiss { key }
// Live: routines.changed, routines.ran, routines.notify, routines.speak, routines.open, routines.settings, routines.suggest
import { createRoutines } from './engine.js';
import { createSources } from './sources.js';
import { createActions } from './actions.js';
import { createPcMonitor } from './pc.js';
import { parseRoutine } from './parse.js';
import { modelRoutine } from './model.js';
import { TEMPLATES, AREAS, examplesFor, profileArea } from './templates.js';
import { createAutostart } from './autostart.js';
import { createSuggester } from './suggest.js';
import { cleanRoutine } from './schema.js';
import { distanceKm } from '../world/sources.js';
import { createOsLocation, CURRENCY } from '../world/oslocation.js';
import { travelNotice } from './travel.js';

const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ bus, server, scheduler?, config: { home }, markets?, world?, chat?, mcp?, phone?: () => any, runJs?, run: (type, data) => Promise<any>, log? }} o
 */
export default function routinesPlugin(o) {
  const { bus, server, config = {} } = o;
  const log = o.log || (() => {});
  const live = (type, data) => { try { bus?.live?.(type, data); } catch { /* no viewers */ } };
  let lang = 'pt-BR';
  let engine = null;
  const sources = createSources({ markets: o.markets, world: o.world, mcp: o.mcp, lang: () => lang });
  const actions = createActions({ run: o.run, live, markets: o.markets, chat: o.chat, phone: o.phone, runJs: o.runJs, mcp: o.mcp, home: config.home, lang: () => lang, routines: () => engine, log });
  engine = createRoutines({
    home: config.home || null, sources, actions, live, log,
    place: async () => { const p = await o.world?.here?.(); return p && Number.isFinite(p.lat) ? { lat: p.lat, lon: p.lon } : null; }
  });
  const autostart = createAutostart({ home: config.home });
  const suggester = createSuggester({ home: config.home });

  /* ---------- PC events, folders, places ---------- */
  const pc = createPcMonitor({ emit: (name, data) => { engine.event(name, data).catch(() => {}); }, log });
  let loginFired = false;
  function rewatch() {
    const list = engine.list().filter((r) => r.enabled);
    const need = { folders: [] };
    for (const r of list) {
      const t = r.trigger;
      if (t.type === 'pc') {
        if (t.event === 'battery_low') need.battery_low = Math.max(need.battery_low || 0, t.pct || 20);
        else if (t.event === 'idle') need.idle = Math.min(need.idle || 600, t.idleMin || 10);
        else if (t.event === 'usb') need.usb = true;
        else if (t.event === 'app_open' || t.event === 'app_close') need.apps = true;
        else if (t.event === 'download_done') need.download = true;
        else if (t.event === 'login') need.login = true;
      }
      if (t.type === 'file') need.folders.push({ dir: t.path || '~/Downloads' });
    }
    const r = pc.watch(need);
    if (r.loginNow && !loginFired) { loginFired = true; setTimeout(() => engine.event('pc.login', {}).catch(() => {}), 5000).unref?.(); }
    placeTimer.on = list.some((x) => x.trigger.type === 'location');
  }
  // arrive at or leave a place: the position the app has (src/world, with permission), checked every 2 minutes
  const inside = new Map();
  const placeTimer = { on: false };
  const placeLoop = setInterval(async () => {
    if (!placeTimer.on || !o.world?.here) return;
    const here = await o.world.here().catch(() => null);
    if (!here || here.via !== 'device' || !Number.isFinite(here.lat)) return;
    for (const r of engine.list()) {
      if (!r.enabled || r.trigger.type !== 'location' || !Number.isFinite(r.trigger.place?.lat)) continue;
      const km = distanceKm(here, r.trigger.place);
      const isIn = km * 1000 <= (r.trigger.place.radiusM || 300) + 50;
      const was = inside.get(r.id);
      inside.set(r.id, isIn);
      if (was === undefined) continue;
      if (isIn !== was) engine.event('location', { routineId: r.id, on: isIn ? 'enter' : 'leave', place: r.trigger.place.name, label: r.trigger.place.name }).catch(() => {});
    }
  }, 120e3);
  placeLoop.unref?.();
  // automatic location from the operating system when the page cannot give one, and travel updates: a notice with
  // the local time, the weather and the money there, and the routine event world.travel (only with location on
  // "automatic" in Settings, the person's permission)
  const osLoc = o.world?.setDevice && o.osLocation !== false ? createOsLocation({
    world: o.world, home: config.home, log, lang: () => lang, fetch: o.fetch, read: o.readOsLocation,
    onTravel: async (tr) => {
      engine.event('world.travel', { text: [tr.to.name, tr.to.country].filter(Boolean).join(', '), label: tr.to.name, value: tr.to.countryCode, from: tr.from?.name || '', to: tr.to.name }).catch(() => {});
      const st = engine.settings();
      if (st.paused || st.proactive === false) return;
      let rate = null;
      const a = CURRENCY[tr.from?.countryCode], b = CURRENCY[tr.to.countryCode];
      if (a && b && a !== b && o.markets?.convert) { try { rate = (await o.markets.convert(1, a, b)).rate; } catch { rate = null; } }
      const n = travelNotice(tr, { lang, rate, homeTz: tr.from?.tz });
      try { await actions.notify({ type: 'notify', title: n.title, text: n.text }, { routine: { id: 'travel', name: n.title }, vars: {}, payload: {}, dryRun: false, quiet: false, hold: () => {}, render: (x) => x, now: Date.now() }); } catch (err) { log(`travel: ${err.message}`); }
    }
  }) : null;
  // the phone's notifications arriving here are a phone event
  try { o.phone?.()?.alerts?.on?.('changed', (c) => { if (c.kind === 'post') engine.event('phone.notification', { deviceId: c.deviceId, text: '' }).catch(() => {}); }); } catch { /* no phone */ }
  // long renders: offer a notice next time, and an event routines can use
  const jobStart = new Map();
  const offLive = bus?.onLive?.((type, data) => {
    if (!/^(video|image|music)\.(progress|job|done|state)$/.test(type)) return;
    const id = data?.jobId || data?.id;
    if (!id) return;
    if (!jobStart.has(id)) jobStart.set(id, Date.now());
    const done = data?.state === 'done' || data?.done === true || type.endsWith('.done');
    if (!done) return;
    const ms = Date.now() - jobStart.get(id);
    jobStart.delete(id);
    engine.event('render.done', { kind: type.split('.')[0], ms, label: data?.title || data?.name || '' }).catch(() => {});
    if (ms > 120e3 && engine.settings().proactive !== false && !engine.list().some((r) => r.trigger.type === 'event' && r.trigger.name === 'render.done')) {
      const key = 'render.done';
      if (suggester.once(key)) live('routines.suggest', { kind: 'render', key, routine: { name: 'Aviso de render', area: 'creator', trigger: { type: 'event', name: 'render.done' }, actions: [{ type: 'notify', title: 'Pronto', text: 'Terminou: {{label}}' }] } });
    }
  });

  /* ---------- commands ---------- */
  const local = (fn) => async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw fail('forbidden', 'Routines are for the person at this computer.');
    if (d?.lang) lang = String(d.lang).slice(0, 10);
    return fn(d || {});
  };
  const cmd = (name, fn) => server.command(name, local(fn), { local: true });
  const after = (x) => { rewatch(); return x; };

  async function fromText(text, l, { save = true } = {}) {
    const now = Date.now();
    let res = parseRoutine(text, { now, lang: l });
    let via = 'parser';
    if ((!res || res.confidence < 0.6) && o.scheduler && o.scheduler.hasBrain !== false) {
      try {
        const turn = ({ messages, options, signal }) => o.scheduler.turn({ workerId: 'chat', noRetry: true, messages, options, signal });
        const m = await modelRoutine(text, { turn, lang: l, now });
        if (m) { res = { ...m, confidence: 0.8 }; via = 'model'; }
      } catch (err) { log(`routines: the model could not read "${String(text).slice(0, 60)}": ${err.message}`); }
    }
    if (!res) return { understood: false };
    const routine = { ...res.routine, lang: l || res.routine.lang };
    if (res.needs.length || !save) return { draft: routine, needs: res.needs, via, confidence: res.confidence };
    const saved = await engine.create(routine);
    rewatch();
    return { routine: saved, via };
  }

  cmd('routines.list', () => ({ routines: engine.list(), settings: engine.settings() }));
  cmd('routines.get', (d) => { const r = engine.get(String(d.id || '')); if (!r) throw fail('not_found', 'no such routine'); return { routine: r, history: engine.history(r.id, 30) }; });
  cmd('routines.create', async (d) => after({ routine: await engine.create(d.routine || d) }));
  cmd('routines.update', async (d) => after({ routine: await engine.update(String(d.id || ''), d.patch || {}) }));
  cmd('routines.remove', (d) => after({ removed: engine.remove(String(d.id || '')) }));
  cmd('routines.toggle', async (d) => after({ routine: await engine.update(String(d.id || ''), { enabled: d.enabled !== false }) }));
  cmd('routines.run', async (d) => ({ run: await engine.runNow(String(d.id || '')) }));
  cmd('routines.dryRun', async (d) => ({ run: await engine.dryRun(d.routine || { id: d.id }) }));
  cmd('routines.history', (d) => ({ runs: engine.history(String(d.id || ''), Math.min(60, Number(d.n) || 30)) }));
  cmd('routines.parse', async (d) => {
    const r = d.model === false ? parseRoutine(String(d.text || ''), { lang: d.lang }) : null;
    if (r) return { routine: r.routine, needs: r.needs, confidence: r.confidence, via: 'parser' };
    const x = await fromText(String(d.text || ''), d.lang, { save: false });
    return x.understood === false ? { routine: null, needs: [], confidence: 0 } : { routine: x.draft, needs: x.needs, confidence: x.confidence, via: x.via };
  });
  cmd('routines.fromText', (d) => fromText(String(d.text || '').slice(0, 600), d.lang));
  cmd('routines.templates', (d) => ({ areas: AREAS, templates: TEMPLATES, examples: examplesFor(profileArea(d.profile)).map((t) => t.id), profile: profileArea(d.profile) }));
  cmd('routines.settings', (d) => {
    const keys = ['paused', 'quiet', 'catchUp', 'proactive', 'tipSeen'];
    const patch = Object.fromEntries(Object.entries(d).filter(([k]) => keys.includes(k)));
    return { settings: Object.keys(patch).length ? engine.setSettings(patch) : engine.settings() };
  });
  cmd('routines.cost', (d) => engine.cost(d.id ? String(d.id) : undefined));
  cmd('routines.export', (d) => engine.exportAll(Array.isArray(d.ids) ? d.ids : undefined));
  cmd('routines.import', async (d) => after({ routines: await engine.importAll(d.data) }));
  cmd('routines.event', async (d) => ({ runs: (await engine.event(String(d.name || ''), d.data || {})).length }));
  cmd('routines.snooze', (d) => {
    const min = Math.min(24 * 60, Math.max(1, Number(d.minutes) || 10));
    const t = setTimeout(() => live('routines.notify', { id: `snz-${Date.now().toString(36)}`, title: String(d.title || '').slice(0, 120), text: String(d.text || '').slice(0, 2000), at: new Date().toISOString(), actions: ['open', 'snooze'], snoozed: true }), min * 60e3);
    t.unref?.();
    return { at: Date.now() + min * 60e3 };
  });
  cmd('routines.autostart', async (d) => (typeof d.on === 'boolean' ? autostart.set(d.on) : autostart.status()));
  cmd('routines.autostart.dismiss', () => autostart.dismiss());
  cmd('routines.suggest.dismiss', (d) => ({ ok: suggester.dismiss(String(d.key || '')) }));

  /* ---------- the chat: suggestions on repeated questions, and the routine tools ---------- */
  const provider = {
    name: 'routines',
    forTurn(a) {
      if (engine.settings().proactive === false) return null;
      const s = suggester.seen(a.text, { hasRoutine: (r) => engine.list().some((x) => JSON.stringify(x.actions) === JSON.stringify(cleanRoutine({ ...r.routine, id: 'x' }).actions)) });
      if (!s) return null;
      return { prompt: 'The user asked this before. After answering, add one short sentence offering to send it automatically every day (the app shows a button for it).', cards: [s], used: ['routine-suggest'], failed: [] };
    },
    chatToolset() {
      const tools = [
        { name: 'create_routine', description: 'Create a routine that runs by itself from the user\'s words, e.g. "todo dia as 10h me manda o preco do BTC", "me avisa se o dolar passar de 6", "lembra de beber agua a cada 2h". Pass the request as text.', params: { text: 'string' } },
        { name: 'list_routines', description: 'List the user\'s routines and when each runs next.', params: {} }
      ];
      return {
        list: () => tools,
        async run(call, ctx = {}) {
          if (call?.tool === 'list_routines') {
            const list = engine.list();
            return { text: list.length ? list.map((r) => `${r.name} (${r.enabled ? 'on' : 'paused'}${r.state.nextRun ? `, next ${new Date(r.state.nextRun).toISOString()}` : ''})`).join('\n') : 'The user has no routines yet.' };
          }
          if (call?.tool === 'create_routine') {
            const text = String(call.args?.text || '').slice(0, 600);
            const r = await fromText(text, ctx.lang || lang);
            if (r.understood === false) return { error: true, text: 'The routine could not be understood. Ask the user when it should run and what it should do.' };
            if (r.draft) return { text: `A draft routine needs: ${r.needs.join(', ')}. Ask the user for it in one sentence; the card lets them finish it.`, card: { kind: 'routine', draft: r.draft, needs: r.needs } };
            return { text: `Routine created and on: "${r.routine.name}". Tell the user it is on, when it runs next${r.routine.state.nextRun ? ` (${new Date(r.routine.state.nextRun).toISOString()})` : ''}, and that it can be paused in Rotinas.`, card: { kind: 'routine', routine: r.routine } };
          }
          return { error: true, text: `There is no tool called ${call?.tool}.` };
        }
      };
    }
  };
  try { o.world?.use?.(provider); } catch { /* no world: no chat suggestions */ }

  engine.start().then((r) => { rewatch(); if (r.caughtUp) log(`routines: caught up ${r.caughtUp} after ${Math.round(r.offFor / 60e3)} min off`); }).catch((err) => log(`routines failed to start: ${err.message}`));

  return {
    engine, autostart, provider,
    pauseAll(on) { return engine.setSettings({ paused: !!on }); },
    close() { clearInterval(placeLoop); offLive?.(); pc.close(); osLoc?.close(); engine.stop(); },
    location: osLoc
  };
}
