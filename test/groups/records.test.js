// Group records: signatures, sealing with the group key, the merge rule (newest wins, no duplicates) and members.
import { describe, it, expect, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { loadOrCreateIdentity } from '../../src/p2p/identity.js';
import { signRecord, readRecord, sealRecord, openRecord, mergeInto, membersOf, newId, byTime, sealPart, openPart, ticketOf, cleanFileName } from '../../src/groups/records.js';
import { tempHome, cleanHomes } from '../p2p/helpers.js';

afterEach(() => cleanHomes());

const ident = (name) => loadOrCreateIdentity(tempHome(name), { name }).identity;
const G = newId('gr');

describe('group records', () => {
  it('a signed record reads back, and any change to it is refused', () => {
    const ana = ident('ana');
    const r = signRecord(ana, { id: newId('gm'), g: G, kind: 'text', name: 'Ana', ts: 1000, u: 1000, text: 'oi turma' });
    expect(readRecord(r, G)).toMatchObject({ text: 'oi turma', from: ana.peerId, name: 'Ana' });
    expect(readRecord({ ...r, text: 'outra coisa' }, G)).toBeNull();
    expect(readRecord({ ...r, name: 'Bia' }, G)).toBeNull();
    expect(readRecord(r, newId('gr'))).toBeNull();
    // someone else's key cannot sign as Ana
    const bia = ident('bia');
    const forged = signRecord(bia, { id: r.id, g: G, kind: 'text', name: 'Ana', ts: 1000, u: 1000, text: 'x' });
    expect(readRecord({ ...forged, from: ana.peerId }, G)).toBeNull();
  });

  it('sealed records open only with the group key and the same group', () => {
    const ana = ident('ana');
    const key = crypto.randomBytes(32);
    const r = signRecord(ana, { id: newId('gm'), g: G, kind: 'text', name: 'Ana', ts: 1, u: 1, text: 'segredo' });
    const item = sealRecord(key, r);
    expect(item.c).not.toContain('segredo');
    expect(openRecord(key, G, item)).toMatchObject({ text: 'segredo' });
    expect(openRecord(crypto.randomBytes(32), G, item)).toBeNull();
    expect(openRecord(key, newId('gr'), item)).toBeNull();
    const part = sealPart(key, G, 'gf_0123456789abcdef', 2, Buffer.from('bytes'));
    expect(openPart(key, G, 'gf_0123456789abcdef', 2, part).toString()).toBe('bytes');
    expect(() => openPart(key, G, 'gf_0123456789abcdef', 3, part)).toThrow();
  });

  it('merging keeps one copy per id and the newest wins, whatever the order', () => {
    const ana = ident('ana');
    const id = newId('gm');
    const old = signRecord(ana, { id, g: G, kind: 'text', name: 'Ana', ts: 10, u: 10, text: 'v1' });
    const gone = signRecord(ana, { id, g: G, kind: 'text', name: 'Ana', ts: 10, u: 20, deleted: true });
    const other = signRecord(ana, { id: newId('gm'), g: G, kind: 'text', name: 'Ana', ts: 11, u: 11, text: 'b' });
    const a = new Map();
    const b = new Map();
    mergeInto(a, [old, other, gone, old]);
    mergeInto(b, [gone, other]);
    mergeInto(b, [old, other]);
    expect([...a.values()].sort(byTime)).toEqual([...b.values()].sort(byTime));
    expect(a.size).toBe(2);
    expect(a.get(id).deleted).toBe(true);
    expect(mergeInto(a, [old, other])).toEqual([]);
  });

  it('members come from create, join and leave notices; only the member can say they left', () => {
    const ana = ident('ana');
    const bia = ident('bia');
    const rec = (who, f) => signRecord(who, { id: newId('gm'), g: G, name: who.name, ...f });
    const list = [
      rec(ana, { kind: 'create', ts: 1, u: 1, group: { name: 'Estudo' } }),
      rec(ana, { kind: 'join', ts: 2, u: 2, member: { peerId: bia.peerId, pk: bia.publicKey, name: 'Bia' } }),
      rec(ana, { kind: 'leave', ts: 3, u: 3, member: { peerId: bia.peerId, pk: bia.publicKey, name: 'Bia' } })
    ];
    let m = membersOf(list.map((r) => readRecord(r, G)));
    expect(m.get(bia.peerId).left).toBe(false);
    list.push(rec(bia, { kind: 'leave', ts: 4, u: 4, member: { peerId: bia.peerId, pk: bia.publicKey, name: 'Bia' } }));
    m = membersOf(list.map((r) => readRecord(r, G)));
    expect(m.get(bia.peerId).left).toBe(true);
    expect(m.get(ana.peerId).left).toBe(false);
  });

  it('tickets and file names', () => {
    expect(ticketOf(['a', 'b'])).toMatch(/^[0-9a-f]{64}$/);
    expect(ticketOf(['a', 'b'])).not.toBe(ticketOf(['a', 'c']));
    expect(cleanFileName('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(cleanFileName('foto da lousa.jpg')).toBe('foto da lousa.jpg');
  });
});
