// The clock the assistant reads before every answer: local date, weekday, time and time zone from the system
// clock (works offline), and the time in another city with the IANA time zone rules of the runtime (daylight
// saving included). Isomorphic, no imports: the Android app builds the same lines for its on-device model.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The time zone of this system (IANA name), UTC when the runtime does not know it. */
export function systemZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** True for a time zone name the runtime knows. */
export function validZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * The wall clock of a moment in a time zone.
 * @param {Date} [now]
 * @param {string} [tz] IANA name; the system zone by default
 * @returns {{ date: string, time: string, weekday: string, tz: string, offset: string, offsetMinutes: number, hour: number }}
 */
export function clockInfo(now = new Date(), tz) {
  const zone = validZone(tz) ? tz : systemZone();
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'long' }).formatToParts(now)) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24;
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second));
  const offsetMinutes = Math.round((asUtc - Math.floor(now.getTime() / 1000) * 1000) / 60000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${pad(hour)}:${parts.minute}`,
    weekday: WEEKDAYS.includes(parts.weekday) ? parts.weekday : WEEKDAYS[new Date(asUtc).getUTCDay()],
    tz: zone,
    offset: `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`,
    offsetMinutes,
    hour
  };
}

/**
 * The line of the system prompt: date, weekday and time zone. It changes once a day, so the cached start of a
 * conversation stays valid; the minute goes into timeNote at the end of the last message.
 */
export function clockPrompt(now = new Date(), tz) {
  const c = clockInfo(now, tz);
  return `Today is ${c.weekday}, ${c.date} (the user's local date). The user's time zone is ${c.tz} (${c.offset}). Use these for "today", "tomorrow", weekdays, ages and countdowns; never guess another date.`;
}

/**
 * The line with the time of day for the system prompt: to the minute when the question needs it (a time
 * question, a live lookup), else the hour only, so the cached start of a conversation stays valid for an hour.
 */
export function timeLine(now = new Date(), tz, exact = false) {
  const c = clockInfo(now, tz);
  if (exact) return `The local time now is ${c.time} (${c.weekday}).`;
  const next = (c.hour + 1) % 24;
  return `The local time now is between ${pad(c.hour)}:00 and ${pad(next)}:00.`;
}

/** The short note with the current local time, appended to the last user message of a turn. */
export function timeNote(now = new Date(), tz) {
  const c = clockInfo(now, tz);
  return `[Local time now: ${c.time}, ${c.weekday} ${c.date}, ${c.tz} ${c.offset}]`;
}

/**
 * Cities people ask the time of, with their IANA zones (names in the app's languages, without accents and in
 * lower case). Enough for offline answers; with internet the geocoder finds any other place and its zone.
 */
export const CITY_ZONES = Object.freeze({
  'tokyo': 'Asia/Tokyo', 'toquio': 'Asia/Tokyo', 'tokio': 'Asia/Tokyo', 'osaka': 'Asia/Tokyo', 'seoul': 'Asia/Seoul', 'seul': 'Asia/Seoul',
  'beijing': 'Asia/Shanghai', 'pequim': 'Asia/Shanghai', 'pekin': 'Asia/Shanghai', 'shanghai': 'Asia/Shanghai', 'xangai': 'Asia/Shanghai',
  'hong kong': 'Asia/Hong_Kong', 'taipei': 'Asia/Taipei', 'singapore': 'Asia/Singapore', 'singapura': 'Asia/Singapore', 'bangkok': 'Asia/Bangkok', 'banguecoque': 'Asia/Bangkok',
  'jakarta': 'Asia/Jakarta', 'manila': 'Asia/Manila', 'delhi': 'Asia/Kolkata', 'nova deli': 'Asia/Kolkata', 'new delhi': 'Asia/Kolkata', 'mumbai': 'Asia/Kolkata', 'bombaim': 'Asia/Kolkata',
  'dubai': 'Asia/Dubai', 'tel aviv': 'Asia/Jerusalem', 'jerusalem': 'Asia/Jerusalem', 'istanbul': 'Europe/Istanbul', 'istambul': 'Europe/Istanbul',
  'moscow': 'Europe/Moscow', 'moscou': 'Europe/Moscow', 'moscu': 'Europe/Moscow', 'moskau': 'Europe/Moscow', 'moskva': 'Europe/Moscow',
  'london': 'Europe/London', 'londres': 'Europe/London', 'londra': 'Europe/London', 'dublin': 'Europe/Dublin', 'lisbon': 'Europe/Lisbon', 'lisboa': 'Europe/Lisbon', 'porto': 'Europe/Lisbon',
  'madrid': 'Europe/Madrid', 'barcelona': 'Europe/Madrid', 'paris': 'Europe/Paris', 'berlin': 'Europe/Berlin', 'berlim': 'Europe/Berlin', 'munich': 'Europe/Berlin', 'munique': 'Europe/Berlin',
  'rome': 'Europe/Rome', 'roma': 'Europe/Rome', 'rom': 'Europe/Rome', 'milan': 'Europe/Rome', 'milao': 'Europe/Rome', 'milano': 'Europe/Rome', 'amsterdam': 'Europe/Amsterdam', 'amsterda': 'Europe/Amsterdam',
  'brussels': 'Europe/Brussels', 'bruxelas': 'Europe/Brussels', 'zurich': 'Europe/Zurich', 'vienna': 'Europe/Vienna', 'viena': 'Europe/Vienna', 'wien': 'Europe/Vienna',
  'stockholm': 'Europe/Stockholm', 'estocolmo': 'Europe/Stockholm', 'oslo': 'Europe/Oslo', 'copenhagen': 'Europe/Copenhagen', 'copenhague': 'Europe/Copenhagen', 'helsinki': 'Europe/Helsinki',
  'warsaw': 'Europe/Warsaw', 'varsovia': 'Europe/Warsaw', 'prague': 'Europe/Prague', 'praga': 'Europe/Prague', 'athens': 'Europe/Athens', 'atenas': 'Europe/Athens', 'kyiv': 'Europe/Kyiv', 'kiev': 'Europe/Kyiv',
  'cairo': 'Africa/Cairo', 'lagos': 'Africa/Lagos', 'johannesburg': 'Africa/Johannesburg', 'joanesburgo': 'Africa/Johannesburg', 'nairobi': 'Africa/Nairobi', 'luanda': 'Africa/Luanda', 'maputo': 'Africa/Maputo',
  'new york': 'America/New_York', 'nova york': 'America/New_York', 'nova iorque': 'America/New_York', 'nueva york': 'America/New_York', 'washington': 'America/New_York', 'miami': 'America/New_York', 'boston': 'America/New_York', 'toronto': 'America/Toronto',
  'chicago': 'America/Chicago', 'houston': 'America/Chicago', 'dallas': 'America/Chicago', 'denver': 'America/Denver', 'phoenix': 'America/Phoenix',
  'los angeles': 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles', 'sao francisco': 'America/Los_Angeles', 'seattle': 'America/Los_Angeles', 'las vegas': 'America/Los_Angeles', 'vancouver': 'America/Vancouver',
  'honolulu': 'Pacific/Honolulu', 'anchorage': 'America/Anchorage', 'mexico city': 'America/Mexico_City', 'cidade do mexico': 'America/Mexico_City', 'ciudad de mexico': 'America/Mexico_City',
  'bogota': 'America/Bogota', 'lima': 'America/Lima', 'santiago': 'America/Santiago', 'buenos aires': 'America/Argentina/Buenos_Aires', 'montevideo': 'America/Montevideo', 'montevideu': 'America/Montevideo',
  'caracas': 'America/Caracas', 'havana': 'America/Havana', 'asuncion': 'America/Asuncion', 'assuncao': 'America/Asuncion', 'la paz': 'America/La_Paz',
  'sao paulo': 'America/Sao_Paulo', 'rio de janeiro': 'America/Sao_Paulo', 'rio': 'America/Sao_Paulo', 'brasilia': 'America/Sao_Paulo', 'belo horizonte': 'America/Sao_Paulo', 'curitiba': 'America/Sao_Paulo',
  'porto alegre': 'America/Sao_Paulo', 'salvador': 'America/Bahia', 'recife': 'America/Recife', 'fortaleza': 'America/Fortaleza', 'belem': 'America/Belem', 'manaus': 'America/Manaus', 'cuiaba': 'America/Cuiaba',
  'rio branco': 'America/Rio_Branco', 'fernando de noronha': 'America/Noronha', 'acre': 'America/Rio_Branco',
  'sydney': 'Australia/Sydney', 'sidney': 'Australia/Sydney', 'melbourne': 'Australia/Melbourne', 'brisbane': 'Australia/Brisbane', 'perth': 'Australia/Perth', 'auckland': 'Pacific/Auckland',
  'utc': 'UTC', 'gmt': 'UTC'
});

/** Lower case without accents, for matching place names. */
export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// "que horas sao em Toquio", "what time is it in New York", "hora en Madrid", "quelle heure a Paris".
const TIME_Q = /\b(que horas?|horas? (?:sao|é|e) (?:agora )?|hor[aá]rio|fuso|what time|time (?:is it )?(?:now )?in|current time|time zone|timezone|qu[eé] hora|quelle heure|wie sp[aä]t|che ora|который час|сколько времени)\b/i;
const TIME_Q_ASIAN = /(何時|几点|幾點|몇 시|時差|时差|시차)/;

/** True when a message asks what time it is (somewhere). */
export function asksTime(text) {
  const raw = String(text || '');
  return TIME_Q.test(fold(raw)) || TIME_Q_ASIAN.test(raw);
}

/**
 * The cities a question asks the time of ("que horas sao em Toquio e em Lisboa?").
 * @returns {Array<{ name: string, tz: string }>}
 */
export function timeQuestion(text) {
  const raw = String(text || '');
  const s = fold(raw);
  if (!asksTime(raw)) return [];
  const found = [];
  const names = Object.keys(CITY_ZONES).sort((a, b) => b.length - a.length);
  let rest = ` ${s.replace(/[^\p{L}\p{N} ]+/gu, ' ')} `;
  for (const n of names) {
    const at = rest.indexOf(` ${n} `);
    if (at < 0) continue;
    if (n === 'rio' && /\brio (de janeiro|branco)\b/.test(s)) continue;
    found.push({ name: n, tz: CITY_ZONES[n], at });
    rest = rest.slice(0, at) + ' '.repeat(n.length + 1) + rest.slice(at + n.length + 1);
    if (found.length >= 4) break;
  }
  return found.sort((a, b) => a.at - b.at).map(({ name, tz }) => ({ name, tz }));
}

/** The line with the time in a few places, computed here (offline, daylight saving included). */
export function timeInPlaces(places, now = new Date()) {
  return places.map((p) => {
    const c = clockInfo(now, p.tz);
    const label = p.label || p.name.replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
    return `Time in ${label} now: ${c.time}, ${c.weekday} ${c.date} (${c.tz}, ${c.offset}).`;
  }).join('\n');
}
