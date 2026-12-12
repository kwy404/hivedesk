// The world plug-in: live lookups and the clock for the chat (src/world/index.js), and the world.* commands of
// the settings page and the chat cards. Commands are for the person at this computer only.
//   world.state {}                                  -> { settings, device, clock, cached }
//   world.settings { live?, location?, city? }       -> settings (location: off | auto | city)
//   world.lookup { tool, args?, lang? }              -> { card, text } or { error: { code, message } }
//   world.location.set { lat, lon, accuracy?, ... }  the device position the window read with permission
//   world.location.forget {}
//   world.context { text?, lang? }                  -> { clock, note, live: { prompt, cards } } (what the chat adds)
import { createWorld } from './index.js';
import { clockPrompt, timeNote } from './clock.js';

export default function worldPlugin({ bus, server, config = {}, fetch: f } = {}) {
  const world = createWorld({ home: config.home || null, fetch: f });
  const changed = () => { try { bus?.live?.('world.changed', world.state()); } catch { /* fine */ } };
  const local = (fn, mutates = false) => async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw Object.assign(new Error('This is for the person at this computer.'), { code: 'forbidden' });
    const r = await fn(d || {});
    if (mutates) changed();
    return r;
  };
  server.command('world.state', local(() => world.state()), { local: true });
  server.command('world.settings', local((d) => world.setSettings(d), true), { local: true });
  server.command('world.location.set', local((d) => world.setDevice(d), true), { local: true });
  server.command('world.location.forget', local(() => world.forgetDevice(), true), { local: true });
  server.command('world.lookup', local(async (d) => {
    try { return await world.lookup(String(d.tool || ''), d.args || {}, { lang: d.lang }); } catch (err) { return { error: { code: err.code || 'failed', message: String(err.message || err) } }; }
  }), { local: true });
  server.command('world.context', local(async (d) => {
    const at = new Date();
    return { clock: clockPrompt(at), note: timeNote(at), live: d.text ? await world.forTurn({ text: String(d.text).slice(0, 2000), lang: d.lang }) : null };
  }), { local: true });
  return world;
}
