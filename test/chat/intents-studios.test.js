import { describe, it, expect } from 'vitest';
import { detectGif, detectSvg, detectMusic } from '../../ui/chat/intents-media.js';

describe('chat requests for the GIF studio', () => {
  it('reads "make a GIF of this" in every language', () => {
    for (const s of ['faz um gif disso', 'Faz um GIF desse vídeo', 'transforma isso em gif', 'make a gif of this', 'turn this into a GIF', 'make an animated gif of this',
      'haz un gif de esto', 'convierte esto en un gif', 'fais un gif de ça', 'mach ein gif daraus', 'fai una gif di questo', 'сделай гифку из этого', 'これをGIFにして', '이걸 GIF로 만들어줘', '把这个做成GIF', 'gif disso']) {
      expect(detectGif(s), s).toEqual({ mode: 'this' });
    }
  });
  it('reads a GIF from words and keeps the accents of the subject', () => {
    expect(detectGif('faz um gif de um gato dançando')).toEqual({ mode: 'prompt', prompt: 'um gato dançando' });
    expect(detectGif('create an animated gif of a bouncing ball')).toEqual({ mode: 'prompt', prompt: 'a bouncing ball' });
    expect(detectGif('crea un gif de un perro corriendo')).toEqual({ mode: 'prompt', prompt: 'un perro corriendo' });
  });
  it('leaves other messages alone', () => {
    for (const s of ['qual é o melhor formato, gif ou png?', 'what is a gif', 'faz um resumo disso', '', 'the gif you made is great']) expect(detectGif(s), s).toBeNull();
  });
});

describe('chat requests for the SVG studio', () => {
  it('reads the kind and the subject', () => {
    expect(detectSvg('cria um icone svg de casa')).toEqual({ kind: 'icon', prompt: 'casa' });
    expect(detectSvg('cria um ícone de foguete')).toEqual({ kind: 'icon', prompt: 'foguete' });
    expect(detectSvg('make a set of icons for a weather app')).toEqual({ kind: 'icons', prompt: 'a weather app' });
    expect(detectSvg('crie ícones para um app de clima')).toEqual({ kind: 'icons', prompt: 'um app de clima' });
    expect(detectSvg('desenha um diagrama em svg do fluxo de login')).toEqual({ kind: 'diagram', prompt: 'fluxo de login' });
    expect(detectSvg('create an svg chart of monthly sales')).toEqual({ kind: 'chart', prompt: 'monthly sales' });
    expect(detectSvg('faça um padrão de folhas')).toEqual({ kind: 'pattern', prompt: 'folhas' });
    expect(detectSvg('crie um logo em svg para padaria')).toEqual({ kind: 'logo', prompt: 'padaria' });
    expect(detectSvg('crie uma ilustração vetorial de uma montanha')).toEqual({ kind: 'art', prompt: 'uma montanha' });
    expect(detectSvg('erstelle ein SVG-Icon von einer Glocke')?.kind).toBe('icon');
    expect(detectSvg('vetoriza essa imagem')).toEqual({ kind: 'trace', prompt: 'vetoriza essa imagem' });
    expect(detectSvg('アイコンを作って')?.kind).toBe('icon');
  });
  it('leaves pictures, questions and music to the others', () => {
    for (const s of ['cria uma imagem de um gato', 'what is svg?', 'make a logo for my bakery', 'o que é um ícone?']) expect(detectSvg(s), s).toBeNull();
    expect(detectMusic('cria um icone svg de casa')).toBeNull();
  });
});
