// Conversation branches: editing an earlier message starts a new version of the conversation from that point and
// keeps the old one; arrows under the message move between the versions. Pure functions over a conversation:
//   conv.messages         the version shown (and sent to the model)
//   message.bset          the branch point a user message belongs to
//   conv.branches[bset]   { tails: [messages from that point on, or null for the one shown], cur }
// A version saved away keeps its own later branch points (they stay in conv.branches), so branches nest.

const newSet = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Starts a new version at message i (a user message) with `msg` as its first message.
 * The messages from i on are kept as the previous version.
 * @returns {any} the conversation (changed in place)
 */
export function forkAt(conv, i, msg) {
  const old = conv.messages[i];
  if (!old) throw new Error('no message there');
  conv.branches = conv.branches || {};
  let set = old.bset;
  if (!set || !conv.branches[set]) {
    set = newSet();
    old.bset = set;
    conv.branches[set] = { tails: [null], cur: 0 };
  }
  const b = conv.branches[set];
  b.tails[b.cur] = conv.messages.slice(i);
  b.tails.push(null);
  b.cur = b.tails.length - 1;
  conv.messages = conv.messages.slice(0, i).concat([{ ...msg, bset: set }]);
  return conv;
}

/** The versions at message i: { n, cur } (cur from 0), or null when it has only one. */
export function branchInfo(conv, i) {
  const m = conv?.messages?.[i];
  const b = m?.bset ? conv.branches?.[m.bset] : null;
  if (!b || b.tails.length < 2) return null;
  return { n: b.tails.length, cur: b.cur };
}

/** Shows version k at message i (the shown one is kept). Returns false when there is no such version. */
export function switchBranch(conv, i, k) {
  const m = conv?.messages?.[i];
  const b = m?.bset ? conv.branches?.[m.bset] : null;
  if (!b || k < 0 || k >= b.tails.length || k === b.cur || !Array.isArray(b.tails[k])) return false;
  b.tails[b.cur] = conv.messages.slice(i);
  conv.messages = conv.messages.slice(0, i).concat(b.tails[k]);
  b.tails[k] = null;
  b.cur = k;
  return true;
}

/** Every message of every version (for search and export of the whole tree). */
export function allMessages(conv) {
  const out = [...(conv?.messages || [])];
  for (const b of Object.values(conv?.branches || {})) for (const t of b.tails || []) if (Array.isArray(t)) out.push(...t);
  return out;
}
