// Travel updates: when the automatic location (src/world/oslocation.js) shows a new city or country, one notice
// with the local time and its difference, the weather now and the local currency against the home one. The
// same moment is the routine event "world.travel". Texts in the 10 app languages.
import { CURRENCY } from '../world/oslocation.js';

const T = {
  en: { title: 'You are in {place}', time: 'Local time {time}{diff}.', ahead: ' ({h} h ahead of {home})', behind: ' ({h} h behind {home})', temp: 'Now {temp} degrees.', money: '1 {from} = {rate} {to}.' },
  'pt-BR': { title: 'Você está em {place}', time: 'Hora local {time}{diff}.', ahead: ' ({h} h a mais que {home})', behind: ' ({h} h a menos que {home})', temp: 'Agora {temp} graus.', money: '1 {from} = {rate} {to}.' },
  es: { title: 'Estás en {place}', time: 'Hora local {time}{diff}.', ahead: ' ({h} h más que {home})', behind: ' ({h} h menos que {home})', temp: 'Ahora {temp} grados.', money: '1 {from} = {rate} {to}.' },
  fr: { title: 'Vous êtes à {place}', time: 'Heure locale {time}{diff}.', ahead: ' ({h} h de plus qu’à {home})', behind: ' ({h} h de moins qu’à {home})', temp: 'Il fait {temp} degrés.', money: '1 {from} = {rate} {to}.' },
  de: { title: 'Du bist in {place}', time: 'Ortszeit {time}{diff}.', ahead: ' ({h} Std. vor {home})', behind: ' ({h} Std. hinter {home})', temp: 'Jetzt {temp} Grad.', money: '1 {from} = {rate} {to}.' },
  it: { title: 'Sei a {place}', time: 'Ora locale {time}{diff}.', ahead: ' ({h} h avanti rispetto a {home})', behind: ' ({h} h indietro rispetto a {home})', temp: 'Ora {temp} gradi.', money: '1 {from} = {rate} {to}.' },
  ja: { title: '{place}にいます', time: '現地時刻 {time}{diff}。', ahead: '（{home}より{h}時間進んでいます）', behind: '（{home}より{h}時間遅れています）', temp: '現在{temp}度。', money: '1 {from} = {rate} {to}。' },
  ko: { title: '{place}에 있습니다', time: '현지 시각 {time}{diff}.', ahead: ' ({home}보다 {h}시간 빠름)', behind: ' ({home}보다 {h}시간 느림)', temp: '현재 {temp}도.', money: '1 {from} = {rate} {to}.' },
  'zh-CN': { title: '你在{place}', time: '当地时间 {time}{diff}。', ahead: '（比{home}快 {h} 小时）', behind: '（比{home}慢 {h} 小时）', temp: '现在 {temp} 度。', money: '1 {from} = {rate} {to}。' },
  ru: { title: 'Вы в {place}', time: 'Местное время {time}{diff}.', ahead: ' (на {h} ч больше, чем {home})', behind: ' (на {h} ч меньше, чем {home})', temp: 'Сейчас {temp} градусов.', money: '1 {from} = {rate} {to}.' }
};

const fill = (s, p) => String(s).replace(/\{(\w+)\}/g, (_, k) => (p[k] == null ? '' : String(p[k])));

/** Minutes east of UTC of a zone at a moment. */
export function zoneOffsetMin(tz, at = new Date()) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    return Math.round((asUtc - Math.floor(at.getTime() / 60e3) * 60e3) / 60e3);
  } catch { return null; }
}

/**
 * The travel notice.
 * @param {{ from?: object, to: { name, country, countryCode, tz, temp? } }} t
 * @param {{ lang?: string, rate?: number|null, homeTz?: string, now?: Date }} [o]
 * @returns {{ title: string, text: string, from?: string, to?: string }}
 */
export function travelNotice(t, o = {}) {
  const L = T[o.lang] || T[String(o.lang || '').slice(0, 2)] || T.en;
  const at = o.now || new Date();
  const place = [t.to.name, t.to.country].filter(Boolean).join(', ') || t.to.countryCode || '?';
  const parts = [];
  if (t.to.tz) {
    let time = '';
    try { time = new Intl.DateTimeFormat(o.lang || 'en', { timeStyle: 'short', timeZone: t.to.tz }).format(at); } catch { time = ''; }
    const homeTz = o.homeTz || t.from?.tz || '';
    let diff = '';
    if (homeTz && homeTz !== t.to.tz) {
      const d = (zoneOffsetMin(t.to.tz, at) ?? 0) - (zoneOffsetMin(homeTz, at) ?? 0);
      const hrs = Math.round((Math.abs(d) / 60) * 10) / 10;
      const home = t.from?.name || homeTz.split('/').pop().replace(/_/g, ' ');
      if (hrs) diff = fill(d > 0 ? L.ahead : L.behind, { h: hrs, home });
    }
    if (time) parts.push(fill(L.time, { time, diff }));
  }
  if (Number.isFinite(t.to.temp)) parts.push(fill(L.temp, { temp: Math.round(t.to.temp) }));
  const from = CURRENCY[t.from?.countryCode] || null;
  const to = CURRENCY[t.to.countryCode] || null;
  if (from && to && from !== to && Number.isFinite(o.rate)) parts.push(fill(L.money, { from, to, rate: o.rate < 1 ? o.rate.toFixed(4) : o.rate.toFixed(2) }));
  return { title: fill(L.title, { place }), text: parts.join(' '), from, to };
}
