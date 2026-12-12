import { describe, it, expect } from 'vitest';
import { quickCommand, programFor } from '../../src/live/commands.js';
import { createVoiceControl } from '../../src/live/voicecontrol.js';
import { classifyAction } from '../../src/control/gate.js';

const has = (n) => ['gedit', 'gnome-calculator'].includes(n);

describe('short spoken orders', () => {
  it('maps opening an app to the program of each system', () => {
    expect(quickCommand('Abrir o bloco de notas', { platform: 'linux', has })).toMatchObject({ type: 'open', app: 'notepad', target: 'gedit' });
    expect(quickCommand('abre o bloco de notas', { platform: 'win32' })).toMatchObject({ type: 'open', target: 'notepad' });
    expect(quickCommand('open notepad', { platform: 'darwin' })).toMatchObject({ type: 'open', target: 'TextEdit' });
    expect(quickCommand('abre a calculadora por favor', { platform: 'linux', has })).toMatchObject({ target: 'gnome-calculator' });
    expect(programFor('terminal', { platform: 'linux', has: () => false })).toBe('gnome-terminal');
  });
  it('maps typing, keys and scrolling', () => {
    expect(quickCommand('digita bom dia mundo')).toMatchObject({ type: 'type', text: 'bom dia mundo' });
    expect(quickCommand('salva', { platform: 'linux' })).toMatchObject({ type: 'key', keys: 'ctrl+s' });
    expect(quickCommand('salva', { platform: 'darwin' })).toMatchObject({ keys: 'cmd+s' });
    expect(quickCommand('desfaz')).toMatchObject({ keys: 'ctrl+z' });
    expect(quickCommand('rola para baixo')).toMatchObject({ type: 'scroll', dy: 5 });
  });
  it('marks the risky ones so the gate asks', () => {
    for (const [text, kind] of [['apaga isso', 'delete'], ['envia a mensagem', 'send'], ['fecha a janela', 'other']]) {
      const a = quickCommand(text, { platform: 'linux' });
      expect(a.irreversible).toBe(true);
      expect(classifyAction(a)).toMatchObject({ irreversible: true, kind });
    }
    expect(classifyAction(quickCommand('abre o bloco de notas', { platform: 'linux', has }))).toEqual({ irreversible: false });
  });
  it('leaves longer tasks and questions to the screen loop', () => {
    for (const t of ['abre o Chrome e pesquisa passagem para Recife', 'escreve um e-mail para o professor pedindo prorrogacao', 'apaga o arquivo relatorio de vendas', 'organiza meus downloads por tipo', 'como eu abro o bloco de notas', 'o que e um bloco de notas']) {
      expect(quickCommand(t, { platform: 'linux', has })).toBe(null);
    }
  });
});

describe('voice control runs a short order at once', () => {
  const make = (answers) => {
    const did = [];
    const frames = [];
    const vc = createVoiceControl({
      input: { open: async (t) => did.push(['open', t]), type: async (t) => did.push(['type', t]), key: async (k) => did.push(['key', k]), scroll: async (dx, dy) => did.push(['scroll', dy]), release() {} },
      capture: async () => ({ png: Buffer.alloc(0), width: 10, height: 10 }), classifyAction,
      speak: async () => {}, listen: async () => answers.shift() || '', emit: (type, data) => frames.push({ type, data }), lang: 'pt-BR', platform: 'linux', has
    });
    return { vc, did, frames };
  };
  it('opens the app without the vision loop', async () => {
    const { vc, did, frames } = make([]);
    const r = await vc.run('abrir o bloco de notas');
    expect(r).toMatchObject({ done: true, via: 'quick' });
    expect(did).toEqual([['open', 'gedit']]);
    expect(frames.some((f) => f.type === 'live.confirm')).toBe(false);
  });
  it('asks before deleting: a spoken no blocks it, a yes does it', async () => {
    const no = make(['não']);
    const r1 = await no.vc.run('apaga isso');
    expect(r1).toMatchObject({ done: false, stoppedBy: 'refused', via: 'quick' });
    expect(no.did).toEqual([]);
    expect(no.frames.find((f) => f.type === 'live.confirm').data.kind).toBe('delete');
    const yes = make(['sim']);
    const r2 = await yes.vc.run('apaga isso');
    expect(r2.done).toBe(true);
    expect(yes.did).toEqual([['key', 'delete']]);
  });
});
