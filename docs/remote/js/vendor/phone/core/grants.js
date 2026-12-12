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
  { name: 'phone.agent', on: false }     // send tasks to the computer's assistant, watch its screen, answer it and stop it
]);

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
  'agent.stop': { grant: 'phone.agent', rate: [30, 60_000] }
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
