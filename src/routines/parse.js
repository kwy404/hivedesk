// Plain words to a routine without a model, for the common phrases in Portuguese and English (and many in
// Spanish): "todo dia as 10h me manda o preco do BTC", "toda segunda 8h resumo das noticias de tecnologia",
// "me avisa se o dolar passar de 6 reais", "a cada hora confere se saiu nota no site da faculdade",
// "lembra de beber agua a cada 2h", "me avisa se o RSI do BTC passar de 70", "quando chegar um PDF em Downloads",
// "quando a bateria estiver fraca", "ao nascer do sol". The chat model does the rest (src/routines/plugin.js);
// this is the fallback and the fast path. Returns { routine, needs, confidence } or null when it understood
// nothing. `needs` lists what the person still has to fill (url, place, folder, repo).
import { symbolsIn } from '../markets/intent.js';
import { fold } from '../markets/symbols.js';

const WD = [
  [0, /\b(domingos?|sundays?|domingo)\b/], [1, /\b(segundas?(?:-feiras?)?|mondays?|lunes)\b/], [2, /\b(tercas?(?:-feiras?)?|tuesdays?|martes)\b/],
  [3, /\b(quartas?(?:-feiras?)?|wednesdays?|miercoles)\b/], [4, /\b(quintas?(?:-feiras?)?|thursdays?|jueves)\b/], [5, /\b(sextas?(?:-feiras?)?|fridays?|viernes)\b/],
  [6, /\b(sabados?|saturdays?)\b/]
];
const DAILY = /\b(todo(?:s os)? dias?|diariamente|every ?day|daily|each day|cada dia|todos los dias|toda manha|todas as manhas|toda noite|todas as noites|every morning|every night|every evening)\b/;
const WEEKDAYS = /\b(dias uteis|dia util|weekdays|de segunda a sexta|monday to friday|lunes a viernes)\b/;
const WEEKEND = /\b(fins? de semana|weekends?)\b/;
const EVERY = /\b(?:a cada|cada|every|de)\s+(\d{1,3})?\s*(?:em \d{1,3}\s*)?(minutos?|minutes?|mins?|m|horas?|hrs?|h|hours?|dias?|days?|semanas?|weeks?)\b/;
const EVERY_ONE = /\b(?:a cada|cada|every|toda)\s+(hora|minuto|hour|minute)\b/;
const HOURLY = /\b(de hora em hora|hourly)\b/;
const TIME = /(?:\b(?:as|a|at|a las|las|pelas?)\s+)?\b(\d{1,2})(?:(?:h|:)(\d{2})?|\s*(am|pm)|\s*horas?)\b/;
const MORNING = /\b(de manha|pela manha|in the morning|toda manha|every morning)\b/;
const NIGHT = /\b(a noite|de noite|at night|every night|every evening|toda noite)\b/;
const ABOVE = /\b(passar de|passar dos|passe de|ultrapassar|ficar acima de|subir acima de|subir para|chegar a|chegar em|for maior que|maior que|acima de|goes above|go above|above|over|exceeds?|rises above|hits|supera\w*)\s*(?:r\$|us\$|\$|u\$s)?\s*(-?\d+(?:[.,]\d+)?)/;
const BELOW = /\b(cair abaixo de|cair para|cair a|ficar abaixo de|baixar de|for menor que|menor que|abaixo de|goes below|go below|below|under|drops below|falls below|drops to)\s*(?:r\$|us\$|\$)?\s*(-?\d+(?:[.,]\d+)?)/;
const PCT = /\b(cair|caiu|subir|subiu|variar|mexer|mudar|drops?|falls?|rises?|moves?|changes?)\s+(?:mais (?:de|que)\s+|more than\s+|by\s+)?(\d+(?:[.,]\d+)?)\s*%/;
const SINCE_NOTICE = /\b(desde o ultimo aviso|since the last (?:alert|notice))\b/;
const ONLY_CHANGED = /\b(so (?:me )?avis\w* se mud\w*|so se mudar|only if (?:it )?changed?|only when it changes)\b/;
const NOTIFY = /\b(me avis\w*|avis\w*|notifi\w*|alert\w*|me lembr\w*|lembr\w*|remind\w*|me manda\w*|manda\w*|me envi\w*|envi\w*|send me|tell me|me diz|me fal\w*|avisame|recuerdame)\b/;
const REMIND = /^(?:me\s+)?(?:lembr[ae]r?(?:-me)?|remind me|recuerdame)\s*(?:de|to|que|a)?\s+/;
const ASK = /\b(resum\w*|summar\w*|noticias?|news|ideias?|ideas?|lista|list|plano|plan|explica\w*|escrev\w*|write|briefing|relatorio|report|analis\w*|sugest\w*|dicas?|tips?)\b/;
const SPEAK = /\b(fal[ae] em voz alta|em voz alta|out loud|aloud|speak|diga em voz|leia em voz)\b/;
const PHONE = /\b(no celular|no telefone|on my phone|to my phone|no meu celular|en el celular)\b/;
const URL = /\bhttps?:\/\/[^\s<>"']+/i;
const PAGE = /\b(site|pagina|page|portal|loja|store|vaga|vagas|jobs?|nota|notas|grades?|resultado)\b/;
const CHANGE = /\b(mud\w*|atualiz\w*|saiu|sair|sai |change\w*|update\w*|new|novo|nova|aparec\w*|publica\w*)\b/;
const FEED = /\b(rss|feed|atom)\b/;
const FILE = /\b(arquivo novo|novo arquivo|new file|chegar um|chegar uma|aparecer um|aparecer uma|pdf novo|novo pdf|quando (?:um|uma) \w+ (?:chegar|aparecer)|baixar um|file arrives)\b/;
const FOLDERS = { downloads: '~/Downloads', download: '~/Downloads', documentos: '~/Documents', documents: '~/Documents', desktop: '~/Desktop', 'area de trabalho': '~/Desktop', imagens: '~/Pictures', pictures: '~/Pictures' };
const PC = [
  ['login', /\b(ligar o (?:pc|computador)|liga\w* o (?:pc|computador)|iniciar o (?:pc|computador)|quando eu entrar|fizer login|log in|logon|startup|when i start|turn on (?:the|my) (?:pc|computer)|al encender)\b/],
  ['battery_low', /\b(bateria (?:baixa|fraca|acabando|no fim)|battery (?:is )?low|low battery|bateria estiver (?:baixa|fraca))\b/],
  ['idle', /\b(ficar parado|ficar inativo|ausente|idle|away from|sem usar)\b/],
  ['usb', /\b(pendrive|pen drive|usb|plugar|conectar um dispositivo|plug in)\b/],
  ['download_done', /\b(download terminar|terminar o download|download (?:acabar|finished|completes?|finish)|baixar terminar)\b/],
  ['app_open', /\b((?:quando|when|se|if)\s+(?:eu\s+|i\s+)?(?:abrir|abro|open)(?:\s+(?:o|a|the))?)\s+([a-z0-9._-]{2,30})/],
  ['app_close', /\b((?:quando|when|se|if)\s+(?:eu\s+|i\s+)?(?:fechar|fecho|close)(?:\s+(?:o|a|the))?)\s+([a-z0-9._-]{2,30})/]
];
const PHONE_EV = [['charging', /\b(celular|telefone|phone)\b.*\b(carregando|na tomada|charging|plugged)\b|\b(carregar o celular|charging my phone)\b/], ['wifi', /\b(wi-?fi)\b/], ['notification', /\b(notificac\w* no celular|phone notification|notifica\w* do celular)\b/]];
const LOC = /\b(chegar em casa|chegar no trabalho|chegar na faculdade|sair de casa|sair do trabalho|arrive (?:at )?home|get home|leave home|leave work|arrive at work|chegar|sair de)\b/;
const SUN = /\b(nascer do sol|amanhecer|sunrise|por do sol|anoitecer|entardecer|sunset)\b/;
const WEATHER = /\b(temperatura|temperature|graus|chuva|chover|rain)\b/;
const RSI = /\b(rsi|ifr)\b/;
const CI = /\b(ci|build|pipeline|actions)\b.*\b(quebr\w*|falh\w*|fail\w*|break\w*|vermelho|red)\b/;

const UNIT_MS = (u) => (/^(m|min)/.test(u) ? 60e3 : /^(h|hora|hour|hr)/.test(u) ? 3600e3 : /^(d|dia|day)/.test(u) ? 86400e3 : /^(s|sem|week)/.test(u) ? 7 * 86400e3 : 3600e3);
const num = (s) => Number(String(s).replace(',', '.'));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Cuts the trigger words to leave the thing to do ("lembra de beber agua a cada 2h" -> "beber agua"). */
function leftover(text, cuts) {
  let s = ` ${fold(text)} `;
  for (const re of cuts) s = s.replace(new RegExp(re.source, 'g'), ' ');
  s = s.replace(REMIND, '').replace(/\b(me avis\w*|me manda\w*|me envi\w*|send me|tell me|me diz|me lembr\w*|lembr\w* de|lembr\w*|remind me to|remind me|notify me|alert me|por favor|please)\b/g, ' ');
  s = s.replace(/\b(quando|when|ao|se|if|eu|i|estiver|for|is|todos?|todas?|me|my)\b/g, ' ');
  return s.replace(/\s+/g, ' ').replace(/^[\s,.;:]+|[\s,.;:?!]+$/g, '').replace(/^((de|to|que|a|e|o|do|da)\s+)+/, '').trim();
}

/**
 * @param {string} text
 * @param {{ now?: number, lang?: string }} [o]
 * @returns {{ routine: object, needs: string[], confidence: number } | null}
 */
export function parseRoutine(text, o = {}) {
  const raw = String(text || '').trim().slice(0, 400);
  const t = ` ${fold(raw)} `;
  if (!t.trim()) return null;
  const now = o.now ?? Date.now();
  const needs = [];
  let trigger = null;
  let conditions = null;
  const actions = [];
  const cuts = [];
  let area = 'other';
  let score = 0;

  // what is watched: a price, an indicator, the weather
  const syms = symbolsIn(raw).filter((s) => s.kind !== 'tesouro');
  const above = ABOVE.exec(t);
  const below = BELOW.exec(t);
  const pct = PCT.exec(t);
  let source = null;
  if (RSI.test(t) && syms[0]) { source = { kind: 'indicator', symbol: syms[0].symbol, name: 'rsi', range: '6m' }; area = 'investor'; }
  else if (syms[0]) { source = { kind: 'quote', symbol: syms[0].symbol }; area = 'investor'; }
  else if (WEATHER.test(t)) source = { kind: 'weather', field: /chuva|chover|rain/.test(t) ? 'rainChance' : 'temp', day: /amanha|tomorrow/.test(t) ? 'tomorrow' : 'today' };

  // when: clock, weekdays, intervals, the sun
  const every = EVERY.exec(t);
  const everyOne = EVERY_ONE.exec(t);
  let everyMs = null;
  if (every && every[2]) { everyMs = (every[1] ? Number(every[1]) : 1) * UNIT_MS(every[2]); cuts.push(EVERY); }
  else if (everyOne) { everyMs = UNIT_MS(everyOne[1]); cuts.push(EVERY_ONE); }
  else if (HOURLY.test(t)) { everyMs = 3600e3; cuts.push(HOURLY); }
  const days = WD.filter(([, re]) => re.test(t)).map(([d]) => d);
  WD.forEach(([, re]) => cuts.push(re));
  const tm = TIME.exec(t.replace(EVERY, ' ').replace(PCT, ' ').replace(ABOVE, ' ').replace(BELOW, ' '));
  let at = null;
  if (tm) {
    let h = Number(tm[1]);
    const mi = tm[2] ? Number(tm[2]) : 0;
    if (tm[3] === 'pm' && h < 12) h += 12;
    if (tm[3] === 'am' && h === 12) h = 0;
    if (h <= 23 && mi <= 59) { at = `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`; cuts.push(TIME); }
  }
  if (!at && MORNING.test(t)) at = '08:00';
  if (!at && NIGHT.test(t)) at = '20:00';
  cuts.push(DAILY, WEEKDAYS, WEEKEND, MORNING, NIGHT, /\btoda(s)?\b/, /\bevery\b/, /\bon\b/, /\bhoje\b|\btoday\b/);

  const url = URL.exec(raw)?.[0] || null;
  if (url) cuts.push(new RegExp(fold(url).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const pcHit = PC.map(([ev, re]) => [ev, re.exec(t)]).find(([, m]) => m);
  const phoneHit = PHONE_EV.find(([, re]) => re.test(t));
  const sun = SUN.exec(t);

  if (source && (above || below || pct)) {
    trigger = { type: 'value', source, everyMs: everyMs || (source.kind === 'weather' ? 3600e3 : 5 * 60e3) };
    const items = [];
    if (above) items.push({ kind: 'crosses', dir: 'above', value: num(above[2]) });
    if (below) items.push({ kind: 'crosses', dir: 'below', value: num(below[2]) });
    if (pct) items.push({ kind: 'movedPct', pct: num(pct[2]), dir: /cair|caiu|drop|fall/.test(pct[1]) ? 'down' : /subir|subiu|rise/.test(pct[1]) ? 'up' : 'any', since: SINCE_NOTICE.test(t) || !items.length ? 'notified' : 'last' });
    conditions = items.length > 1 ? { op: above && below ? 'or' : 'and', items } : items[0];
    cuts.push(ABOVE, BELOW, PCT, SINCE_NOTICE);
    score += 3;
  } else if (url && FEED.test(t)) {
    trigger = { type: 'feed', url, everyMs: everyMs || 3600e3 };
    score += 3;
  } else if ((url || PAGE.test(t)) && CHANGE.test(t) && !(DAILY.test(t) || days.length) ) {
    trigger = { type: 'page', url: url || '', everyMs: Math.max(5 * 60e3, everyMs || 3600e3), mode: 'change' };
    conditions = { kind: 'changed' };
    if (!url) needs.push('url');
    if (/\b(nota|notas|grade|faculdade|universidade|escola|prova)\b/.test(t)) area = 'student';
    if (/\b(vaga|vagas|jobs?)\b/.test(t)) area = 'dev';
    score += 2;
  } else if (CI.test(t)) {
    trigger = { type: 'page', url: '', everyMs: 15 * 60e3, mode: 'change' };
    conditions = { kind: 'contains', text: 'failure' };
    needs.push('repo');
    area = 'dev';
    score += 2;
  } else if (FILE.test(t) || (/\b(pdf|arquivo|file)\b/.test(t) && Object.keys(FOLDERS).some((k) => t.includes(` ${k} `)))) {
    const folder = Object.entries(FOLDERS).find(([k]) => t.includes(` ${k} `))?.[1] || '~/Downloads';
    const pattern = /\bpdf\b/.test(t) ? '*.pdf' : /\b(foto|imagem|image|photo)\b/.test(t) ? '*.jpg' : undefined;
    trigger = { type: 'file', path: folder, on: 'add', ...(pattern ? { pattern } : {}) };
    cuts.push(FILE, /\b(em|na|no|in|to)\s+(downloads?|documentos|documents|desktop|imagens|pictures)\b/, /\bpdf\b/);
    score += 2;
  } else if (pcHit) {
    const [ev, m] = pcHit;
    trigger = { type: 'pc', event: ev, ...(m[2] ? { app: m[2].trim().split(' ')[0] } : {}) };
    cuts.push(PC.find(([e]) => e === ev)[1]);
    score += 2;
  } else if (phoneHit) {
    trigger = { type: 'phone', event: phoneHit[0] };
    cuts.push(phoneHit[1]);
    score += 2;
  } else if (sun) {
    trigger = { type: 'sun', event: /por do sol|anoitecer|entardecer|sunset/.test(sun[1]) ? 'sunset' : 'sunrise', offsetMin: 0 };
    cuts.push(SUN);
    area = 'home';
    score += 2;
  } else if (LOC.test(t) && /\b(quando|when|ao|se|if)\b/.test(t)) {
    const leave = /\b(sair|leave)\b/.test(t);
    trigger = { type: 'location', on: leave ? 'leave' : 'enter', place: { name: /casa|home/.test(t) ? 'Casa' : /trabalho|work/.test(t) ? 'Trabalho' : /faculdade/.test(t) ? 'Faculdade' : '', lat: NaN, lon: NaN, radiusM: 300 } };
    needs.push('place');
    cuts.push(LOC);
    area = 'home';
    score += 2;
  } else if (everyMs && !at && !(DAILY.test(t) || days.length)) {
    trigger = { type: 'interval', everyMs };
    score += 2;
  } else if (at || DAILY.test(t) || days.length || WEEKDAYS.test(t) || WEEKEND.test(t)) {
    const d = WEEKDAYS.test(t) ? [1, 2, 3, 4, 5] : WEEKEND.test(t) ? [0, 6] : days;
    trigger = { type: 'time', at: at || '08:00', ...(d.length ? { days: d } : {}) };
    if (source) trigger.source = source;
    score += at ? 3 : 2;
  } else {
    const rel = /\b(?:em|daqui a|in)\s+(\d{1,3})\s*(minutos?|min|horas?|h|hours?|minutes?)\b/.exec(t);
    if (rel) { trigger = { type: 'once', at: now + Number(rel[1]) * UNIT_MS(rel[2]) }; cuts.push(/\b(?:em|daqui a|in)\s+\d{1,3}\s*(minutos?|min|horas?|h|hours?|minutes?)\b/); score += 2; }
  }
  if (!trigger) return null;
  if (ONLY_CHANGED.test(t) && conditions?.kind !== 'changed') { conditions = conditions ? { op: 'and', items: [conditions, { kind: 'changed' }] } : { kind: 'changed' }; cuts.push(ONLY_CHANGED); }

  // what to do
  const wantsPhone = PHONE.test(t);
  cuts.push(PHONE, SPEAK);
  const rest = leftover(raw, cuts);
  const DEFAULT = { file: 'Novo arquivo: {{label}}', pc: { login: 'Bom dia, o computador ligou', battery_low: 'Bateria baixa: {{pct}}%', idle: 'Voce esta parado ha um tempo', usb: 'Dispositivo conectado: {{label}}', download_done: 'Download terminado: {{label}}', app_open: 'Abriu {{app}}', app_close: 'Fechou {{app}}' }[trigger.event], phone: 'Celular: {{text}}', sun: trigger.event === 'sunset' ? 'Por do sol' : 'Nascer do sol', location: trigger.on === 'leave' ? 'Saiu de {{place}}' : 'Chegou em {{place}}' }[trigger.type];
  if (source?.kind === 'weather' && trigger.type === 'time') {
    actions.push({ type: 'notify', title: source.field === 'temp' ? 'Temperatura' : 'Chuva', text: source.field === 'temp' ? 'Temperatura: {{value}} C ({{label}}, {{source}})' : 'Chance de chuva: {{value}}% ({{label}}, {{source}})', ...(wantsPhone ? { phone: true } : {}) });
  } else if (source?.kind === 'quote' && trigger.type === 'time') {
    actions.push({ type: 'quote', symbols: syms.slice(0, 4).map((s) => s.symbol), ...(wantsPhone ? { notify: { phone: true } } : {}) });
  } else if (trigger.type === 'value') {
    const label = source.kind === 'indicator' ? `RSI ${source.symbol}` : source.kind === 'weather' ? (source.field === 'temp' ? 'Temperatura' : 'Chance de chuva') : source.symbol;
    actions.push({ type: 'notify', title: label, text: `${label}: {{value}}${source.kind === 'weather' ? (source.field === 'temp' ? ' C' : '%') : ''} ({{source}}, {{time}})`, ...(wantsPhone ? { phone: true } : {}) });
  } else if (ASK.test(t) && !REMIND.test(fold(raw))) {
    actions.push({ type: 'ask', prompt: rest || raw, notify: true, web: /noticia|news|hoje|today|clima|tempo|weather/.test(t) });
    if (/noticias?|news/.test(t)) area = area === 'other' ? 'home' : area;
    if (/\bpost|conteudo|video|youtube|instagram|tiktok\b/.test(t)) area = 'creator';
  } else if (trigger.type === 'page' || trigger.type === 'feed') {
    actions.push({ type: 'notify', title: trigger.type === 'feed' ? 'Novidade' : 'Pagina mudou', text: trigger.type === 'feed' ? '{{label}}' : '{{label}} mudou', ...(wantsPhone ? { phone: true } : {}) });
  } else {
    const what = rest.length >= 3 ? rest : DEFAULT || raw;
    actions.push({ type: 'notify', title: cap(what).slice(0, 60), text: cap(what), ...(wantsPhone ? { phone: true } : {}) });
  }
  if (SPEAK.test(t)) actions.push({ type: 'speak', text: '{{output}}' });
  if (NOTIFY.test(t)) score += 1;
  const name = cap(raw.replace(/\s+/g, ' ')).slice(0, 80);
  return { routine: { name, text: raw, lang: o.lang || '', area, trigger, conditions, actions }, needs, confidence: Math.min(1, score / 5) };
}
