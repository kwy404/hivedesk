// Talk mode on the engine: pt-BR speech normalization, styles, prosody, the control intent, the streamed
// sentence by sentence reply with memory and barge in, and Piper called with the prosody.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { normalizePtBR, numberPt, normalizeForSpeech, stripForSpeech, ordinalPt } from '../../src/talk/normalize.js';
import { talkSystem, spokenReply, styleOf, STYLES } from '../../src/talk/styles.js';
import { prosodyFor, emotionOf } from '../../src/talk/prosody.js';
import { wantsControl } from '../../src/talk/intent.js';
import { createTalk, sentenceStream, foldSummary, registerTalk, KEEP_TURNS } from '../../src/talk/engine.js';
import { piperSpeak } from '../../src/voice/piper.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hd-talk-'));

describe('pt-BR text normalization', () => {
  it('reads whole numbers the Brazilian way', () => {
    expect(numberPt(0)).toBe('zero');
    expect(numberPt(100)).toBe('cem');
    expect(numberPt(101)).toBe('cento e um');
    expect(numberPt(1001)).toBe('mil e um');
    expect(numberPt(1500)).toBe('mil e quinhentos');
    expect(numberPt(1520)).toBe('mil quinhentos e vinte');
    expect(numberPt(2024)).toBe('dois mil e vinte e quatro');
    expect(numberPt(21000)).toBe('vinte e um mil');
    expect(numberPt(1000000)).toBe('um milhão');
    expect(numberPt(2300000)).toBe('dois milhões e trezentos mil');
    expect(numberPt(2, { feminine: true })).toBe('duas');
    expect(numberPt(200, { feminine: true })).toBe('duzentas');
    expect(ordinalPt(1)).toBe('primeiro');
    expect(ordinalPt(22, true)).toBe('vigésima segunda');
  });

  it('says money, dates, times, percent and units', () => {
    expect(normalizePtBR('R$ 1.234,56')).toBe('mil duzentos e trinta e quatro reais e cinquenta e seis centavos');
    expect(normalizePtBR('R$ 1,00')).toBe('um real');
    expect(normalizePtBR('R$ 2 milhões')).toBe('dois milhões de reais');
    expect(normalizePtBR('US$ 5')).toBe('cinco dólares');
    expect(normalizePtBR('25/12/2024')).toBe('vinte e cinco de dezembro de dois mil e vinte e quatro');
    expect(normalizePtBR('1/5')).toBe('primeiro de maio');
    expect(normalizePtBR('às 14h30')).toBe('às catorze e trinta');
    expect(normalizePtBR('às 9h')).toBe('às nove horas');
    expect(normalizePtBR('1h')).toBe('uma hora');
    expect(normalizePtBR('12:00')).toBe('meio-dia');
    expect(normalizePtBR('15%')).toBe('quinze por cento');
    expect(normalizePtBR('2,5 kg')).toBe('dois vírgula cinco quilos');
    expect(normalizePtBR('-5 °C')).toBe('menos cinco graus');
    expect(normalizePtBR('1º lugar')).toBe('primeiro lugar');
  });

  it('agrees the number with feminine nouns', () => {
    expect(normalizePtBR('2 pessoas e 2 dias')).toBe('duas pessoas e dois dias');
    expect(normalizePtBR('21 horas')).toBe('vinte e uma horas');
    expect(normalizePtBR('1.500 casas')).toBe('mil e quinhentas casas');
  });

  it('reads phones and documents digit by digit', () => {
    expect(normalizePtBR('98765-4321')).toBe('nove oito sete seis cinco quatro três dois um');
    expect(normalizePtBR('CPF 123.456.789-00')).toMatch(/^cê pê éfe um dois três/);
  });

  it('expands abbreviations, chat shorthand, acronyms and English words', () => {
    expect(normalizePtBR('O Dr. Silva e a Profa. Ana')).toBe('O doutor Silva e a professora Ana');
    expect(normalizePtBR('vc viu? tb acho')).toBe('você viu? também acho');
    expect(normalizePtBR('manda no WhatsApp ou por e-mail')).toBe('manda no uótsap ou por iméiu');
    expect(normalizePtBR('o PDF no USB')).toBe('o pê dê éfe no u ésse bê');
    expect(normalizePtBR('a ONU e o ENEM')).toBe('a Onu e o Enem');
    expect(normalizePtBR('OK!')).toBe('oquêi!');
  });

  it('never reads Markdown, links or emoji aloud', () => {
    expect(stripForSpeech('**Oi** \u{1F600} veja https://exemplo.com\n- um item', 'pt-BR')).toBe('Oi veja exemplo ponto com. um item.');
    expect(normalizeForSpeech('Hello Dr. Smith, e.g. this', 'en')).toBe('Hello Doctor Smith, for example this');
    expect(normalizeForSpeech('# Titre *gras*', 'fr')).toBe('Titre gras');
  });
});

describe('styles and spoken replies', () => {
  it('has the four styles and a system prompt with the talk rules', () => {
    expect(STYLES).toEqual(['amigavel', 'engracado', 'serio', 'motivador']);
    expect(styleOf('x')).toBe('amigavel');
    const sys = talkSystem({ style: 'engracado', lang: 'pt-BR', memory: 'they said: my dog is Rex' });
    expect(sys).toMatch(/one to three short sentences/);
    expect(sys).toMatch(/Never use lists/);
    expect(sys).toMatch(/humor/);
    expect(sys).toMatch(/Brazilian Portuguese/);
    expect(sys).toMatch(/Rex/);
    expect(talkSystem({ style: 'serio' })).toMatch(/No jokes/);
    expect(talkSystem({ style: 'motivador' })).toMatch(/coach/);
  });

  it('turns lists and Markdown into plain sentences and keeps replies short', () => {
    expect(spokenReply('## Dicas\n- beba água\n- durma bem\n**Pronto**')).toBe('Dicas. beba água. durma bem. Pronto');
    const long = 'Um. Dois dois. Três três. Quatro quatro. Cinco cinco. Seis seis. Sete sete.';
    expect(spokenReply(long, { maxSentences: 3 })).toBe('Um. Dois dois. Três três.');
  });
});

describe('prosody', () => {
  it('reads the feeling of a sentence', () => {
    expect(emotionOf('Sinto muito pela sua perda.')).toBe('sad');
    expect(emotionOf('Parabéns, que legal!')).toBe('happy');
    expect(emotionOf('Respira fundo.')).toBe('calm');
    expect(emotionOf('E você, como está?')).toBe('question');
    expect(emotionOf('O ônibus sai às oito.')).toBe('neutral');
  });

  it('slows down for sad news, speeds up for joy, follows the style and the user speed', () => {
    const sad = prosodyFor('Sinto muito pela sua perda.', { style: 'amigavel' });
    const happy = prosodyFor('Parabéns, você conseguiu!', { style: 'amigavel' });
    expect(sad.lengthScale).toBeGreaterThan(happy.lengthScale);
    expect(sad.noiseScale).toBeLessThan(happy.noiseScale);
    expect(sad.pauseMs).toBeGreaterThan(happy.pauseMs);
    const serio = prosodyFor('O ônibus sai às oito.', { style: 'serio' });
    const motiv = prosodyFor('O ônibus sai às oito.', { style: 'motivador' });
    expect(serio.lengthScale).toBeGreaterThan(motiv.lengthScale);
    expect(prosodyFor('Oi.', { rate: 1.5 }).lengthScale).toBeLessThan(prosodyFor('Oi.', { rate: 1 }).lengthScale);
    expect(prosodyFor('Fim.', { last: true }).pauseMs).toBe(0);
    expect(prosodyFor('Igual.')).toEqual(prosodyFor('Igual.'));
  });
});

describe('the control intent', () => {
  it('sends computer orders to control and keeps chat as chat', () => {
    expect(wantsControl('abre o Chrome e pesquisa passagem para Recife')).toBe(true);
    expect(wantsControl('escreve um e-mail para o professor pedindo prorrogação e me mostra antes de enviar')).toBe(true);
    expect(wantsControl('organiza meus downloads por tipo')).toBe(true);
    expect(wantsControl('escreve um poema sobre o mar')).toBe(false);
    expect(wantsControl('o que você acha do Chrome?')).toBe(false);
    expect(wantsControl('como eu abro uma pasta?')).toBe(false);
    expect(wantsControl('tudo bem com você?')).toBe(false);
    expect(wantsControl('open the settings window')).toBe(true);
  });
});

describe('sentence streaming', () => {
  it('emits each sentence as soon as it is complete and cuts a long first clause at a comma', () => {
    const out = [];
    const s = sentenceStream((x) => out.push(x));
    s.push('Oi! Tudo');
    expect(out).toEqual([]);
    s.push(' bem com você? Eu');
    expect(out).toEqual(['Oi! Tudo bem com você?']);
    s.push(' estou ótimo.');
    s.flush();
    expect(out).toEqual(['Oi! Tudo bem com você?', 'Eu estou ótimo.']);
    const long = [];
    const l = sentenceStream((x) => long.push(x));
    l.push('Olha, eu pensei bastante sobre isso hoje de manhã, e acho que a melhor saída é');
    expect(long).toEqual(['Olha, eu pensei bastante sobre isso hoje de manhã,']);
  });

  it('folds old turns into a capped summary', () => {
    const s = foldSummary('', [{ role: 'user', content: 'meu cachorro se chama Rex' }, { role: 'assistant', content: 'Que nome legal' }]);
    expect(s).toBe('they said: meu cachorro se chama Rex | you said: Que nome legal');
    expect(foldSummary('x'.repeat(2000), [{ role: 'user', content: 'oi' }]).length).toBeLessThanOrEqual(900);
  });
});

function fakeScheduler(reply, { tokenDelayMs = 0 } = {}) {
  const calls = [];
  return {
    hasBrain: true,
    calls,
    async turn(req) {
      calls.push(req);
      const text = typeof reply === 'function' ? reply(req.messages) : reply;
      for (let i = 0; i < text.length; i += 6) {
        if (req.signal?.aborted) throw new Error('cancelled');
        req.options.onToken(text.slice(i, i + 6));
        if (tokenDelayMs) await new Promise((r) => setTimeout(r, tokenDelayMs));
      }
      if (req.signal?.aborted) throw new Error('cancelled');
      return { text };
    }
  };
}

const liveBus = () => { const frames = []; return { frames, live: (type, data) => frames.push({ type, data }), emit() {} }; };

describe('talk turns', () => {
  it('streams sentences with spoken text and prosody, and remembers the conversation', async () => {
    const home = tmp();
    const bus = liveBus();
    const sched = fakeScheduler('Que legal, o Rex! São 2 anos já? Ele deve ser ótimo.');
    const talk = createTalk({ home, bus, scheduler: sched });
    const r = await talk.reply({ text: 'meu cachorro Rex fez aniversário', lang: 'pt-BR', style: 'engracado', replyId: 'a1' });
    expect(r).toEqual({ kind: 'answer', text: 'Que legal, o Rex! São 2 anos já? Ele deve ser ótimo.', sentences: 3 });
    const sent = bus.frames.filter((f) => f.type === 'talk.sentence').map((f) => f.data);
    expect(sent.map((x) => x.i)).toEqual([0, 1, 2]);
    expect(sent[1].say).toBe('São dois anos já?');
    expect(sent[0].prosody.emotion).toBe('happy');
    expect(bus.frames.at(-1)).toEqual({ type: 'talk.done', data: { replyId: 'a1', text: r.text } });
    // the system prompt has the style and the language; the next turn sees the history
    expect(sched.calls[0].messages[0].content).toMatch(/humor/);
    await talk.reply({ text: 'qual o nome dele mesmo?', lang: 'pt-BR', replyId: 'a2' });
    const msgs = sched.calls[1].messages;
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(msgs[1].content).toMatch(/Rex/);
    expect(msgs[0].content).toMatch(/humor/); // the style is remembered per conversation
    expect(talk.history().turns).toHaveLength(4);
    talk.forget();
    expect(talk.history().turns).toHaveLength(0);
  });

  it('keeps the last turns verbatim and folds older ones into the summary', async () => {
    const home = tmp();
    const talk = createTalk({ home, bus: liveBus(), scheduler: fakeScheduler('Certo.') });
    for (let i = 0; i < KEEP_TURNS; i++) await talk.reply({ text: `frase ${i}`, convId: 'c1' });
    const h = talk.history('c1');
    expect(h.turns).toHaveLength(KEEP_TURNS);
    expect(h.summary).toMatch(/frase 0/);
  });

  it('barge in stops the reply at once and keeps what was said', async () => {
    const home = tmp();
    const bus = liveBus();
    const talk = createTalk({ home, bus, scheduler: fakeScheduler('Primeira frase aqui. Segunda frase bem longa que nunca termina de ser dita.', { tokenDelayMs: 5 }) });
    const p = talk.reply({ text: 'conta uma história', replyId: 'b1' });
    await new Promise((r) => setTimeout(r, 40));
    expect(talk.cancel('b1')).toBe(true);
    expect(await p).toEqual({ kind: 'cancelled' });
    expect(bus.frames.at(-1)).toEqual({ type: 'talk.done', data: { replyId: 'b1', cancelled: true } });
    expect(talk.history().turns[1].content).toMatch(/\(interrupted\)$/);
    expect(talk.cancel('b1')).toBe(false);
  });

  it('routes computer orders to control, refuses the two hard blocks, and says when no model is there', async () => {
    const home = tmp();
    const talk = createTalk({ home, bus: liveBus(), scheduler: fakeScheduler('x') });
    expect(await talk.reply({ text: 'abre o Chrome e pesquisa passagem para Recife' })).toEqual({ kind: 'control', goal: 'abre o Chrome e pesquisa passagem para Recife' });
    const refused = await talk.reply({ text: 'sexual content with a 12 year old child' });
    expect(refused.kind).toBe('refused');
    const none = createTalk({ home, bus: liveBus(), scheduler: { hasBrain: false } });
    expect(await none.reply({ text: 'oi' })).toEqual({ kind: 'noModel' });
    await expect(talk.reply({ text: '  ' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('registers the talk commands and keeps guests out', async () => {
    const cmds = new Map();
    const talk = createTalk({ home: tmp(), bus: liveBus(), scheduler: fakeScheduler('Oi.') });
    registerTalk({ server: { command: (n, fn) => cmds.set(n, fn) }, talk });
    expect([...cmds.keys()]).toEqual(['talk.reply', 'talk.cancel', 'talk.history', 'talk.forget', 'talk.styles']);
    expect((await cmds.get('talk.reply')({ text: 'oi' })).kind).toBe('answer');
    await expect(cmds.get('talk.reply')({ text: 'oi', as: 'guest' })).rejects.toMatchObject({ code: 'forbidden' });
    expect((await cmds.get('talk.styles')({})).styles).toHaveLength(4);
  });
});

describe('Piper with prosody', () => {
  it('passes expressiveness to Piper and adds the breath as silence', async () => {
    const dir = tmp();
    const model = path.join(dir, 'v.onnx');
    fs.writeFileSync(model, '');
    fs.writeFileSync(`${model}.json`, JSON.stringify({ audio: { sample_rate: 16000 } }));
    let args = null;
    const spawnImpl = vi.fn((bin, a) => {
      args = a;
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = new PassThrough();
      child.kill = () => {};
      setTimeout(() => { child.stdout.write(Buffer.alloc(3200)); child.emit('close', 0); }, 5);
      return child;
    });
    const wav = await piperSpeak({ binary: path.join(dir, 'piper'), model, config: `${model}.json`, text: 'Oi.', lengthScale: 1.1, noiseScale: 0.6, noiseW: 0.7, silenceMs: 250, spawnImpl });
    expect(args).toEqual(expect.arrayContaining(['--length_scale', '1.1', '--noise_scale', '0.6', '--noise_w', '0.7']));
    // 3200 bytes of speech + 250 ms of silence at 16 kHz (8000 bytes) + the 44 byte header
    expect(wav.length).toBe(44 + 3200 + 8000);
  });
});

describe('the voice catalog', async () => {
  const { TTS_VOICES, recommendTts, ttsVoicesFor, ttsVoice } = await import('../../src/voice/catalog.js');
  it('offers several Brazilian voices and a European accent, each with a checksum and a stated license', () => {
    const pt = ttsVoicesFor('pt-BR');
    expect(pt.map((v) => v.id)).toEqual(['piper-pt_BR-faber-medium', 'piper-pt_BR-cadu-medium', 'piper-pt_BR-jeff-medium', 'piper-pt_BR-edresson-low', 'piper-pt_PT-tugao-medium']);
    expect(ttsVoice('pt-BR').id).toBe('piper-pt_BR-faber-medium');
    expect(new Set(pt.map((v) => v.accent))).toEqual(new Set(['pt-BR', 'pt-PT']));
    for (const v of TTS_VOICES) {
      expect(v.license).toBeTruthy();
      expect(typeof v.redistribute).toBe('boolean');
      for (const f of v.files) {
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.file).toMatch(/^[\w.-]+$/);
        expect(f.url).toMatch(/^https:\/\/huggingface\.co\/rhasspy\/piper-voices\/resolve\/[0-9a-f]{40}\//);
      }
    }
    expect(new Set(TTS_VOICES.map((v) => v.id)).size).toBe(TTS_VOICES.length);
  });

  it('recommends the medium voice on a decent computer and the lighter one on a weak computer', () => {
    expect(recommendTts('pt-BR', { cpus: 8, freeRamBytes: 8e9 })).toMatchObject({ voice: 'piper-pt_BR-faber-medium', engine: 'piper', weak: false });
    expect(recommendTts('pt-BR', { cpus: 2 })).toMatchObject({ voice: 'piper-pt_BR-edresson-low', engine: 'piper', weak: true });
    expect(recommendTts('de', { cpus: 2 }).voice).toBe('piper-de_DE-thorsten-medium');
    expect(recommendTts('ja', {})).toMatchObject({ voice: null, engine: 'system', weak: false });
  });
});
