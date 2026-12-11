// Chat intents (ui/chat/intents.js): image, video, file format, screen, control and study tasks.
import { describe, it, expect } from 'vitest';
import { detectImage, detectVideo, detectFile, detectScreen, detectControl, detectTask, fileName } from '../../ui/chat/intents.js';

describe('image requests', () => {
  const cases = [
    ['crie uma imagem de um gato astronauta', 'um gato astronauta'],
    ['Gera uma ilustração de uma cidade futurista à noite', 'uma cidade futurista à noite'],
    ['create an image of a red fox in the snow', 'a red fox in the snow'],
    ['draw me a picture of mountains', 'mountains'],
    ['crea una imagen de un perro feliz', 'un perro feliz'],
    ['dessine-moi une image de la tour Eiffel', 'la tour Eiffel'],
    ['erstelle ein Bild von einem Leuchtturm', 'einem Leuchtturm'],
    ['crea un\'immagine di una spiaggia', 'una spiaggia'],
    ['нарисуй картинку кота', 'кота'],
  ];
  for (const [text, prompt] of cases) it(text, () => expect(detectImage(text)?.prompt).toBe(prompt));
  it('CJK', () => {
    expect(detectImage('猫の画像を作って')).toBeTruthy();
    expect(detectImage('고양이 그림을 그려줘')).toBeTruthy();
    expect(detectImage('生成一张猫的图片')).toBeTruthy();
  });
  it('ignores questions about images', () => {
    expect(detectImage('como funciona a compressao de imagem jpeg?')).toBe(null);
    expect(detectImage('what is an image sensor')).toBe(null);
  });
});

describe('other intents', () => {
  it('video', () => {
    expect(detectVideo('crie um video sobre o ciclo da agua')?.topic).toBe('o ciclo da agua');
    expect(detectVideo('make a video about volcanoes')?.topic).toBe('volcanoes');
    expect(detectVideo('como editar video no celular')).toBe(null);
  });
  it('file formats', () => {
    expect(detectFile('faz um resumo e gera um pdf')).toBe('pdf');
    expect(detectFile('monta uma planilha de gastos do mes')).toBe('xlsx');
    expect(detectFile('cria slides sobre fotossintese')).toBe('pptx');
    expect(detectFile('export it to Word')).toBe('docx');
    expect(detectFile('salva em csv')).toBe('csv');
    expect(detectFile('o que e um pdf?')).toBe(null);
    expect(detectFile('请做一个Excel表格')).toBe('xlsx');
  });
  it('screen and control', () => {
    expect(detectScreen('olha minha tela e me diz o erro')).toBe(true);
    expect(detectScreen('look at my screen')).toBe(true);
    expect(detectScreen('minha tela quebrou')).toBe(false);
    expect(detectControl('abre o excel e faz pra mim')).toBe(true);
    expect(detectControl('do it for me please')).toBe(true);
    expect(detectControl('eu faço depois')).toBe(false);
  });
  it('study tasks', () => {
    expect(detectTask('corrija minha redacao do enem')).toBe('redacao');
    expect(detectTask('faz flashcards de biologia')).toBe('flashcards');
    expect(detectTask('monte um simulado de historia')).toBe('quiz');
    expect(detectTask('resolva passo a passo: 2x + 3 = 7')).toBe('solve');
    expect(detectTask('qual a capital da franca')).toBe(null);
  });
  it('file names', () => {
    expect(fileName('Resumo: Fotossíntese e Respiração!', 'pdf')).toBe('resumo-fotossintese-e-respiracao.pdf');
    expect(fileName('', 'txt')).toBe('hivedesk.txt');
  });
});
