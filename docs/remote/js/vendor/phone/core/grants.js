// Copied from ui/phone/core/grants.js by scripts/phone-page.mjs. Edit the source, then run the script.
// What a phone may do on the desktop, one grant per power (docs/1.0/protocol/phone.md section 5).
// The desktop engine enforces this table on every command (src/phone/hub.js); the page and the accept
// dialog only read it to show the right controls. Everything is off by default except phone.status.

export const GRANTS = Object.freeze([
  { name: 'phone.status', on: true },    // the City status, jobs, tasks and the activity feed, live
  { name: 'phone.crew', on: false },     // send requests (the normal refiner flow), chat with a worker, voice input
  { name: 'phone.approve', on: false },  // the full approval cards, approve and reject
  { name: 'phone.control', on: false },  // pause and resume workers, cancel jobs
  { name: 'phone.notify', on: false },   // notifications while the page is open: job done, approval needed
  { name: 'phone.remote', on: false },   // ask for remote desktop; viewing and control are then granted per session (remote.view, remote.control)
  { name: 'phone.input', on: false },    // use the phone as this computer's mouse, keyboard, air mouse and presentation remote
  { name: 'phone.alerts', on: false },   // show the phone's notifications on this computer and answer them here
  { name: 'phone.agent', on: false },    // send tasks to the computer's assistant, watch its screen, answer it and stop it
  { name: 'chirp.read', on: false },     // the Android app: see Chirp (feed, Carreira, Fotos, messages, groups, Favo) and its live updates
  { name: 'chirp.write', on: false },    // the Android app: post, react, message characters, Favo payments and broker orders
  { name: 'phone.routines', on: false }, // the Android app: list, pause and run routines, see their history, phone events as triggers
  { name: 'phone.markets', on: false }   // the Android app: market cards, the watchlist and its price alerts
]);

// The everyday areas the Android app reaches (src/phone/everyday.js runs them as the engine command of the
// same name). Reads and writes are separate grants; routines.event only takes phone.* event names there.
const R = (grant, rate) => (names) => names.map((n) => [n, { grant, rate, quiet: true, everyday: true }]);
const CHIRP_READ = ['chirp.state', 'chirp.feed', 'chirp.thread', 'chirp.profile', 'chirp.notifications', 'chirp.search', 'chirp.trends',
  'chirp.characters', 'chirp.character.get', 'chirp.archetypes', 'chirp.stories', 'chirp.rooms', 'chirp.room', 'chirp.graph', 'chirp.communities',
  'chirp.papers', 'chirp.events', 'chirp.history.days', 'chirp.history.day', 'chirp.recaps', 'chirp.recap',
  'chirp.dm.list', 'chirp.dm.open', 'chirp.group.list', 'chirp.group.open', 'chirp.love.status', 'chirp.love.graph', 'chirp.love.adult.status',
  'chirp.career.profile', 'chirp.career.jobs', 'chirp.career.companies', 'chirp.career.company', 'chirp.career.applications',
  'chirp.photos.feed', 'chirp.photos.grid', 'chirp.photos.stories', 'chirp.photos.view',
  'favo.state', 'favo.score', 'favo.statement', 'favo.dashboard', 'favo.people', 'favo.loan.quote', 'favo.calc',
  'broker.portfolio', 'broker.assets', 'broker.chart', 'broker.quote', 'broker.leaderboard'];
const CHIRP_WRITE = ['chirp.post', 'chirp.react', 'chirp.follow', 'chirp.vote', 'chirp.delete', 'chirp.notifications.read', 'chirp.settings', 'chirp.me.update',
  'chirp.room.join', 'chirp.room.leave', 'chirp.room.say', 'chirp.community.join',
  'chirp.dm.send', 'chirp.dm.read', 'chirp.dm.mute', 'chirp.dm.block', 'chirp.dm.photo',
  'chirp.group.send', 'chirp.group.read', 'chirp.group.react', 'chirp.group.vote', 'chirp.group.rsvp', 'chirp.group.mute', 'chirp.group.create', 'chirp.group.leave', 'chirp.group.sticker',
  'chirp.love.ask', 'chirp.career.apply', 'chirp.career.endorse', 'chirp.career.edit', 'chirp.career.recommend',
  'chirp.photos.like', 'chirp.photos.comment', 'chirp.photos.post', 'chirp.photos.story',
  'favo.pix', 'favo.card.pay', 'favo.card.raise', 'favo.card.billsOnCard', 'favo.savings.deposit', 'favo.savings.withdraw',
  'favo.loan.take', 'favo.loan.prepay', 'favo.bills.pay', 'favo.sub', 'favo.notes.read', 'broker.order', 'broker.cancel', 'broker.refresh'];
const ROUTINES = ['routines.list', 'routines.get', 'routines.history', 'routines.templates', 'routines.cost', 'routines.toggle', 'routines.run', 'routines.dryRun',
  'routines.settings', 'routines.event', 'routines.parse', 'routines.fromText', 'routines.create', 'routines.update', 'routines.remove', 'routines.snooze'];
const MARKETS = ['markets.quote', 'markets.chart', 'markets.convert', 'markets.search', 'markets.rates', 'markets.tesouro', 'markets.calc',
  'markets.watch.list', 'markets.watch.add', 'markets.watch.remove', 'markets.watch.alert'];
export const EVERYDAY_OPS = Object.freeze(Object.fromEntries([
  ...R('chirp.read', [120, 10_000])(CHIRP_READ),
  ...R('chirp.write', [60, 60_000])(CHIRP_WRITE),
  ...R('phone.routines', [60, 60_000])(ROUTINES),
  ...R('phone.markets', [60, 10_000])(MARKETS),
  // the live frames of those areas, each one only while its grant is on (anyOf: one of them is enough to subscribe)
  ['live.on', { grant: 'chirp.read', anyOf: ['chirp.read', 'phone.routines', 'phone.markets'], rate: [20, 60_000], quiet: true, everyday: true }]
]));

/** Whether a phone's grant map allows one op spec (its grant, or any of spec.anyOf). */
export const allows = (grants, spec) => !!spec && (Array.isArray(spec.anyOf) ? spec.anyOf.some((g) => grants?.[g] === true) : grants?.[spec.grant] === true);

export const GRANT_NAMES = Object.freeze(GRANTS.map((g) => g.name));
export const isGrant = (n) => GRANT_NAMES.includes(n);

/** The grants an accept dialog starts with. */
export const defaultGrants = () => Object.fromEntries(GRANTS.map((g) => [g.name, g.on]));

/** Every command a phone can send, the grant it needs, and its own rate limit [count, windowMs]. */
export const OPS = Object.freeze({
  'state.get': { grant: 'phone.status', rate: [20, 10_000] },
  'job.create': { grant: 'phone.crew', rate: [6, 60_000] },
  'brief.approve': { grant: 'phone.crew', rate: [12, 60_000] },
  'chat.send': { grant: 'phone.crew', rate: [20, 60_000] },
  'chat.log': { grant: 'phone.crew', rate: [20, 10_000] },
  'approval.get': { grant: 'phone.approve', rate: [30, 10_000] },
  'approval.resolve': { grant: 'phone.approve', rate: [30, 60_000] },
  'worker.pause': { grant: 'phone.control', rate: [20, 60_000] },
  'worker.resume': { grant: 'phone.control', rate: [20, 60_000] },
  'job.cancel': { grant: 'phone.control', rate: [10, 60_000] },
  'notify.set': { grant: 'phone.notify', rate: [10, 60_000] },
  // Plain chat with the computer's model (the Android app, src/phone/ai.js)
  'ai.status': { grant: 'phone.crew', rate: [30, 10_000] },
  'ai.chat': { grant: 'phone.crew', rate: [30, 60_000] },
  'ai.stop': { grant: 'phone.crew', rate: [30, 60_000] },
  'ai.image': { grant: 'phone.crew', rate: [6, 60_000] },
  // Chats, settings and files shared between the phone and this computer (src/sync/index.js). File parts are
  // bulk: their own limit, outside the overall one. quiet: not written to the audit log one by one.
  'sync.push': { grant: 'phone.crew', rate: [30, 60_000], quiet: true },
  'sync.pull': { grant: 'phone.crew', rate: [60, 60_000], quiet: true },
  'sync.settings': { grant: 'phone.crew', rate: [30, 60_000], quiet: true },
  'file.begin': { grant: 'phone.crew', rate: [30, 60_000] },
  'file.chunk': { grant: 'phone.crew', rate: [400, 10_000], bulk: true, quiet: true },
  'file.end': { grant: 'phone.crew', rate: [30, 60_000] },
  'file.list': { grant: 'phone.crew', rate: [30, 60_000], quiet: true },
  'file.read': { grant: 'phone.crew', rate: [400, 10_000], bulk: true, quiet: true },
  'file.done': { grant: 'phone.crew', rate: [60, 60_000], quiet: true },
  // The phone as mouse, keyboard and presentation remote (src/phone/input.js): small batches, many per second.
  'input': { grant: 'phone.input', rate: [600, 10_000], bulk: true, quiet: true },
  'input.state': { grant: 'phone.input', rate: [30, 10_000], quiet: true },
  // The phone's notifications on the computer (src/phone/alerts.js)
  'alert.post': { grant: 'phone.alerts', rate: [120, 60_000], quiet: true },
  'alert.remove': { grant: 'phone.alerts', rate: [120, 60_000], quiet: true },
  // Tasks for the computer's assistant with a live view (src/absurd/phoneagent.js); also off on the computer by default.
  'agent.status': { grant: 'phone.agent', rate: [60, 10_000], quiet: true },
  'agent.task': { grant: 'phone.agent', rate: [10, 60_000] },
  'agent.view': { grant: 'phone.agent', rate: [30, 10_000], quiet: true },
  'agent.answer': { grant: 'phone.agent', rate: [30, 60_000] },
  'agent.stop': { grant: 'phone.agent', rate: [30, 60_000] },
  // Chirp, routines and markets for the Android app (src/phone/everyday.js); live.on subscribes to their live frames.
  ...EVERYDAY_OPS
});

export const OP_NAMES = Object.freeze(Object.keys(OPS));

/** Normalizes a grant map from an answer or a file: known names only, booleans only. */
export function cleanGrants(g) {
  const out = defaultGrants();
  for (const n of GRANT_NAMES) out[n] = g && typeof g === 'object' && n in g ? g[n] === true : false;
  return out;
}

/** The grant names that are on. */
export const grantList = (g) => GRANT_NAMES.filter((n) => g?.[n] === true);
