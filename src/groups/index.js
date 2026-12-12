// Engine plug-in of group chat (core.js): the window's groups.* commands and the file download route.
// Everything here is for the person at this computer; other members only reach the group through the
// encrypted p2p sessions (core.js checks that they are members).
//
//   groups.list {}                         -> { me, groups: [{ id, name, members, left, count, last }] }
//   groups.create { name }                 -> { group }
//   groups.invite { g, minutes? }          -> { words, expiresAt, rendezvous, inviteId, lan } (the window waits on the relays with rendezvous)
//   groups.invite.cancel { inviteId }      -> { cancelled }
//   groups.join { words, address? }        -> { joinId, phase, rendezvous?, p2pJoinId } (address: the inviter's LAN address, else
//                                             the window meets the inviter on the relays and calls p2p.pipe.open { joinId: p2pJoinId })
//   groups.join.status { joinId }          -> { phase: 'pairing' | 'welcome' | 'joined' | 'failed', g?, group?, reason? }
//   groups.messages { g, limit? }          -> { group, messages }
//   groups.send { g, text }                -> { message, ai }  ("@hive ..." also asks this computer's model; its answer is posted labeled)
//   groups.file { g, name, mime, data }    -> { message }      (data: base64, at most 10 MB)
//   groups.remove { g, id } | groups.leave { g } | groups.forget { g } | groups.connect {} | groups.ask.stop { id }
//   GET /api/groups/file?g=&id=            the bytes of a picture or file (pictures inline, the rest as a download)
// Live frames: groups.changed { g?, what }, groups.join.update { joinId, phase, g?, reason? }, groups.ai.failed { g, id, code }.

import fs from 'node:fs';
import { createGroups } from './core.js';
import { connectLan } from '../p2p/transport/ws-lan.js';

export const COMMANDS = ['groups.list', 'groups.create', 'groups.invite', 'groups.invite.cancel', 'groups.join', 'groups.join.status', 'groups.messages', 'groups.send', 'groups.file', 'groups.remove', 'groups.leave', 'groups.forget', 'groups.connect', 'groups.ask.stop'];

const fail = (code, message) => Object.assign(new Error(message), { code });
const INLINE = /^image\/(png|jpeg|gif|webp)$/;

/**
 * @param {{ bus?: any, server?: { command: Function, route?: Function }, config: { home: string }, p2p: any,
 *   name?: () => string, ask?: (o: { text: string, signal?: AbortSignal }) => Promise<{ text: string }> }} o
 *   p2p: the control plane of src/p2p/engine.js (node(), commands, started).
 */
export default function registerGroups(o) {
  if (!o.p2p?.node) throw new Error('groups: the p2p control plane is required');
  const cmds = o.p2p.commands || {};
  const lan = () => {
    try {
      const l = cmds['p2p.identity']?.()?.lan;
      return l && l.host && l.port && l.host !== '0.0.0.0' && l.host !== '::' ? `${l.host}:${l.port}` : null;
    } catch { return null; }
  };
  const groups = createGroups({
    home: o.config.home,
    node: () => o.p2p.node(),
    name: o.name,
    ask: o.ask,
    live: (type, data) => o.bus?.live?.(type, data),
    lan,
    dial: async (peerId, address) => o.p2p.node().connect(peerId, await connectLan(address, { timeoutMs: 4000 })),
    p2pJoin: async ({ words, address }) => {
      const r = await cmds['p2p.join']({ words, name: o.name?.(), ...(address ? { via: 'lan', address } : {}) });
      return { joinId: r.joinId, rendezvous: r.rendezvous, status: async () => cmds['p2p.join.status']({ joinId: r.joinId }) };
    }
  });

  if (o.server) {
    const local = (fn) => async (d, client, c) => {
      if (c?.origin && c.origin.kind !== 'user') throw fail('forbidden', 'groups are for the person at this computer');
      return fn(d || {});
    };
    const cmd = (name, fn) => o.server.command(name, local(fn), { local: true });
    cmd('groups.list', () => groups.list());
    cmd('groups.create', (d) => groups.create(d));
    cmd('groups.invite', (d) => groups.invite(d));
    cmd('groups.invite.cancel', (d) => groups.cancelInvite(d));
    cmd('groups.join', (d) => groups.join({ words: d.words, address: d.address }));
    cmd('groups.join.status', (d) => groups.joinStatus(d));
    cmd('groups.messages', (d) => groups.messages(d));
    cmd('groups.send', (d) => groups.send(d));
    cmd('groups.file', (d) => groups.sendFile({ g: d.g, name: d.name, mime: d.mime, data: d.data }));
    cmd('groups.remove', (d) => groups.remove(d));
    cmd('groups.leave', (d) => groups.leave(d));
    cmd('groups.forget', (d) => groups.forget(d));
    cmd('groups.connect', async () => ({ tried: await groups.reconnect() }));
    cmd('groups.ask.stop', (d) => groups.stopAsking(d));
    o.server.route?.('GET', '/api/groups/file', (req, res, url) => {
      const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
      let f;
      try { f = groups.fileOf({ g: url.searchParams.get('g') || '', fileId: url.searchParams.get('id') || '' }); } catch {
        res.writeHead(404, { 'content-type': 'application/json', ...head });
        return res.end(JSON.stringify({ error: { code: 'not_found' } }));
      }
      const bytes = fs.readFileSync(f.path);
      // Pictures show in the chat; anything else is a download, never rendered on the engine origin.
      const inline = INLINE.test(f.file.mime);
      res.writeHead(200, {
        'content-type': inline ? f.file.mime : 'application/octet-stream', 'content-length': bytes.length,
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.file.name.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.file.name)}`,
        ...(inline ? { 'content-security-policy': "default-src 'none'; sandbox" } : {}), ...head
      });
      res.end(bytes);
    });
  }

  // Start with the engine only when this computer already has groups (no identity is made for nothing).
  if (groups.store.list().length) { try { groups.start(); } catch { /* the p2p node could not start; the commands say so */ } }

  return { groups, close: () => groups.close() };
}
