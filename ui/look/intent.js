// The words that ask for "Olha essa tela" (an opinion about the screen) and "Assiste comigo" (watch with me),
// in the ten languages of the app. Pure, shared by the chat and the tests.

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

const LOOK = [
  /\b(?:olha|olhe|ve|veja|da uma olhada n)\w* (?:a |essa |esta |nessa |nesta |minha |na minha )?(?:tela|janela)\b/,
  /\bo que (?:voce )?acha (?:d[ae]ss?a|da minha) (?:tela|janela)\b/,
  /\b(?:look at|check out|take a look at|have a look at) (?:my|this|the) (?:screen|window)\b/,
  /\bwhat do you think (?:of|about) (?:my|this|the) (?:screen|window)\b/,
  /\b(?:mira|mire|echa un vistazo a) (?:mi|esta|la) (?:pantalla|ventana)\b/,
  /\bque (?:te parece|opinas de) (?:mi|esta) pantalla\b/,
  /\bregarde(?:z)? (?:mon|cet|l') ?(?:ecran|fenetre)\b/,
  /\b(?:schau|sieh) (?:dir )?(?:meinen|diesen|den) (?:bildschirm|fenster)\b/,
  /\b(?:guarda|dai un'occhiata a) (?:il mio|questo|lo) (?:schermo|finestra)\b/,
  /(?:^|\s)(?:посмотри|глянь) на (?:мой |этот )?(?:экран|окно)/
];
const LOOK_CJK = /(画面を見て|この画面|画面どう思う|내 화면|이 화면 봐|화면 좀 봐|看看我的屏幕|看一下我的屏幕|看看这个屏幕|看我的屏幕)/;

const WATCH = [
  /\b(?:assiste|assista|ve|veja|acompanha) (?:isso |isto )?comigo\b/,
  /\b(?:watch|look) (?:this |it )?with me\b/,
  /\b(?:mira|ve) (?:esto )?conmigo\b/,
  /\bregarde(?:z)? avec moi\b/,
  /\b(?:schau|sieh) mit mir\b/,
  /\bguarda con me\b/,
  /(?:^|\s)смотри со мной/
];
const WATCH_CJK = /(一緒に見て|같이 봐|陪我看|跟我一起看)/;
const STOP = /\b(?:para|pare|parar) de (?:assistir|olhar|ver)\b|\bstop watching\b|\bdeja de mirar\b|\barrete de regarder\b|\bhor auf zu (?:schauen|sehen)\b|\bsmetti di guardare\b|хватит смотреть|見るのをやめて|그만 봐|别看了/;

/**
 * "olha essa tela": { target: 'screen' | 'window' } or null.
 * @param {string} text
 */
export function detectLook(text) {
  const raw = String(text || '');
  const f = fold(raw);
  if (detectWatch(raw)) return null;
  if (LOOK.some((re) => re.test(f)) || LOOK.some((re) => re.test(raw.toLowerCase())) || LOOK_CJK.test(raw)) {
    return { target: /\b(?:janela|window|ventana|fenetre|fenster|finestra)\b|окно/.test(f) || /ウィンドウ|창|窗口/.test(raw) ? 'window' : 'screen' };
  }
  return null;
}

/** "assiste comigo": { stop?: true } or null. */
export function detectWatch(text) {
  const raw = String(text || '');
  const f = fold(raw);
  if (STOP.test(f) || STOP.test(raw)) return { stop: true };
  if (WATCH.some((re) => re.test(f)) || WATCH.some((re) => re.test(raw.toLowerCase())) || WATCH_CJK.test(raw)) return { stop: false };
  return null;
}

/** How talkative the person asked it to be: 'quiet' | 'chatty' | null (the setting). */
export function lookTalk(text) {
  const f = fold(text);
  if (/\b(?:fala pouco|so quando (?:for )?importante|quiet|only when important|habla poco|parle peu|wenig reden|parla poco|tranquil)/.test(f)) return 'quiet';
  if (/\b(?:fala bastante|comenta tudo|talk a lot|comment on everything|habla mucho|parle beaucoup|rede viel|parla molto)/.test(f)) return 'chatty';
  return null;
}
