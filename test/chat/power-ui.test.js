// @vitest-environment happy-dom
// The chat's power features in the page: branches, share and export, live results, the side canvas, read aloud,
// quick ask, projects, and the whole chat window with a fake engine (edit makes a version with arrows, compare
// keeps two answers and the picked one, research shows its steps, a reminder sentence is scheduled, a reminder
// that fires lands in the chat, an assistant's answer shows the files it cited).
import { describe, it, expect, beforeAll } from 'vitest';
import { forkAt, switchBranch, branchInfo, allMessages } from '../../ui/chat/branches.js';
import { redact, chatMarkdown, chatHtml } from '../../ui/chat/share.js';
import { liveDoc, enhanceLive } from '../../ui/chat/live-results.js';
import { spliceText, cleanRewrite, rewriteMessages, createCanvas, canvasWorthy } from '../../ui/chat/canvas.js';
import { wordSpans, wordTimings, wordAtChar, wrapWords } from '../../ui/chat/readaloud.js';
import { quickPrompt, createQuickAsk, isQuickKey } from '../../ui/chat/quick.js';
import { projectContext } from '../../ui/chat/projects.js';
import { startersOf } from '../../ui/chat/agents.js';
import { detectLive, detectReminder } from '../../ui/chat/power.js';
import { mountChat } from '../../ui/chat/app.js';
import * as store from '../../ui/chat/store.js';

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(10); } return false; };

describe('branches', () => {
  it('keeps the old version when a message is edited and moves between versions', () => {
    const conv = { messages: [{ id: 'u1', role: 'user', content: 'oi' }, { id: 'a1', role: 'assistant', content: 'olá' }, { id: 'u2', role: 'user', content: 'capital da França?' }, { id: 'a2', role: 'assistant', content: 'Paris' }] };
    forkAt(conv, 2, { id: 'u3', role: 'user', content: 'capital do Japão?' });
    conv.messages.push({ id: 'a3', role: 'assistant', content: 'Tóquio' });
    expect(branchInfo(conv, 2)).toEqual({ n: 2, cur: 1 });
    expect(conv.messages.map((m) => m.content)).toEqual(['oi', 'olá', 'capital do Japão?', 'Tóquio']);
    expect(switchBranch(conv, 2, 0)).toBe(true);
    expect(conv.messages.map((m) => m.content)).toEqual(['oi', 'olá', 'capital da França?', 'Paris']);
    expect(switchBranch(conv, 2, 1)).toBe(true);
    expect(conv.messages.at(-1).content).toBe('Tóquio');
    expect(switchBranch(conv, 2, 5)).toBe(false);
    expect(branchInfo(conv, 0)).toBeNull();
    expect(allMessages(conv).map((m) => m.id).sort()).toEqual(['a1', 'a2', 'a3', 'u1', 'u2', 'u3']);
  });
  it('nests: a version saved away keeps its own later versions', () => {
    const conv = { messages: [{ id: 'u1', role: 'user', content: 'a' }, { id: 'a1', role: 'assistant', content: 'x' }, { id: 'u2', role: 'user', content: 'b' }] };
    forkAt(conv, 2, { id: 'u2b', role: 'user', content: 'b2' });
    forkAt(conv, 0, { id: 'u1b', role: 'user', content: 'a2' });
    switchBranch(conv, 0, 0);
    expect(conv.messages.map((m) => m.content)).toEqual(['a', 'x', 'b2']);
    expect(branchInfo(conv, 2)).toEqual({ n: 2, cur: 1 });
  });
});

describe('share and export', () => {
  const conv = { title: 'Contato', messages: [
    { role: 'user', content: 'Meu e-mail é ana.souza@exemplo.com.br, telefone (11) 98765-4321, CPF 123.456.789-09, cartão 4111 1111 1111 1111' },
    { role: 'assistant', content: 'Anotado! Moro na Rua das Flores, 123.\n\n| a | b |\n|---|---|\n| 1 | 2 |', cites: [{ file: 'notas.txt' }] },
    { role: 'assistant', content: '', error: { code: 'x' } }
  ] };
  it('hides personal data', () => {
    const s = redact(conv.messages[0].content + ' IP 192.168.0.10 Rua das Flores, 123');
    for (const bad of ['ana.souza', '98765', '123.456.789-09', '4111', '192.168', 'Flores']) expect(s).not.toContain(bad);
    expect(s).toContain('[email]');
    expect(s).toContain('[cpf]');
  });
  it('writes Markdown and a clean web page without scripts', () => {
    const md = chatMarkdown(conv, { hide: true, labels: { you: 'Você', sources: 'Fontes' } });
    expect(md).toMatch(/^# Contato/);
    expect(md).toContain('### Você');
    expect(md).toContain('Fontes: notas.txt');
    expect(md).not.toContain('ana.souza');
    const html = chatHtml(conv, { hide: false, lang: 'pt-BR' });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Contato</title>');
    expect(html).toContain('<table');
    expect(html).toContain('ana.souza@exemplo.com.br');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("default-src 'none'");
  });
});

describe('live results', () => {
  it('builds a sandboxed document with a strict policy for each kind', () => {
    for (const k of ['chart', 'table', 'calc', 'diagram', 'html', 'svg']) {
      const d = liveDoc(k, k === 'chart' ? '{"labels":["a"],"series":[{"values":[1]}]}' : 'x', { id: 'i1' });
      expect(d).toContain('Content-Security-Policy');
      expect(d).toContain("default-src 'none'");
    }
    expect(liveDoc('html', '<html><head><title>x</title></head><body><script>alert(1)</script></body></html>')).toMatch(/^<!doctype html><html><head><meta charset/);
    expect(liveDoc('table', '</script><script>bad()</script>')).not.toContain('</script><script>bad()');
  });
  it('the drawing code renders a chart, a sortable table, a calculator and a diagram', () => {
    const run = (kind, src) => {
      const doc = liveDoc(kind, src, { id: 't' });
      const data = /<script type="application\/json" id="d">([\s\S]*?)<\/script>/.exec(doc)[1];
      const code = /<script>([\s\S]*)<\/script><\/body>/.exec(doc)[1];
      document.body.innerHTML = `<div id="r"></div><script type="application/json" id="d">${data}</script>`;
      globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} };
      new Function(code)();
      return document.getElementById('r');
    };
    let r = run('chart', JSON.stringify({ type: 'bar', title: 'Vendas', labels: ['jan', 'fev'], series: [{ name: 'A', values: [3, 5] }, { name: 'B', values: [1, 2] }] }));
    expect(r.querySelectorAll('rect').length).toBe(4);
    expect(r.querySelector('h3').textContent).toBe('Vendas');
    r = run('chart', JSON.stringify({ type: 'pie', labels: ['x', 'y'], series: [{ values: [1, 3] }] }));
    expect(r.querySelectorAll('path').length).toBe(2);
    r = run('table', 'nome,nota\nAna,7\nBia,10\nCaio,9');
    expect(r.querySelectorAll('tbody tr').length).toBe(3);
    r.querySelectorAll('th button')[1].click();
    expect([...r.querySelectorAll('tbody tr td:first-child')].map((x) => x.textContent)).toEqual(['Ana', 'Caio', 'Bia']);
    r = run('calc', JSON.stringify({ title: 'Juros', inputs: [{ id: 'c', label: 'Capital', value: 100 }, { id: 'i', label: 'Taxa', value: 0.1 }], outputs: [{ label: 'Total', formula: 'c*(1+i)' }] }));
    expect(r.querySelector('.out b').textContent).toBe('110');
    r = run('diagram', 'Início -> Ler dados: primeiro\nLer dados -> Fim');
    expect(r.querySelectorAll('rect').length).toBe(3);
  });
  it('adds a frame under a chart block of an answer, and a Run button for a mini app', () => {
    const body = document.createElement('div');
    body.innerHTML = '<div class="cx-code"><pre data-lang="chart"><code>{"labels":["a"],"series":[{"values":[1]}]}</code></pre></div><div class="cx-code"><pre data-lang="html"><code>&lt;b&gt;oi&lt;/b&gt;</code></pre></div><div class="cx-code"><pre data-lang="python"><code>print(1)</code></pre></div>';
    document.body.append(body);
    enhanceLive(body, { t: (k) => k });
    const frames = body.querySelectorAll('iframe.cx-live-frame');
    expect(frames.length).toBe(1);
    expect(frames[0].getAttribute('sandbox')).toBe('allow-scripts');
    body.querySelector('.cx-live-run').click();
    expect(body.querySelectorAll('iframe.cx-live-frame').length).toBe(2);
    enhanceLive(body, { t: (k) => k });
    expect(body.querySelectorAll('.cx-live').length).toBe(2);
  });
});

describe('side canvas', () => {
  it('splices, cleans and asks with the part marked', () => {
    expect(spliceText('abcdef', 2, 4, 'XY')).toBe('abXYef');
    expect(cleanRewrite('<think>hm</think>"Novo texto"', ' velho ')).toBe(' Novo texto ');
    expect(cleanRewrite('```\ncode\n```', 'x')).toBe('code');
    const m = rewriteMessages({ full: 'Um. Dois. Tres.', start: 4, end: 9, instruction: 'em maiusculas' });
    expect(m[1].content).toContain('<part>Dois.</part>');
    expect(canvasWorthy('x'.repeat(1300))).toBe(true);
    expect(canvasWorthy('curto')).toBe(false);
  });
  it('rewrites only the selected part', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const asked = [];
    const cv = createCanvas({ host, toast: () => {}, onSave: () => {}, backend: { chat: async (o) => { asked.push(o); return { text: 'SEGUNDA FRASE.' }; } } });
    cv.open({ text: 'Primeira frase. Segunda frase. Terceira frase.', title: 'Texto' });
    expect(cv.isOpen).toBe(true);
    cv.area.setSelectionRange(16, 30);
    await cv.rewrite('maiusculas');
    expect(cv.text).toBe('Primeira frase. SEGUNDA FRASE. Terceira frase.');
    expect(asked[0].effort).toBe('fast');
    cv.close();
    expect(cv.isOpen).toBe(false);
  });
});

describe('read aloud', () => {
  it('times words by length and pauses and finds the word at a character', () => {
    const w = wordSpans('Olá, mundo. Tudo bem?');
    expect(w.map((x) => x.w)).toEqual(['Olá,', 'mundo.', 'Tudo', 'bem?']);
    const tm = wordTimings(w);
    expect(tm[0]).toBe(0);
    for (let i = 1; i < tm.length; i++) expect(tm[i]).toBeGreaterThan(tm[i - 1]);
    expect(tm.at(-1)).toBeLessThan(1);
    expect(wordAtChar(w, 6)).toBe(1);
    expect(wordAtChar(w, 0)).toBe(0);
  });
  it('wraps the words of an answer once, leaving code buttons alone', () => {
    const el = document.createElement('div');
    el.innerHTML = '<p>Uma <b>frase</b> curta.</p><div class="cx-code-h"><button>Copiar</button></div>';
    const s = wrapWords(el);
    expect(s.map((x) => x.textContent)).toEqual(['Uma', 'frase', 'curta.']);
    expect(wrapWords(el).length).toBe(3);
    expect(el.textContent).toBe('Uma frase curta.Copiar');
  });
});

describe('quick ask', () => {
  it('makes the question of each action and answers in the box', async () => {
    expect(quickPrompt('summarize', 'texto longo')).toMatch(/Summarize[\s\S]*texto longo/);
    expect(isQuickKey({ ctrlKey: true, altKey: true, code: 'Space' })).toBe(true);
    const asked = [];
    let toChat = '';
    const q = createQuickAsk({ backend: { chat: async (o) => { asked.push(o); o.onToken('Resumo'); return { text: 'Resumo curto.' }; } }, toChat: (s) => { toChat = s; } });
    q.open('A fotossíntese transforma luz em energia.');
    await q.run('summarize');
    expect(asked[0].messages[0].content).toContain('A fotossíntese');
    expect(q.el.querySelector('.cx-qa-out').textContent).toContain('Resumo curto.');
    q.el.querySelector('.cx-qa-foot button').click();
    expect(toChat).toContain('A fotossíntese');
    q.destroy();
  });
});

describe('small helpers', () => {
  it('project context has the instructions and the files, cut to fit', () => {
    const s = projectContext({ name: 'TCC', instructions: 'Use ABNT.', files: [{ name: 'a.txt', text: 'x'.repeat(30000) }] }, 2000);
    expect(s).toContain('Use ABNT.');
    expect(s).toContain('<file name="a.txt">');
    expect(s.length).toBeLessThan(2200);
    expect(startersOf('a\n\n b \nc\nd\ne\nf\ng')).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(detectLive('faça um gráfico das vendas')).toBe(true);
    expect(detectLive('qual a capital da França')).toBe(false);
    expect(detectReminder('todo dia às 8h me manda um resumo')).toBe(true);
    expect(detectReminder('me lembra em 10 minutos de beber água')).toBe(true);
    expect(detectReminder('o que é fotossíntese')).toBe(false);
  });
});

describe('the chat window with the power features', () => {
  let root;
  let chat;
  const live = new Set();
  const calls = [];
  const cmds = [];
  const agents = [{ id: 'ag_test01', name: 'Cofre', icon: 'book', starters: ['Qual o código?'], files: [{ id: 'kf1', name: 'manual.txt' }], effort: 'auto' }];
  const backend = {
    kind: 'engine',
    async status() { return { ready: true }; },
    async chat(o) {
      calls.push(o);
      const text = o.effort === 'think' ? 'Resposta pensada.' : o.agent ? 'O código é ZEBRA [manual.txt].' : `Resposta para: ${o.messages.at(-1).content}`;
      for (const piece of text.match(/.{1,5}/g)) { o.onToken?.(piece); await wait(1); }
      return o.agent ? { text, cites: [{ n: 1, file: 'manual.txt', quote: 'ZEBRA' }], agent: { id: o.agent, name: 'Cofre' } } : { text };
    },
    async command(type, data) {
      cmds.push({ type, data });
      if (type === 'agents.list') return { agents };
      if (type === 'reminders.parse') return /lembra/.test(data.text) ? { when: { kind: 'once', at: Date.now() + 600000 }, title: 'beber água', ask: false } : { when: null };
      if (type === 'reminders.add') return { reminder: { id: 'rm1', title: data.title, when: data.when, ask: false } };
      if (type === 'assist.research') {
        for (const f of [{ type: 'research.step', data: { reqId: data.reqId, phase: 'plan', questions: [data.question] } }, { type: 'research.step', data: { reqId: data.reqId, phase: 'search', source: 'files', question: data.question } }, { type: 'research.token', data: { reqId: data.reqId, text: 'Relatório [1]' } }, { type: 'research.step', data: { reqId: data.reqId, phase: 'done', sources: 1 } }]) for (const fn of live) fn(f);
        return { text: 'Relatório [1]\n\n## Fontes\n\n1. aula.txt (files)\n' };
      }
      return {};
    },
    on(kind, fn) { live.add(fn); return () => live.delete(fn); }
  };

  beforeAll(async () => {
    await store.clearAll();
    root = document.createElement('div');
    document.body.append(root);
    chat = mountChat({ root, backend, mode: 'desktop' });
    await wait(20);
  });

  it('shows projects and assistants in the side list', async () => {
    await until(() => root.querySelector('[data-agent="ag_test01"]'));
    expect(root.querySelector('.cx-secs')).toBeTruthy();
    expect(root.querySelector('[data-agent="ag_test01"]').textContent).toContain('Cofre');
  });

  it('editing an earlier question makes a new version with arrows to the old one', async () => {
    await chat.send('primeira pergunta');
    await chat.send('segunda pergunta');
    const users = () => [...root.querySelectorAll('.cx-u')];
    users()[0].querySelector('[data-ta="cx.edit"]').click();
    expect(root.querySelector('.cx-input').value).toBe('primeira pergunta');
    expect(root.querySelector('.cx-chip-edit')).toBeTruthy();
    await chat.send('primeira pergunta, outra versão');
    expect(chat.current.messages.map((m) => m.content)).toEqual(['primeira pergunta, outra versão', 'Resposta para: primeira pergunta, outra versão']);
    expect(users()[0].querySelector('.cx-br-n').textContent).toBe('2/2');
    users()[0].querySelector('.cx-br-prev').click();
    await until(() => users()[0]?.querySelector('.cx-br-n')?.textContent === '1/2');
    expect(chat.current.messages.map((m) => m.content)).toContain('segunda pergunta');
    expect(users()[0].querySelector('.cx-br-n').textContent).toBe('1/2');
    const saved = await store.get(chat.current.id);
    expect(Object.keys(saved.branches)).toHaveLength(1);
  });

  it('compare shows two answers side by side and keeps the one picked', async () => {
    chat.newChat();
    root.querySelector('.cx-tool-btn').click();
    const item = [...document.querySelectorAll('.cx-tool')].find((b) => b.querySelector('[data-tx="cx.tool.compare"]'));
    item.click();
    expect(root.querySelector('.cx-mode-compare')).toBeTruthy();
    await chat.send('o que é luz?');
    const cols = root.querySelectorAll('.cx-cmp-col');
    expect(cols.length).toBe(2);
    expect(cols[0].textContent).toContain('Resposta para: o que é luz?');
    expect(cols[1].textContent).toContain('Resposta pensada.');
    expect(calls.slice(-2).map((c) => c.effort)).toEqual(['fast', 'think']);
    cols[1].querySelector('.cx-cmp-pick').click();
    await until(() => chat.current.messages.at(-1).picked === 1);
    expect(chat.current.messages.at(-1).content).toBe('Resposta pensada.');
    expect(await until(() => root.querySelector('.cx-cmp-note'))).toBe(true);
  });

  it('deep research shows its steps and the report with sources', async () => {
    chat.newChat();
    root.querySelector('.cx-mode-compare .cx-chip-x')?.click();
    root.querySelector('.cx-tool-btn').click();
    [...document.querySelectorAll('.cx-tool')].find((b) => b.querySelector('[data-tx="cx.tool.research"]')).click();
    await chat.send('como funciona a fotossíntese?');
    const last = chat.current.messages.at(-1);
    expect(last.content).toContain('## Fontes');
    expect(last.research.steps.length).toBeGreaterThanOrEqual(3);
    expect(root.querySelector('.cx-rs-steps')).toBeTruthy();
    expect(cmds.find((c) => c.type === 'assist.research').data.question).toBe('como funciona a fotossíntese?');
    root.querySelector('.cx-mode-research .cx-chip-x').click();
  });

  it('a reminder sentence is scheduled and said in the chat; a fired reminder lands in its chat', async () => {
    chat.newChat();
    await chat.send('me lembra em 10 minutos de beber água');
    const add = cmds.find((c) => c.type === 'reminders.add');
    expect(add.data.title).toBe('beber água');
    expect(add.data.convId).toBe(chat.current.id);
    expect(chat.current.messages.at(-1).reminder.id).toBe('rm1');
    for (const fn of live) fn({ type: 'reminder.fired', data: { id: 'rm1', title: 'beber água', text: 'beber água', convId: chat.current.id, at: Date.now() } });
    await until(() => chat.current.messages.length === 3);
    expect(chat.current.messages.at(-1).content).toContain('beber água');
  });

  it('an assistant gets its own chats, sends its id and shows the files it cited', async () => {
    root.querySelector('[data-agent="ag_test01"]').click();
    expect(root.querySelector('.cx-ag-empty').textContent).toContain('Cofre');
    root.querySelector('.cx-ag-starter').click();
    await until(() => chat.current?.messages.length === 2 && !chat.current.messages[1].streaming);
    expect(calls.at(-1).agent).toBe('ag_test01');
    expect(chat.current.agentId).toBe('ag_test01');
    expect(root.querySelector('.cx-cite').textContent).toContain('manual.txt');
    expect(root.querySelectorAll('.cx-list .cx-item').length).toBe(1);
  });

  it('projects: a chat moved into a project gets its instructions and files', async () => {
    const p = await store.putProject({ id: 'p_test', name: 'TCC', instructions: 'Use ABNT.', files: [{ name: 'tema.txt', text: 'Tema: abelhas' }] });
    await chat.power.projects.load();
    chat.power.projects.paint();
    expect(root.querySelector('[data-project="p_test"]')).toBeTruthy();
    root.querySelector('[data-project="p_test"]').click();
    await chat.send('qual o tema?');
    expect(chat.current.projectId).toBe(p.id);
    expect(calls.at(-1).instructions).toContain('Use ABNT.');
    expect(calls.at(-1).instructions).toContain('Tema: abelhas');
    await chat.power.projects.moveTo(chat.current.id, null);
    expect((await store.get(chat.current.id)).projectId).toBeNull();
  });

  it('read aloud and the editor are under every answer', () => {
    chat.power.canvas.close();
    const a = root.querySelector('.cx-a');
    expect(a.querySelector('.cx-read')).toBeTruthy();
    a.querySelector('.cx-cv-open').click();
    expect(root.querySelector('.cx-canvas').hidden).toBe(false);
    expect(root.querySelector('.cx').dataset.canvas).toBe('open');
  });

  it('exports the whole chat as Markdown and a web page', async () => {
    const got = [];
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { got.push(b); return 'blob:x'; };
    const md = await chat.power.exportChat(chat.current, 'md', true);
    const html = await chat.power.exportChat(chat.current, 'html', false);
    URL.createObjectURL = orig;
    expect(md.name).toMatch(/\.md$/);
    expect(html.name).toMatch(/\.html$/);
    expect(await got[0].text()).toContain('qual o tema?');
    expect(await got[1].text()).toContain('<!doctype html>');
  });
});
