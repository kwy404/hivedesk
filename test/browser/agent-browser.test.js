// The agent browser against a fake shop served on 127.0.0.1 (fake-site.js) through a stand-in for Chrome's
// DevTools endpoint (fake-cdp.js): ads and trackers blocked before they reach the network and counted, the
// live view frames, the agent's steps (click, type, scroll, back, done) chosen by a scripted model, and the
// confirmation rule before sending a form, buying and signing in.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeSite } from './fake-site.js';
import { createFakeChrome } from './fake-cdp.js';
import { createBrowser, findByLabel } from '../../src/browser/plugin.js';
import { classifyBrowserAction } from '../../src/browser/gate.js';

let site;
let home;
let chrome;
let frames;
let b;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(10); }
  throw new Error('timed out');
}
const of = (type) => frames.filter((f) => f.type === type).map((f) => f.data);

/** A model that answers with the next scripted action; each turn sees the page as the agent describes it. */
function scripted(actions, seen = []) {
  let i = 0;
  return async (messages) => {
    seen.push(messages[1].content);
    const a = actions[i++] ?? { action: 'done', answer: 'out of script' };
    return { text: JSON.stringify(typeof a === 'function' ? a(messages[1].content) : a) };
  };
}

function make(turn, extra = {}) {
  chrome = createFakeChrome();
  frames = [];
  b = createBrowser({
    home,
    bus: { live: (type, data) => frames.push({ type, data }) },
    turn,
    find: chrome.find,
    confirmTimeoutMs: 2000,
    sessionOptions: { find: chrome.find, launch: chrome.launch, connect: chrome.connect, speed: 'instant', sleep: () => wait(1), settleMs: 0, loadTimeoutMs: 3000 },
    ...extra
  });
  return b;
}
/** The id the page gives an element now, by its words. */
const idOf = async (label) => findByLabel(await b.session.snapshot(), label);

beforeAll(async () => { site = await startFakeSite(); });
afterAll(async () => { await site.close(); });
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-agentbrowser-')); site.hits.clear(); site.posts.length = 0; });
afterEach(async () => { await b?.close(); fs.rmSync(home, { recursive: true, force: true }); });

describe('ads and trackers', () => {
  it('blocks the ad script, the tracking pixel and the ad frame before they reach the network, and counts them', async () => {
    make(scripted([]));
    await b.open({ url: `${site.origin}/` });
    await until(() => of('browser.blocked').length);
    // what the page needs loaded, what is ads never asked for
    expect(site.count('/js/app.js')).toBe(1);
    expect(site.count('/css/site.css')).toBe(1);
    expect(site.count('/img/logo.png')).toBe(1);
    expect(site.count('/pagead')).toBe(0);
    expect(site.count('/ads/')).toBe(0);
    expect(chrome.log.blocked.sort()).toEqual([`${site.origin}/ads/banner/frame.html`, `${site.origin}/pagead/js/adsbygoogle.js`, 'http://www.google-analytics.com/collect?tid=UA-1&t=pageview'].sort());
    expect(b.session.blockedCount()).toEqual({ total: 3, page: 3 });
    const last = of('browser.blocked').at(-1);
    expect(last.total).toBe(3);
    expect(b.adblockStatus()).toMatchObject({ enabled: true, page: 3, session: 3 });
    expect(b.session.state().blocked).toEqual({ total: 3, page: 3 });
    expect(chrome.log.commands).toContain('Fetch.enable');

    // a new page starts its own count; the session total keeps going
    await b.open({ url: `${site.origin}/shoes` });
    expect(b.session.blockedCount()).toEqual({ total: 3, page: 0 });
  });

  it('lets everything through when the person turns the blocker off', async () => {
    make(scripted([]));
    b.adblockStatus({ enabled: false });
    await b.open({ url: `${site.origin}/` });
    await until(() => site.count('/pagead') === 1);
    expect(site.count('/ads/banner/frame.html')).toBe(1);
    expect(b.session.blockedCount().total).toBe(0);
    b.adblockStatus({ enabled: true });
  });

  it('downloads the full lists only after a yes', async () => {
    const calls = [];
    make(scripted([]), { fetchImpl: async (u) => { calls.push(u); return new Response(`[Adblock Plus 2.0]\n${Array.from({ length: 60 }, (_, i) => `||x${i}.test^`).join('\n')}\n`); } });
    await expect(b.adblockUpdate({})).rejects.toMatchObject({ code: 'needs_consent' });
    expect(calls).toEqual([]);
    const r = await b.adblockUpdate({ consent: true });
    expect(r.updated).toEqual(['easylist', 'easyprivacy']);
    expect(of('browser.filters').at(-1)).toMatchObject({ done: true });
  });
});

describe('the live view', () => {
  it('sends the picture of the page as frames, the state with the address and tabs, and the cursor', async () => {
    make(scripted([]));
    await b.view();
    await b.open({ url: `${site.origin}/shoes` });
    await until(() => of('browser.frame').length >= 2);
    const f = of('browser.frame').at(-1);
    expect(f.data.length).toBeGreaterThan(10);
    expect([f.w, f.h]).toEqual([1280, 800]);
    expect(of('browser.state').at(-1)).toMatchObject({ url: `${site.origin}/shoes`, title: 'Shoes - Fake Shop', adblock: true });
    await b.session.click(await idOf('Home'));
    expect(of('browser.cursor').some((c) => c.phase === 'click')).toBe(true);
    expect(of('browser.target').some((t) => t.box && t.label === 'Home')).toBe(true);
  });

  it('stop ends the task, take over pauses the agent until it is handed back', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    make(async () => { await gate; return { text: JSON.stringify({ action: 'scroll', direction: 'down' }) }; });
    await b.start({ goal: 'look around the shop', url: `${site.origin}/` });
    await until(() => b.status().task);
    expect(b.takeover().mode).toBe('takeover');
    release();
    await wait(50);
    // while the person has control the agent does nothing
    const before = of('browser.step').length;
    await wait(80);
    expect(of('browser.step').length).toBe(before);
    expect(b.resume().mode).toBe('agent');
    await until(() => of('browser.step').some((s) => s.kind === 'scroll'));
    expect(b.stop()).toEqual({ stopped: true });
    const done = await until(() => of('browser.done')[0]);
    expect(done.stoppedBy).toBe('user');
    expect(b.status().task).toBeNull();
  });
});

describe('the agent', () => {
  it('reads the page, clicks, scrolls, goes back, types a search and answers', async () => {
    const seen = [];
    const turn = scripted([
      (page) => ({ action: 'click', id: Number(/\[(\d+)\] a "Shoes"/.exec(page)[1]), say: 'Opening shoes' }),
      { action: 'scroll', direction: 'down' },
      { action: 'back' },
      (page) => ({ action: 'type', id: Number(/\[(\d+)\] input\(search\)/.exec(page)[1]), text: 'blue runner', submit: true }),
      (page) => ({ action: 'done', answer: page.includes('Results for blue runner') ? 'The blue runner costs R$ 199.' : 'not found' })
    ], seen);
    make(turn);
    const r = await b.runTask({ goal: 'How much are the blue shoes?', url: `${site.origin}/` });
    expect(r).toMatchObject({ done: true, answer: 'The blue runner costs R$ 199.', steps: 4 });
    // the model saw the page as text plus a short list of numbered elements
    expect(seen[0]).toContain('Page: Fake Shop');
    expect(seen[0]).toMatch(/\[\d+\] a "Shoes"/);
    expect(seen[0]).toMatch(/\[\d+\] button "Search"/);
    expect(seen[0]).toContain('Welcome to Fake Shop');
    expect(seen[1]).toContain('Page: Shoes - Fake Shop');
    expect(seen[3]).toContain('back at');
    expect(of('browser.step').map((s) => s.kind)).toEqual(['open', 'click', 'scroll', 'back', 'type', 'done']);
    expect(of('browser.step')[1].label).toBe('Shoes');
    // a search box is never asked about
    expect(of('browser.confirm')).toEqual([]);
    expect(site.hits.get('/search')).toBe(1);
    expect(of('browser.done')[0]).toMatchObject({ done: true, steps: 4 });
  });

  it('asks before sending a form; a no keeps the form unsent and the agent goes on', async () => {
    make(scripted([
      (page) => ({ action: 'type', id: Number(/\[(\d+)\] input\(text\) "Your name"/.exec(page)[1]), text: 'Ana' }),
      (page) => ({ action: 'click', id: Number(/\[(\d+)\] button "Send"/.exec(page)[1]), say: 'Sending the message' }),
      { action: 'done', answer: 'I filled the form but did not send it.' }
    ]));
    const p = b.runTask({ goal: 'Write to the shop', url: `${site.origin}/contact` });
    const ask = await until(() => of('browser.confirm')[0]);
    expect(ask).toMatchObject({ kind: 'send', target: 'Send' });
    b.confirm({ confirmId: ask.confirmId, yes: false });
    const r = await p;
    expect(r.done).toBe(true);
    expect(site.posts).toEqual([]);
    expect(of('browser.step').map((s) => s.kind)).toContain('refused');
  });

  it('a yes sends the form', async () => {
    make(scripted([
      (page) => ({ action: 'fill', fields: [{ id: Number(/\[(\d+)\] input\(text\) "Your name"/.exec(page)[1]), value: 'Ana' }, { id: Number(/\[(\d+)\] textarea "Message"/.exec(page)[1]), value: 'Hello' }] }),
      (page) => ({ action: 'click', id: Number(/\[(\d+)\] button "Send"/.exec(page)[1]) }),
      (page) => ({ action: 'done', answer: page.includes('Thank you') ? 'sent' : 'not sent' })
    ]));
    const p = b.runTask({ goal: 'Send Hello to the shop as Ana', url: `${site.origin}/contact` });
    const ask = await until(() => of('browser.confirm')[0]);
    b.confirm({ confirmId: ask.confirmId, yes: true });
    expect((await p).answer).toBe('sent');
    expect(site.posts).toEqual([{ path: '/contact', body: { name: 'Ana', message: 'Hello' } }]);
  });

  it('a login page the goal gave no password for stops the agent and asks the person', async () => {
    const turn = scripted([{ action: 'done', answer: 'x' }]);
    make(turn, { pollMs: 20 });
    const p = b.runTask({ goal: 'Open my orders', url: `${site.origin}/login` });
    const needs = await until(() => of('browser.needs_you')[0]);
    expect(needs.reason).toBe('login');
    expect(b.session.mode).toBe('needs_you');
    b.stop();
    expect((await p).stoppedBy).toBe('user');
  });

  it('browser.act runs one step through the same rule: buying asks, a no buys nothing', async () => {
    make(scripted([]));
    await b.open({ url: `${site.origin}/shoes` });
    const p = b.act({ action: { action: 'click' }, label: 'Buy now' });
    const ask = await until(() => of('browser.confirm')[0]);
    expect(ask.kind).toBe('payment');
    b.confirm({ confirmId: ask.confirmId, yes: false });
    const r = await p;
    expect(r).toMatchObject({ refused: true, gate: { kind: 'payment', target: 'Buy now' } });
    expect(site.posts).toEqual([]);
    // a link is just a step, no question
    const r2 = await b.act({ action: { action: 'click' }, label: 'Home' });
    expect(r2).toMatchObject({ refused: false, ok: true, gate: null });
    expect(b.session.state().url).toBe(`${site.origin}/`);
    await expect(b.act({ action: { action: 'click' }, label: 'Nothing like this' })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('the confirmation rule', () => {
  const snap = {
    elements: [
      { id: 1, tag: 'input', type: 'search', label: 'Search', form: 1 },
      { id: 2, tag: 'button', label: 'Search', submit: true, form: 1 },
      { id: 3, tag: 'input', type: 'password', password: true, label: 'Password', form: 2 },
      { id: 4, tag: 'button', label: 'Sign in', submit: true, form: 2 },
      { id: 5, tag: 'a', label: 'Cart', href: 'https://x/cart' },
      { id: 6, tag: 'button', label: 'Buy now' },
      { id: 7, tag: 'textarea', label: 'Message', form: 3 },
      { id: 8, tag: 'button', label: 'Send', submit: true, form: 3 }
    ],
    forms: [{ id: 1, search: true }, { id: 2, password: true }, { id: 3 }]
  };
  it('search is free; passwords, buying and sending ask', () => {
    expect(classifyBrowserAction({ type: 'type', id: 1, text: 'shoes', submit: true }, snap).irreversible).toBe(false);
    expect(classifyBrowserAction({ type: 'click', id: 2 }, snap).irreversible).toBe(false);
    expect(classifyBrowserAction({ type: 'type', id: 3, text: 'x' }, snap)).toMatchObject({ irreversible: true, kind: 'login' });
    expect(classifyBrowserAction({ type: 'click', id: 4 }, snap)).toMatchObject({ irreversible: true, kind: 'login' });
    expect(classifyBrowserAction({ type: 'click', id: 5 }, snap).irreversible).toBe(false);
    expect(classifyBrowserAction({ type: 'click', id: 6 }, snap)).toMatchObject({ irreversible: true, kind: 'payment' });
    expect(classifyBrowserAction({ type: 'type', id: 7, text: 'hi' }, snap).irreversible).toBe(false);
    expect(classifyBrowserAction({ type: 'press', id: 7, key: 'Enter' }, snap)).toMatchObject({ irreversible: true });
    expect(classifyBrowserAction({ type: 'click', id: 8 }, snap)).toMatchObject({ irreversible: true });
  });
});
