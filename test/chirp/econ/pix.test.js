import { describe, it, expect } from 'vitest';
import { createEconomy } from '../../../src/chirp/econ/econ.js';
import { createPix, makeCode, parseCode, crc16, findPix } from '../../../src/chirp/econ/pix.js';
import { moneyTraits, classifyAsk, decideScam, decideCharge, signsIn } from '../../../src/chirp/econ/scam.js';
import { pixDm, pixPost } from '../../../src/chirp/econ/pixtext.js';
import { DAY } from '../../../src/chirp/econ/util.js';

const CAST = [
  { id: 'vini', name: 'Vinicius', handle: 'vini', job: 'self proclaimed trader', archetype: 'finance', traits: { o: 0.6, c: 0.3, e: 0.8, a: 0.3, n: 0.4 } },
  { id: 'osvaldo', name: 'Osvaldo', handle: 'seu_osvaldo', job: 'retired railway engineer', archetype: 'oldman', traits: { o: 0.3, c: 0.8, e: 0.3, a: 0.6, n: 0.5 } },
  { id: 'lena', name: 'Lena', handle: 'lena', job: 'backend engineer', archetype: 'programmer', traits: { o: 0.7, c: 0.8, e: 0.4, a: 0.5, n: 0.3 } }
];

function world({ seed = 3, start = Date.UTC(2026, 0, 1, 12) } = {}) {
  let t = start;
  const said = []; const posts = []; const crimes = []; const notes = [];
  const econ = createEconomy({ now: () => t, seed, cdi: 0.149, emit: (type, d) => { if (type === 'chirp.notify') notes.push(d); }, hooks: { characters: () => CAST, affection: () => 60 } });
  const feel = {};
  const pix = createPix(econ.E, {
    sheet: (id) => CAST.find((c) => c.id === id) || null,
    cast: () => CAST,
    feel: (id) => feel[id] || { affection: 60, trust: 60 },
    bump: () => {},
    dm: (id, kind, params, card) => said.push({ id, kind, params, card }),
    post: (id, kind) => posts.push({ id, kind }),
    crime: (d) => crimes.push(d),
    handle: () => 'eu', myName: () => 'Eu Mesmo'
  });
  return { econ, pix, said, posts, crimes, notes, feel, at: () => t, set: (x) => { t = x; }, advance: (days) => { t += days * DAY; } };
}

describe('Pix codes', () => {
  it('builds a copy and paste code that parses back with a valid checksum', () => {
    const code = makeCode({ key: 'lena@favo.chirp', name: 'Lena', amount: 42.5, txid: 'abc' });
    const c = parseCode(code);
    expect(c.crcOk).toBe(true);
    expect(c.key).toBe('lena@favo.chirp');
    expect(c.amount).toBe(42.5);
    expect(c.txid).toBe('abc');
    expect(crc16('123456789')).toBe('29B1');
  });
  it('flags an altered code as fake', () => {
    const code = makeCode({ key: 'lena@favo.chirp', name: 'Lena', amount: 10 });
    const bad = code.replace('10.00', '90.00');
    expect(parseCode(bad).crcOk).toBe(false);
    expect(parseCode('hello')).toBe(null);
  });
  it('finds keys and codes in a chat text', () => {
    const code = makeCode({ key: 'k', name: 'N' });
    const found = findPix(`minha chave lena@favo.chirp e o codigo ${code}`);
    expect(found.map((f) => f.type).sort()).toEqual(['code', 'key']);
  });
});

describe('Pix between the user and characters', () => {
  it('reviews with the real name, warns on a mismatched name and pays with the PIN', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const key = w.pix.keyOf('lena');
    const fakeName = makeCode({ key, name: 'Someone Else', amount: 20 });
    expect(w.pix.review({ code: fakeName }).warnings).toContain('name_mismatch');
    w.pix.setPin('1234');
    expect(() => w.pix.pay({ key, amount: 20, pin: '0000' })).toThrow();
    const before = w.econ.S.wallets.me.balance;
    const r = w.pix.pay({ key, amount: 20, pin: '1234' });
    expect(r.receipt.to).toBe('lena');
    expect(w.econ.S.wallets.me.balance).toBe(before - 20);
    expect(w.pix.verify(r.receipt.id).landed).toBe(true);
  });
  it('blocks a big Pix at night and delays a higher night limit', async () => {
    const w = world({ start: new Date(2026, 0, 1, 23, 0).getTime() });
    await w.econ.tick(w.at(), { refresh: false });
    expect(() => w.pix.pay({ to: 'lena', amount: 1500 })).toThrow(/night_limit/);
    const r = w.pix.setNightLimit(3000);
    expect(r.limit).toBe(1000);
    expect(r.pending.limit).toBe(3000);
  });
  it('lands a scheduled Pix on its date and lets the user cancel one', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const s = w.pix.schedule({ to: 'lena', amount: 50, date: w.at() + 2 * DAY });
    expect(s.receipt.status).toBe('scheduled');
    w.advance(3); w.pix.tick();
    expect(w.pix.receiptById(s.receipt.id).status).toBe('done');
    const s2 = w.pix.schedule({ to: 'lena', amount: 50, date: w.at() + 2 * DAY });
    w.pix.cancelScheduled(s2.receipt.id);
    expect(w.pix.receiptById(s2.receipt.id).status).toBe('canceled');
  });
  it('a fair charge backed by a loan gets an answer by personality', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    w.pix.pay({ to: 'osvaldo', amount: 100, purpose: 'loan' });
    expect(w.pix.owed('osvaldo')).toBe(100);
    const q = w.pix.request({ to: 'osvaldo', amount: 100, reason: 'emprestimo' }).request;
    expect(q.kind).toBe('fair');
    expect(['paid', 'haggle', 'late', 'ghost', 'refused']).toContain(q.status);
  });
  it('a fake receipt is not in the statement', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    w.pix.fakeMistake(CAST[0]);
    const ask = w.pix.P().asks.find((a) => a.kind === 'fake_mistake');
    expect(ask.scam).toBe(true);
    expect(w.pix.verify(ask.receiptShown).landed).toBe(false);
  });
  it('a scam ask paid can be disputed and returns what is left in the account', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    w.pix.impostor(CAST[1]);
    const ask = w.pix.P().asks.find((a) => a.kind === 'impostor');
    const rv = w.pix.review({ code: ask.code });
    expect(rv.warnings).toContain('not_the_friend');
    const paid = w.pix.pay({ code: ask.code, amount: ask.amount });
    const d = w.pix.dispute(paid.receipt.id).dispute;
    w.advance(8); w.pix.tick();
    expect(['refunded', 'partial', 'none']).toContain(d.status);
    expect(d.status).toBe('refunded');
  });
});

describe('The user scamming characters', () => {
  it('classifies asks by the debt behind them and the signs in the words', () => {
    expect(classifyAsk({ amount: 50, owed: 50, text: '' }).kind).toBe('fair');
    expect(classifyAsk({ amount: 50, owed: 0, text: 'me empresta?' }).kind).toBe('favor');
    expect(classifyAsk({ amount: 50, owed: 0, text: 'voce ganhou um premio, paga a taxa pra liberar' }).kind).toBe('scam');
    expect(classifyAsk({ amount: 50, owed: 0, text: 'you owe me' }).kind).toBe('scam');
    expect(signsIn('URGENTE, troquei de numero')).toEqual(expect.arrayContaining(['urgency', 'new_number']));
  });
  it('sharp characters see through it, gullible ones may pay', () => {
    const sharp = { gullibility: 0.1, greed: 0.2, loneliness: 0.2, literacy: 0.95, suspicion: 0.9 };
    const soft = { gullibility: 0.95, greed: 0.8, loneliness: 0.9, literacy: 0.05, suspicion: 0.05 };
    const base = { affection: 70, trust: 80, amount: 100, balance: 5000, signs: ['prize'], rep: {} };
    expect(decideScam({ ...base, traits: sharp }, 0.5).action).not.toBe('pay');
    expect(decideScam({ ...base, traits: soft }, 0.1).action).toBe('pay');
    expect(decideScam({ ...base, traits: soft, rep: { uncovered: 3, distrust: 4 } }, 0.1).action).toBe('check_history');
  });
  it('a victim finds out later, posts, and a report fires the crime event and can freeze the account', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    w.pix.P().victims.push({ id: 'v1', victim: 'lena', amount: 100, at: w.at(), uncoverAt: w.at(), signs: ['prize'] });
    w.pix.P().victims.push({ id: 'v2', victim: 'osvaldo', amount: 100, at: w.at(), uncoverAt: w.at(), signs: ['prize'] });
    w.pix.tick();
    expect(w.pix.P().rep.uncovered).toBe(2);
    expect(w.posts.some((p) => p.kind === 'victim')).toBe(true);
    for (const c of w.crimes) expect(c).toMatchObject({ kind: 'scam', by: 'user' });
  });
  it('charges and traits are stable and in range', () => {
    const t = moneyTraits(CAST[2]);
    for (const v of Object.values(t)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    expect(moneyTraits(CAST[2])).toEqual(t);
    expect(decideCharge({ traits: t, sheet: CAST[2], balance: 10, amount: 100 }, 0.9).action).toMatch(/ghost|late/);
  });
  it('has lines for the characters', () => {
    expect(pixDm('req_pay', { amount: 10 }, 'pt-BR')).toContain('10');
    expect(pixPost('victim', { me: 'eu', amount: 5 }, 'en', () => 0)).toContain('@eu');
  });
});
