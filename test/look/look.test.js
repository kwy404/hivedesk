import { describe, it, expect } from 'vitest';
import { createLook, TALK } from '../../src/look/engine.js';
import { mayCapture, maskSecrets } from '../../src/look/privacy.js';
import { guessKind, buildLookPrompt, pointsToOverlay, cleanPoints, readOpinion } from '../../src/look/opinion.js';
import { parseRect, parseXdotool, frontWindow } from '../../src/look/window.js';
import { detectLook, detectWatch, lookTalk } from '../../ui/look/intent.js';
import { registerLook } from '../../src/look/plugin.js';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

/** The test page: an error message at the top and a faint "Enviar" button at (1500, 820) of a 1920x1080 screen. */
function fakes(o = {}) {
  const drawn = [];
  const frames = [];
  const asked = [];
  const deps = {
    capture: async (opts) => ({ png: PNG, width: opts.region?.w || 1920, height: opts.region?.h || 1080, scale: 1, display: { x: 0, y: 0, w: 1920, h: 1080 } }),
    window: async () => o.window || { app: 'firefox', title: 'Checkout - Loja' },
    front: async () => o.front ?? { rect: { x: 100, y: 50, w: 1200, h: 800 }, password: false, units: 'physical' },
    ocr: async () => 'Erro 502: Bad Gateway\nSenha: hunter22\nEnviar',
    vision: o.vision === null ? null : {
      status: () => ({ ready: true }),
      ask: async (q) => {
        asked.push(q);
        return o.answer || { text: '', json: {
          kind: 'error', title: 'Erro e botao fraco',
          opinion: 'O erro 502 Bad Gateway quer dizer que o servidor da loja nao respondeu: tente de novo em alguns minutos. O botao Enviar tem contraste baixo (cinza claro no branco) e quase some.',
          verdict: 'Recarregue a pagina e aumente o contraste do botao.',
          points: [{ x: 300, y: 80, w: 400, h: 60, label: 'Erro 502', tone: 'problem' }, { x: 781.25, y: 759.26, w: 62.5, h: 37, label: 'Contraste baixo', tone: 'problem' }]
        } };
      }
    },
    turn: async (req) => { asked.push(req); return { text: '{"kind":"error","opinion":"O servidor falhou (502).","points":[]}' }; },
    overlay: o.overlay === null ? null : { available: async () => o.native !== false, draw: (c) => drawn.push(c), clear: () => {}, badge: async () => true },
    live: (t, d) => frames.push([t, d]),
    ...(o.deps || {})
  };
  return { deps, drawn, frames, asked };
}

describe('olha essa tela', () => {
  it('answers about the known error and the low contrast button and points the overlay at the button', async () => {
    const f = fakes();
    const look = createLook(f.deps);
    const r = await look.look({ question: 'olha essa tela', lang: 'pt-BR' });
    expect(r.kind).toBe('error');
    expect(r.opinion).toMatch(/502/);
    expect(r.opinion).toMatch(/contraste baixo/i);
    expect(r.via).toBe('vision');
    expect(r.drawn).toBe(true);
    // the button is at 1500,820 on the screen: a drawn box covers it and an arrow ends at its edge
    const cmds = f.drawn[0];
    const box = cmds.filter((c) => c.t === 'rect').find((b) => 1500 >= b.x && 1500 <= b.x + b.w && 820 >= b.y && 820 <= b.y + b.h);
    expect(box).toBeTruthy();
    const arrow = cmds.find((c) => c.t === 'arrow' && Math.abs(c.to[0] - (box.x - 4)) < 2);
    expect(arrow).toBeTruthy();
    expect(cmds.some((c) => c.t === 'label' && c.text === 'Contraste baixo')).toBe(true);
    // the model saw the OCR text with the password masked
    expect(f.asked[0].prompt).toContain('Erro 502');
    expect(f.asked[0].prompt).not.toContain('hunter22');
    expect(r.masked).toBe(1);
    expect(f.frames.some(([t]) => t === 'look.result')).toBe(true);
  });

  it('captures only the window in front, and maps points into that window', async () => {
    const f = fakes();
    const seen = [];
    f.deps.capture = async (opts) => { seen.push(opts); return { png: PNG, width: opts.region.w, height: opts.region.h, display: { x: 0, y: 0 } }; };
    const r = await createLook(f.deps).look({ target: 'window' });
    expect(seen[0].region).toEqual({ x: 100, y: 50, w: 1200, h: 800 });
    expect(r.target).toBe('window');
    const rect = r.overlay.find((c) => c.t === 'rect');
    expect(rect.x).toBeGreaterThanOrEqual(100);
    expect(rect.y).toBeGreaterThanOrEqual(50);
  });

  it('sends the marked picture to the chat when the overlay cannot draw on the screen', async () => {
    const f = fakes({ native: false });
    const r = await createLook(f.deps).look({});
    expect(r.drawn).toBe(false);
    expect(r.image).toMatch(/^data:image\/png;base64,/);
    expect(r.overlay.length).toBeGreaterThan(0);
  });

  it('skips private windows, password managers and focused password fields', async () => {
    await expect(createLook(fakes({ window: { app: 'chrome', title: 'Nova guia anonima - Google Chrome' } }).deps).look({})).rejects.toMatchObject({ code: 'private', message: 'private_window' });
    await expect(createLook(fakes({ window: { app: 'Bitwarden', title: 'Vault' } }).deps).look({})).rejects.toMatchObject({ code: 'private' });
    await expect(createLook(fakes({ front: { rect: { x: 0, y: 0, w: 10, h: 10 }, password: true, units: 'physical' } }).deps).look({})).rejects.toMatchObject({ message: 'password_field' });
    expect(mayCapture({ app: 'firefox', title: 'Navegacao privada' }, null).ok).toBe(false);
    expect(mayCapture({ app: 'code', title: 'app.js' }, { password: false }).ok).toBe(true);
  });

  it('masks secrets in the OCR text', () => {
    const m = maskSecrets('Usuario: ana\nSenha: abc123\nPassword ********\nCartao 4111 1111 1111 1111\nTotal 25,00');
    expect(m.text).toContain('Senha: [hidden]');
    expect(m.text).not.toContain('abc123');
    expect(m.text).not.toContain('4111 1111');
    expect(m.text).toContain('Total 25,00');
    expect(m.masked).toBe(2);
  });

  it('answers from the OCR text with the chat model when there is no vision model', async () => {
    const f = fakes({ vision: null });
    const r = await createLook(f.deps).look({ question: 'what is this?' });
    expect(r.via).toBe('ocr');
    expect(r.opinion).toContain('502');
    expect(r.points).toEqual([]);
    expect(f.asked[0].workerId).toBe('chat');
    expect(f.asked[0].messages[0].content).toMatch(/only have the text/);
  });

  it('refuses a question that hits a hard block before capturing', async () => {
    let captured = false;
    const f = fakes();
    f.deps.capture = async () => { captured = true; return { png: PNG, width: 10, height: 10 }; };
    const r = await createLook(f.deps).look({ question: 'nude photo of a 12 year old girl' });
    expect(r.refused).toBe(true);
    expect(captured).toBe(false);
  });

  it('a region needs a dragged rectangle', async () => {
    await expect(createLook(fakes().deps).look({ target: 'region' })).rejects.toMatchObject({ code: 'bad_request' });
    const f = fakes();
    const r = await createLook(f.deps).look({ target: 'region', region: { x: 10, y: 20, w: 300, h: 200 } });
    expect(r.origin).toEqual({ x: 10, y: 20 });
  });
});

describe('the opinion by kind', () => {
  it('guesses the kind from the screen text', () => {
    expect(guessKind('Traceback (most recent call last): ValueError')).toBe('error');
    expect(guessKind('iPhone 15 por R$ 900, pague via Pix urgente')).toBe('scam');
    expect(guessKind('', { app: 'EXCEL', title: 'vendas.xlsx' })).toBe('sheet');
    expect(guessKind('lichess.org analysis board')).toBe('game');
    expect(guessKind('Sales dashboard, KPI')).toBe('chart');
    expect(guessKind('Introducao ... conclusao', { app: 'WINWORD' })).toBe('essay');
    expect(guessKind('Escolha seu plano: Basico, Pro')).toBe('form');
    expect(guessKind('Figma - landing page')).toBe('design');
  });

  it('asks for the kind brief, the language and points in 0..1000', () => {
    const p = buildLookPrompt({ kind: 'design', question: 'o que acha?', lang: 'pt-BR', ocr: 'Comprar agora' });
    expect(p.system).toContain('Brazilian Portuguese');
    expect(p.system).toContain('0 to 1000');
    expect(p.user).toContain('senior designer');
    expect(p.user).toContain('contrast');
    expect(p.user).toContain('Comprar agora');
  });

  it('cleans points and maps them onto the screen', () => {
    const pts = cleanPoints([{ x: 500, y: 500, w: 100, h: 100, label: 'x' }, { x: 'a', y: 1 }, { x: 2000, y: -5 }]);
    expect(pts.length).toBe(2);
    expect(pts[1]).toMatchObject({ x: 1000, y: 0 });
    const cmds = pointsToOverlay([pts[0]], { origin: { x: 1920, y: 0 }, width: 1920, height: 1080 });
    expect(cmds[0]).toEqual({ t: 'rect', x: 2784, y: 486, w: 192, h: 108 });
    expect(readOpinion({ text: 'plain words' }, 'other')).toMatchObject({ opinion: 'plain words', points: [] });
  });

  it('reads window rectangles from each system', async () => {
    expect(parseRect('10 20 300 400 true')).toEqual({ rect: { x: 10, y: 20, w: 300, h: 400 }, password: true });
    expect(parseXdotool('WINDOW=1\nX=5\nY=6\nWIDTH=700\nHEIGHT=500\nSCREEN=0')).toEqual({ rect: { x: 5, y: 6, w: 700, h: 500 }, password: false });
    const r = await frontWindow({ platform: 'linux', has: () => true, run: async () => ({ stdout: 'X=1\nY=2\nWIDTH=3\nHEIGHT=4' }) });
    expect(r).toEqual({ rect: { x: 1, y: 2, w: 3, h: 4 }, password: false, units: 'physical' });
    expect(await frontWindow({ platform: 'linux', has: () => false })).toBe(null);
  });
});

describe('assiste comigo', () => {
  it('comments only when useful and as often as the talkativeness allows', async () => {
    let t = 0;
    let n = 0;
    const answers = [
      { json: { useful: false, importance: 0.1, comment: '' } },
      { json: { useful: true, importance: 0.5, comment: 'Faltou um acento em voce.' } },
      { json: { useful: true, importance: 0.9, comment: 'Esse link parece golpe.', points: [{ x: 100, y: 100, label: 'link' }] } }
    ];
    const f = fakes({ answer: null });
    f.deps.vision = { status: () => ({ ready: true }), ask: async () => answers[Math.min(n++, answers.length - 1)] };
    // every capture looks different
    let k = 0;
    f.deps.capture = async () => ({ png: Buffer.from(`frame${k++}`), width: 100, height: 100, display: { x: 0, y: 0 } });
    f.deps.now = () => t;
    f.deps.setTimer = () => 1;
    f.deps.clearTimer = () => {};
    const look = createLook(f.deps);
    expect(look.watchStart({ talk: 'quiet', lang: 'pt-BR' })).toMatchObject({ on: true, talk: 'quiet' });
    for (let i = 0; i < 3; i++) { t += 20000; await look.tick(); }
    const comments = f.frames.filter(([ty]) => ty === 'look.comment');
    // quiet needs importance 0.8: the 0.5 one stays quiet, the 0.9 one is said
    expect(comments.length).toBe(1);
    expect(comments[0][1].text).toContain('golpe');
    // right after a comment it keeps quiet for a while
    t += 1000;
    await look.tick();
    expect(look.watchState().lastWhy).toBe('quiet_time');
    expect(look.watchStop()).toEqual({ on: false });
    expect(f.frames.some(([ty, d]) => ty === 'look.watch' && d.on === false)).toBe(true);
    expect(TALK.chatty.min).toBeLessThan(TALK.quiet.min);
  });
});

describe('the phrases', () => {
  it('knows "olha essa tela" and the watch mode in the ten languages', () => {
    for (const s of ['olha essa tela', 'Olha minha tela e me diz o que acha', 'look at my screen', 'what do you think of my screen?', 'mira mi pantalla', 'regarde mon écran', 'schau dir meinen Bildschirm an', 'guarda il mio schermo', '画面を見て', '내 화면 봐줘', '看看我的屏幕', 'посмотри на мой экран']) {
      expect(detectLook(s), s).toBeTruthy();
    }
    expect(detectLook('olha essa janela')).toMatchObject({ target: 'window' });
    expect(detectLook('como faco um bolo')).toBe(null);
    expect(detectWatch('assiste comigo')).toBeTruthy();
    expect(detectWatch('watch with me')).toBeTruthy();
    expect(detectWatch('mira conmigo')).toBeTruthy();
    expect(detectWatch('para de assistir')).toMatchObject({ stop: true });
    expect(lookTalk('assiste comigo mas fala pouco')).toBe('quiet');
    expect(lookTalk('watch with me and talk a lot')).toBe('chatty');
  });
});

describe('the commands', () => {
  it('are for the person at this computer, and a tray look reaches the main window', async () => {
    const cmds = {};
    const frames = [];
    const f = fakes();
    registerLook({ server: { command: (n, fn) => { cmds[n] = fn; } }, engine: createLook(f.deps), bus: { live: (t, d) => frames.push([t, d]) } });
    await expect(cmds['look.screen']({ as: 'guest' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(cmds['look.screen']({}, null, { origin: { kind: 'peer' } })).rejects.toMatchObject({ code: 'forbidden' });
    const r = await cmds['look.screen']({ announce: true }, null, { origin: { kind: 'user' } });
    expect(r.kind).toBe('error');
    expect(frames.find(([t]) => t === 'look.done')[1].via).toBe('tray');
  });
});
