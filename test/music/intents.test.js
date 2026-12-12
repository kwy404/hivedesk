// Chat requests that start the music maker or the 3D maker, in the 10 UI languages, and look-alikes that do not.
import { describe, it, expect } from 'vitest';
import { detectMusic, detectModel3d } from '../../ui/chat/intents-media.js';

describe('music requests', () => {
  it('finds them in every language', () => {
    for (const s of ['faça uma música calma', 'faz uma musica animada de 30 segundos', 'compose a sad song', 'make me a lofi beat', 'crea una canción triste',
      'fais une musique calme', 'mach mir ein ruhiges Lied', 'componi una canzone allegra', 'сделай спокойную музыку', '穏やかな音楽を作って', '잔잔한 음악 만들어줘', '生成一首轻松的音乐', 'crie uma trilha sonora épica']) {
      expect(detectMusic(s), s).toEqual({ prompt: s });
    }
  });
  it('leaves questions and lists to the chat', () => {
    for (const s of ['qual a melhor música do Queen?', 'me fala sobre música clássica', 'faça uma lista de músicas', 'make a video about music', '']) expect(detectMusic(s), s).toBeNull();
  });
});

describe('3D model requests', () => {
  it('finds them and keeps what the model is of', () => {
    expect(detectModel3d('crie um modelo 3D de uma cadeira')).toEqual({ prompt: 'uma cadeira' });
    expect(detectModel3d('make a 3D model of a red car')).toEqual({ prompt: 'a red car' });
    expect(detectModel3d('erstelle ein 3D-Modell von einem Baum')).toEqual({ prompt: 'einem baum' });
    expect(detectModel3d("fais un modèle 3D d'une maison")).toEqual({ prompt: 'une maison' });
    expect(detectModel3d('faça uma cadeira em 3d')).toEqual({ prompt: 'cadeira' });
    expect(detectModel3d('создай 3D модель стула')).toEqual({ prompt: 'стула' });
    for (const s of ['椅子の3Dモデルを作って', '의자 3D 모델 만들어줘', '生成一个椅子的3D模型']) expect(detectModel3d(s)).toEqual({ prompt: s });
  });
  it('leaves other talk about 3D to the chat', () => {
    expect(detectModel3d('o que é impressão 3d?')).toBeNull();
    expect(detectModel3d('')).toBeNull();
  });
});
