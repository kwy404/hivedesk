// The writing style for documents, slides, emails and other text outside the chat answer.
import { describe, it, expect } from 'vitest';
import { withHumanStyle, withStyleRule, humanizeDeep } from '../../src/style/scheduler.js';

const EM = '\u2014';

function fakeScheduler(reply) {
  const seen = [];
  return {
    seen,
    hasBrain: true,
    queued() { return this.seen.length; },
    async turn(req) {
      seen.push(req);
      if (req.options?.onToken) for (const piece of reply.text.match(/[\s\S]{1,3}/g) || []) req.options.onToken(piece);
      return { ...reply };
    }
  };
}

describe('styled scheduler', () => {
  it('adds the rule once and cleans the stream and the final text', async () => {
    const base = fakeScheduler({ text: `Claro! A carta ${EM} formal ${EM} vai abaixo \u{1f389}.` });
    const s = withHumanStyle(base);
    let streamed = '';
    const r = await s.turn({ workerId: 'study', messages: [{ role: 'system', content: 'Escreva cartas.' }, { role: 'user', content: 'email ao professor' }], options: { onToken: (t) => { streamed += t; } } });
    expect(r.text).toBe('A carta, formal, vai abaixo.');
    expect(streamed).toBe(r.text);
    expect(base.seen[0].messages[0].content).toMatch(/^Escreva cartas\.\n\nWrite like a careful human writer/);
    expect(base.seen[0].messages[1].content).toBe('email ao professor');
    const again = withStyleRule(base.seen[0].messages);
    expect(again[0].content.match(/careful human writer/g).length).toBe(1);
    expect(s.hasBrain).toBe(true);
    expect(s.queued()).toBe(1);
  });

  it('adds a system message when there is none and cleans the strings of a JSON result', async () => {
    const base = fakeScheduler({ text: `{"title":"Fotossintese ${EM} resumo","slides":[{"bullets":["Luz ${EM} energia","10-20 min"]}]}`, json: { title: `Fotossintese ${EM} resumo`, slides: [{ bullets: [`Luz ${EM} energia`, '10-20 min'] }] } });
    const r = await withHumanStyle(base).turn({ workerId: 'docs', messages: [{ role: 'user', content: 'slides' }], options: { schema: {} } });
    expect(base.seen[0].messages[0].role).toBe('system');
    expect(r.json).toEqual({ title: 'Fotossintese, resumo', slides: [{ bullets: ['Luz, energia', '10-20 min'] }] });
    expect(JSON.parse(r.text)).toEqual(r.json);
  });

  it('follows the settings and the per turn opt out', async () => {
    const raw = `Claro! A ${EM} B \u{1f389}`;
    const off = fakeScheduler({ text: raw });
    expect((await withHumanStyle(off, { settings: () => ({ humanize: false }) }).turn({ messages: [] })).text).toBe(raw);
    expect(off.seen[0].messages).toEqual([]);
    const opt = fakeScheduler({ text: raw });
    expect((await withHumanStyle(opt).turn({ messages: [], options: { style: false } })).text).toBe(raw);
    const emoji = fakeScheduler({ text: 'Pronto \u{1f389}' });
    expect((await withHumanStyle(emoji, { settings: () => ({ emoji: true }) }).turn({ messages: [] })).text).toBe('Pronto \u{1f389}');
  });

  it('leaves code blocks and keys alone', () => {
    expect(humanizeDeep({ [`a${EM}b`]: `x ${EM} y`, n: 3, code: `\`\`\`js\nlet a = '${EM}'\n\`\`\`` })).toEqual({ [`a${EM}b`]: 'x, y', n: 3, code: `\`\`\`js\nlet a = '${EM}'\n\`\`\`` });
  });
});
