// Group chat between real p2p nodes in one process (inproc connections stand in for the data channel):
// create, invite by words, join, messages both ways, a picture, forwarding through a member, being away
// and coming back (history merged, no duplicates), leave notices, "@hive" with a fake model, and outsiders refused.
import { describe, it, expect, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { inprocPair } from '../../src/p2p/transport/inproc.js';
import { createGroups } from '../../src/groups/core.js';
import { makeNode, tempHome, cleanHomes, until } from '../p2p/helpers.js';

const open = [];
afterEach(async () => {
  for (const fn of open.splice(0)) await fn();
  cleanHomes();
});

function member(name, o = {}) {
  const home = o.home || tempHome(name);
  const node = o.node || makeNode(name, { home });
  const frames = [];
  const groups = createGroups({ home, node: () => node, name: () => name, live: (t, d) => frames.push([t, d]), saveMs: 5, ...o.opts }).start();
  const m = { name, home, node, groups, frames };
  open.push(async () => { groups.close(); await node.close(); });
  return m;
}

/** joiner joins the inviter's group with fresh words over an in-process connection. */
async function join(inviter, joiner, g) {
  const inv = await inviter.groups.invite({ g });
  const [a, b] = inprocPair();
  inviter.node.accept(a);
  const r = await joiner.groups.join({ words: inv.words, conn: b });
  await until(() => joiner.groups.joinStatus({ joinId: r.joinId }).phase === 'joined', 4000);
  return inv;
}

const texts = (m, g) => m.groups.messages({ g }).messages.filter((x) => x.kind === 'text' || x.kind === 'ai').map((x) => x.text);
const ids = (m, g) => m.groups.messages({ g }).messages.map((x) => x.id);

describe('group chat over p2p sessions', () => {
  it('create, invite, join; messages and a picture both ways with display names', async () => {
    const ana = member('Ana');
    const bia = member('Bia');
    const { group } = ana.groups.create({ name: 'Grupo de estudo' });
    await join(ana, bia, group.id);
    const view = bia.groups.list().groups[0];
    expect(view).toMatchObject({ id: group.id, name: 'Grupo de estudo' });
    await until(() => bia.groups.list().groups[0].members.length === 2);
    expect(bia.groups.list().groups[0].members.map((x) => x.name).sort()).toEqual(['Ana', 'Bia']);
    // the join notice is on both sides
    await until(() => ana.groups.messages({ g: group.id }).messages.some((x) => x.kind === 'join' && x.member.name === 'Bia'));

    ana.groups.send({ g: group.id, text: 'Oi Bia, amanha estudamos?' });
    bia.groups.send({ g: group.id, text: 'Sim, as 10h' });
    await until(() => texts(ana, group.id).length === 2 && texts(bia, group.id).length === 2);
    // written at the same moment on two computers: both show the same order
    expect([...texts(ana, group.id)].sort()).toEqual(['Oi Bia, amanha estudamos?', 'Sim, as 10h']);
    expect(texts(ana, group.id)).toEqual(texts(bia, group.id));
    const fromAna = bia.groups.messages({ g: group.id }).messages.find((x) => x.text?.startsWith('Oi'));
    expect(fromAna).toMatchObject({ name: 'Ana', mine: false });

    // a 300 KB picture (two parts) from Bia arrives on Ana's computer, checksum checked
    const pic = crypto.randomBytes(300_000);
    const sent = bia.groups.sendFile({ g: group.id, name: 'lousa.jpg', mime: 'image/jpeg', bytes: pic });
    await until(() => ana.groups.messages({ g: group.id }).messages.find((x) => x.id === sent.message.id)?.file?.have, 5000);
    const f = ana.groups.fileOf({ g: group.id, fileId: sent.message.file.fileId });
    const got = (await import('node:fs')).readFileSync(f.path);
    expect(crypto.createHash('sha256').update(got).digest('hex')).toBe(crypto.createHash('sha256').update(pic).digest('hex'));
  });

  it('a message reaches a member who is linked only through another member', async () => {
    const ana = member('Ana');
    const bia = member('Bia');
    const caio = member('Caio');
    const { group } = ana.groups.create({ name: 'Trio' });
    await join(ana, bia, group.id);
    await join(bia, caio, group.id); // Caio is paired with Bia only
    await until(() => caio.groups.list().groups[0]?.members.length === 3);
    ana.groups.send({ g: group.id, text: 'para todos' });
    await until(() => texts(caio, group.id).includes('para todos'));
    caio.groups.send({ g: group.id, text: 'recebi' });
    await until(() => texts(ana, group.id).includes('recebi'));
    // all three hold the same history, once each
    await until(() => ids(ana, group.id).join() === ids(caio, group.id).join() && ids(bia, group.id).join() === ids(caio, group.id).join());
    expect(new Set(ids(ana, group.id)).size).toBe(ids(ana, group.id).length);
  });

  it('away and back: both sides wrote while apart, the histories merge with no duplicates and survive a restart', async () => {
    const ana = member('Ana');
    const biaHome = tempHome('bia');
    let bia = member('Bia', { home: biaHome });
    const { group } = ana.groups.create({ name: 'Casa' });
    await join(ana, bia, group.id);
    bia.groups.send({ g: group.id, text: 'antes' });
    await until(() => texts(ana, group.id).includes('antes'));

    // Bia's computer goes away (session closed, her part restarted from disk)
    const biaId = bia.node.identity.peerId;
    ana.node.sessionOf(biaId).session.close('went away');
    await until(() => !ana.node.sessionOf(biaId));
    ana.groups.send({ g: group.id, text: 'enquanto voce estava fora 1' });
    ana.groups.send({ g: group.id, text: 'enquanto voce estava fora 2' });
    bia.groups.close();
    const node2 = bia.node;
    bia = member('Bia', { home: biaHome, node: node2 });
    bia.groups.send({ g: group.id, text: 'escrevi sem conexao' });

    // back: a known-peer reconnect, no words
    const [a, b] = inprocPair();
    ana.node.accept(a);
    await bia.node.connect(ana.node.identity.peerId, b);
    const want = ['antes', 'enquanto voce estava fora 1', 'enquanto voce estava fora 2', 'escrevi sem conexao'];
    await until(() => want.every((x) => texts(ana, group.id).includes(x)) && want.every((x) => texts(bia, group.id).includes(x)), 4000);
    expect(ids(ana, group.id)).toEqual(ids(bia, group.id));
    expect(new Set(ids(bia, group.id)).size).toBe(ids(bia, group.id).length);
  });

  it('leave and rejoin with new words: notices on both sides and what was missed arrives', async () => {
    const ana = member('Ana');
    const bia = member('Bia');
    const { group } = ana.groups.create({ name: 'Clube' });
    await join(ana, bia, group.id);
    bia.groups.leave({ g: group.id });
    await until(() => ana.groups.messages({ g: group.id }).messages.some((x) => x.kind === 'leave' && x.member.name === 'Bia'));
    expect(ana.groups.list().groups[0].members.find((m) => m.name === 'Bia').left).toBe(true);
    expect(() => bia.groups.send({ g: group.id, text: 'x' })).toThrow(/left/);
    ana.groups.send({ g: group.id, text: 'voce saiu' });
    await join(ana, bia, group.id);
    await until(() => texts(bia, group.id).includes('voce saiu'));
    expect(bia.groups.list().groups[0].left).toBe(false);
    const joins = ana.groups.messages({ g: group.id }).messages.filter((x) => x.kind === 'join');
    expect(joins).toHaveLength(2);
    expect(ids(ana, group.id)).toEqual(ids(bia, group.id));
  });

  it('removing your own message reaches the others; newest copy wins', async () => {
    const ana = member('Ana');
    const bia = member('Bia');
    const { group } = ana.groups.create({ name: 'Ops' });
    await join(ana, bia, group.id);
    const { message } = ana.groups.send({ g: group.id, text: 'errei' });
    await until(() => texts(bia, group.id).includes('errei'));
    expect(() => bia.groups.remove({ g: group.id, id: message.id })).toThrow(/own/);
    ana.groups.remove({ g: group.id, id: message.id });
    await until(() => bia.groups.messages({ g: group.id }).messages.find((x) => x.id === message.id)?.deleted);
    expect(texts(bia, group.id)).not.toContain('errei');
  });

  it('"@hive" asks the local model of the one who wrote it, and the answer is shared labeled', async () => {
    const asked = [];
    const ana = member('Ana', { opts: { ask: async ({ text }) => { asked.push(text); return { text: 'A mitocondria produz energia.' }; } } });
    const bia = member('Bia');
    const { group } = ana.groups.create({ name: 'Bio' });
    await join(ana, bia, group.id);
    const r = ana.groups.send({ g: group.id, text: '@hive o que faz a mitocondria?' });
    expect(r.ai).toBe(true);
    await until(() => bia.groups.messages({ g: group.id }).messages.some((x) => x.kind === 'ai'));
    const ai = bia.groups.messages({ g: group.id }).messages.find((x) => x.kind === 'ai');
    expect(ai).toMatchObject({ name: 'Ana', re: r.message.id, text: 'A mitocondria produz energia.' });
    expect(asked).toEqual(['o que faz a mitocondria?']);
    // Bia has no model hook here: her "@hive" is just a message
    expect(bia.groups.send({ g: group.id, text: '@hive oi' }).ai).toBe(false);
  });

  it('a paired peer who is not in the group gets nothing and cannot inject', async () => {
    const ana = member('Ana');
    const bia = member('Bia');
    const eve = member('Eve');
    const { group } = ana.groups.create({ name: 'Privado' });
    await join(ana, bia, group.id);
    // Eve pairs with Ana for something else (a plain p2p invite), not the group
    const inv = await ana.node.createInvite({ answer: [] });
    const [a, b] = inprocPair();
    ana.node.accept(a);
    const h = await eve.node.join(inv.words, b);
    await h.decision;
    ana.groups.send({ g: group.id, text: 'so para membros' });
    eve.node.send(ana.node.identity.peerId, 'group.have', { g: group.id, have: {} });
    eve.node.send(ana.node.identity.peerId, 'group.items', { g: group.id, items: [{ id: 'gm_0000000000000000', u: 1, n: 'AAAAAAAAAAAAAAAA', c: 'AAAA' }] });
    await until(() => texts(bia, group.id).includes('so para membros'));
    await new Promise((r) => setTimeout(r, 100));
    expect(eve.groups.list().groups).toEqual([]);
    expect(ids(ana, group.id)).not.toContain('gm_0000000000000000');
    // a wrong ticket is refused
    const [c, d] = inprocPair();
    ana.node.accept(c);
    await eve.groups.join({ words: inv.words, conn: d }).catch(() => null);
    await new Promise((r) => setTimeout(r, 100));
    expect(eve.groups.list().groups).toEqual([]);
  });

  it('groups are kept on disk', async () => {
    const home = tempHome('ana');
    const ana = member('Ana', { home });
    const { group } = ana.groups.create({ name: 'Guardado' });
    ana.groups.send({ g: group.id, text: 'fica salvo' });
    ana.groups.close();
    const again = createGroups({ home, node: () => ana.node, name: () => 'Ana' }).start();
    open.push(() => again.close());
    expect(again.messages({ g: group.id }).messages.map((x) => x.text).filter(Boolean)).toEqual(['fica salvo']);
  });
});
