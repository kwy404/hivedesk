// The in-world apps of Chirp, loaded by the core's plug-in (src/chirp/plugin.js) next to social and econ:
// Prive (creator subscriptions), the .hive web (fictional sites in an in-app browser) and Rumo / Panela (rides
// and delivery). Fictional money (F$) through the Favo bank, original brands only, Adult mode from chirp-social.
// Commands (the person at this computer only; errors carry a code the window translates as apps.err.<code>):
//   prive.state {}  prive.page { id }  prive.subscribe { id, code? }  prive.cancel { id }  prive.tip { id, amount }
//   prive.unlock { postId }  prive.like { postId }  prive.dm { id, text }  prive.become { niche, price, bio }
//   prive.publish { caption, ppv?, imageId?, kind?, adult? }  prive.promo { kind, text?, pct? }  prive.block { fanId }
//   prive.report { botId }  prive.resolve { link }
//   hiveweb.state {}  hiveweb.open { domain, path? } -> { html, status, info }  hiveweb.bookmark { domain, on }
//   hiveweb.buy { domain, id }  hiveweb.form { domain, fields }  hiveweb.report { domain }  hiveweb.domain.buy { domain }
//   hiveweb.template { domain, template, title?, tagline?, about?, products? }  hiveweb.host { domain, files? | folder? }
//   hiveweb.appeal { domain }  hiveweb.share { domain, text? }  hiveweb.analytics { domain }  hiveweb.time { domain, ms }
//   go.state {}  go.menu { id }  go.quote { restaurantId, items, code?, tip? }  go.order { restaurantId, items, code?, tip? }
//   go.ride.quote { from, to, kind?, code? }  go.ride { from, to, kind?, code? }  go.cancel { id }  go.complain { id, reason }
//   go.rate { id, stars, text?, tip? }  go.chat { id, text }  go.home { place }  go.driver { on, vehicle? }
//   go.offer { id, accept }  go.kitchen.open { name, cuisine, dark, menu? }  go.kitchen.act { id, action }
// Route: GET /api/chirp/hiveweb?d=<domain>&p=<path> serves a .hive page with a sandbox CSP (no network at all).
// Live frames: apps.prive, apps.go, chirp.money, chirp.notify (kind 'apps', key apps.n.*).
import path from 'node:path';
import { createCtx, fail } from './util.js';
import { createPrive } from './prive.js';
import { createWeb } from './web.js';
import { createGo } from './go.js';

/** The open world's web, for the one route (registered once for every world). */
let currentWeb = null;
let routed = false;
const CSP = "sandbox allow-scripts allow-forms; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

/**
 * @param {any} a the chirp object, or the plug-in args { chirp, server, config: { home }, image, handlers }
 * @param {object} [b] options for tests: { adult: () => boolean, seed, now, home }
 */
export default async function createApps(a, b = {}) {
  const chirp = a?.chirp && !a.characters ? a.chirp : a;
  const o = a?.chirp && !a.characters ? { ...a, ...b } : b;
  if (!chirp?.characters) throw fail('bad_request', 'The apps need the Chirp world.');
  const home = o.home || o.config?.home || null;
  const ctx = createCtx(chirp, { handlers: o.handlers, image: o.image, adult: o.adult, now: o.now, seed: o.seed });
  await ctx.refreshAdult();
  const prive = createPrive(ctx);
  const web = createWeb(ctx, { dir: home ? path.join(home, 'chirp', 'apps') : null });
  const go = createGo(ctx);
  currentWeb = web;
  // Adult mode can change at any time: check again on every settings change
  chirp.on?.('settings', () => { ctx.refreshAdult().catch(() => {}); });

  const wrap = (fn) => async (d = {}) => {
    await ctx.refreshAdult();
    try { return await fn(d || {}); } catch (err) {
      if (err?.code && !String(err.message).startsWith('apps.err.')) throw Object.assign(new Error(`apps.err.${err.code}`), { code: err.code });
      throw err;
    }
  };
  const commands = {
    'prive.state': () => prive.state(),
    'prive.page': (d) => prive.page(d),
    'prive.subscribe': (d) => prive.subscribe(d),
    'prive.cancel': (d) => prive.cancel(d),
    'prive.tip': (d) => prive.tip(d),
    'prive.unlock': (d) => prive.unlock(d),
    'prive.like': (d) => prive.like(d),
    'prive.dm': (d) => prive.dm(d),
    'prive.become': (d) => prive.become(d),
    'prive.publish': (d) => prive.publish(d),
    'prive.promo': (d) => prive.promo(d),
    'prive.block': (d) => prive.blockFan(d),
    'prive.report': (d) => prive.report(d),
    'prive.resolve': (d) => prive.resolve(d),
    'hiveweb.state': () => web.state(),
    'hiveweb.open': (d) => { const r = web.page(d.domain, d.path); let info = null; try { info = web.visit({ domain: d.domain, path: d.path }); } catch { /* a missing site */ } return { ...r, info }; },
    'hiveweb.bookmark': (d) => web.bookmark(d),
    'hiveweb.buy': (d) => web.buy(d),
    'hiveweb.form': (d) => web.form(d),
    'hiveweb.report': (d) => web.report(d),
    'hiveweb.domain.buy': (d) => web.buyDomain(d),
    'hiveweb.template': (d) => web.fromTemplate(d),
    'hiveweb.host': (d) => web.hostFiles(d),
    'hiveweb.appeal': (d) => web.appeal(d),
    'hiveweb.share': (d) => web.share(d),
    'hiveweb.analytics': (d) => web.analytics(d),
    'hiveweb.time': (d) => { const s = web.W.sites[String(d.domain || '')]; if (s && s.owner !== 'me') s.stats.secs += Math.min(600, Math.round((Number(d.ms) || 0) / 1000)); return {}; },
    'go.state': () => go.state(),
    'go.menu': (d) => go.menu(d),
    'go.quote': (d) => go.quote(d),
    'go.order': (d) => go.placeFood(d),
    'go.ride.quote': (d) => go.rideQuote(d),
    'go.ride': (d) => go.placeRide(d),
    'go.cancel': (d) => go.cancel(d),
    'go.complain': (d) => go.complain(d),
    'go.rate': (d) => go.rate(d),
    'go.chat': (d) => go.chat(d),
    'go.home': (d) => go.setHome(d),
    'go.driver': (d) => go.driverOn(d),
    'go.offer': (d) => go.answerOffer(d),
    'go.kitchen.open': (d) => go.openKitchen(d),
    'go.kitchen.act': (d) => go.kitchenAct(d)
  };

  // the in-app browser's page route, token only (the server checks it), with a sandbox that allows no network
  const route = o.server?.route;
  if (route && !routed) {
    routed = true;
    route('GET', '/api/chirp/hiveweb', (req, res, url) => {
      const r = currentWeb ? currentWeb.page(url.searchParams.get('d') || '', url.searchParams.get('p') || '/') : { status: 503, html: '' };
      res.writeHead(r.status || 200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
      res.end(r.html || '');
    });
  }

  const mod = {
    name: 'apps',
    prive, web, go, ctx,
    commands(register) { for (const [name, fn] of Object.entries(commands)) register(name, wrap(fn)); },
    /** Direct access for tests. */
    call(name, data) { const fn = commands[name]; if (!fn) throw fail('not_found', `Unknown command ${name}.`); return wrap(fn)(data); },
    async tick(_sim, at) {
      const t = Number(at) || ctx.now();
      await ctx.refreshAdult();
      for (const part of [prive, web, go]) { try { part.tick(t); } catch (err) { console.warn('[chirp.apps]', err?.message); } }
    },
    flush: () => ctx.flush()
  };
  return mod;
}
