// The computer's own location service, for "automatic" location (src/world) when the app page cannot read a
// position (the desktop shell has no browser geolocation on every system), and travel updates when the person
// arrives in another city or country. Nothing runs unless location is "automatic" in Settings, which is the
// person's permission; positions stay on this computer and lookups use about 1 km.
//   Windows  System.Device.Location through Windows PowerShell (the Windows location service and its consent)
//   macOS    CoreLocationCLI when installed (brew install corelocationcli); CoreLocation needs a signed app bundle
//   Linux    GeoClue 2 through its where-am-i client (the desktop's location consent)
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { getJson, distanceKm } from './sources.js';

const WIN_PS = [
  'Add-Type -AssemblyName System.Device;',
  '$w = New-Object System.Device.Location.GeoCoordinateWatcher;',
  '$null = $w.TryStart($false, [TimeSpan]::FromSeconds(8));',
  '$i = 0; while (($w.Status -ne "Ready") -and ($w.Permission -ne "Denied") -and ($i -lt 40)) { Start-Sleep -Milliseconds 250; $i++ }',
  'if ($w.Permission -eq "Denied") { "denied" } else { $c = $w.Position.Location;',
  'if ($c.IsUnknown) { "unknown" } else { [string]::Format([Globalization.CultureInfo]::InvariantCulture, "{0} {1} {2}", $c.Latitude, $c.Longitude, $c.HorizontalAccuracy) } }',
  '$w.Stop()'
].join(' ');

const GEOCLUE_DEMOS = ['/usr/libexec/geoclue-2.0/demos/where-am-i', '/usr/lib/geoclue-2.0/demos/where-am-i', '/usr/lib/x86_64-linux-gnu/geoclue-2.0/demos/where-am-i', '/usr/lib64/geoclue-2.0/demos/where-am-i'];

const ok = (lat, lon, accuracy, via) => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)
  ? { lat, lon, accuracy: Number.isFinite(accuracy) ? Math.round(accuracy) : null, via } : null);

/** "-23.55 -46.63 65" from the PowerShell script; "denied" or "unknown" give null. */
export function parseWindows(out) {
  const m = /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?/.exec(String(out || ''));
  return m ? ok(Number(m[1]), Number(m[2]), Number(m[3]), 'windows') : null;
}

/** GeoClue's where-am-i: "Latitude:    -23.550000°" "Longitude:   -46.633300°" "Accuracy:    65.000000 meters". */
export function parseWhereAmI(out) {
  const s = String(out || '');
  const num = (k) => { const m = new RegExp(`${k}:\\s*(-?\\d+(?:[.,]\\d+)?)`, 'i').exec(s); return m ? Number(m[1].replace(',', '.')) : NaN; };
  return ok(num('Latitude'), num('Longitude'), num('Accuracy'), 'geoclue');
}

/** CoreLocationCLI with -format "%latitude %longitude %h_accuracy". */
export function parseCoreLocation(out) {
  const m = /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?/.exec(String(out || ''));
  return m ? ok(Number(m[1]), Number(m[2]), Number(m[3]), 'corelocation') : null;
}

const run = (cmd, args, timeout) => new Promise((resolve) => {
  try {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 64 * 1024 }, (err, stdout) => resolve(err && !stdout ? null : String(stdout || '')));
  } catch { resolve(null); }
});

/**
 * Reads the position from the operating system once, or null (no service, no consent, no fix).
 * @param {{ platform?: string, exec?: (cmd: string, args: string[], timeout: number) => Promise<string|null>, exists?: (p: string) => boolean }} [o]
 */
export async function readOsLocation(o = {}) {
  const platform = o.platform || process.platform;
  const exec = o.exec || run;
  const exists = o.exists || ((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  if (platform === 'win32') return parseWindows(await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_PS], 20000));
  if (platform === 'darwin') return parseCoreLocation(await exec('CoreLocationCLI', ['-once', '-format', '%latitude %longitude %h_accuracy'], 15000));
  if (platform === 'linux') {
    const demo = GEOCLUE_DEMOS.find(exists);
    if (!demo) return null;
    return parseWhereAmI(await exec(demo, ['-t', '12', '-a', '6'], 16000));
  }
  return null;
}

/** City, country and zone of a position: OpenStreetMap Nominatim (one call per new place) and Open-Meteo for the zone. */
export async function describePlace(p, o = {}) {
  const lat = Math.round(p.lat * 100) / 100, lon = Math.round(p.lon * 100) / 100;
  const out = { name: '', country: '', countryCode: '', tz: '' };
  try {
    const j = await getJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&lat=${lat}&lon=${lon}&accept-language=${encodeURIComponent(o.lang || 'en')}`, o);
    const a = j?.address || {};
    out.name = String(a.city || a.town || a.village || a.municipality || a.county || a.state || '').slice(0, 80);
    out.country = String(a.country || '').slice(0, 60);
    out.countryCode = String(a.country_code || '').slice(0, 2).toUpperCase();
  } catch { /* the zone may still come */ }
  try {
    const j = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&current=temperature_2m&forecast_days=1`, o);
    out.tz = String(j?.timezone || '');
    if (Number.isFinite(j?.current?.temperature_2m)) out.temp = j.current.temperature_2m;
  } catch { /* offline */ }
  return out;
}

/** Currency of a country, for the travel update (the common ones; others are left out). */
export const CURRENCY = {
  BR: 'BRL', US: 'USD', PT: 'EUR', ES: 'EUR', FR: 'EUR', DE: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', IE: 'EUR', AT: 'EUR', FI: 'EUR', GR: 'EUR', GB: 'GBP', CH: 'CHF',
  AR: 'ARS', CL: 'CLP', UY: 'UYU', PY: 'PYG', CO: 'COP', PE: 'PEN', MX: 'MXN', CA: 'CAD', JP: 'JPY', KR: 'KRW', CN: 'CNY', RU: 'RUB', AU: 'AUD', NZ: 'NZD', IN: 'INR', ZA: 'ZAR',
  SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', TR: 'TRY', IL: 'ILS', AE: 'AED', TH: 'THB', SG: 'SGD', HK: 'HKD'
};

/**
 * True when the person moved to another city or country: a different country, or more than 60 km and a different
 * place name. Small moves inside a city do not count.
 */
export function isTravel(from, to) {
  if (!from || !to || !Number.isFinite(from.lat) || !Number.isFinite(to.lat)) return false;
  if (from.countryCode && to.countryCode && from.countryCode !== to.countryCode) return true;
  return distanceKm(from, to) > 60 && !!to.name && to.name !== from.name;
}

/**
 * Keeps the automatic location fresh from the operating system and reports travel.
 * @param {{ world: object, home?: string, read?: () => Promise<object|null>, describe?: (p) => Promise<object>, onTravel?: (t: { from, to }) => void,
 *   now?: () => number, everyMs?: number, log?: (s: string) => void, fetch?: typeof fetch, lang?: () => string }} o
 */
export function createOsLocation(o) {
  const now = o.now || Date.now;
  const read = o.read || (() => readOsLocation());
  const describe = o.describe || ((p) => describePlace(p, { fetch: o.fetch, lang: o.lang?.() }));
  const file = o.home ? `${o.home}/world/travel.json` : null;
  let last = null;
  try { if (file) last = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { last = null; }
  let busy = false;
  let lastOs = 0;
  let failures = 0;

  /** One round: read the OS when the device position is old, then compare the place with the last one. */
  async function check() {
    if (busy || o.world?.settings?.().location !== 'auto') return null;
    busy = true;
    try {
      const st = o.world.state?.() || {};
      const stale = !st.device?.fresh || now() - (st.device?.at || 0) > 30 * 60e3;
      // the OS service is asked at most every 10 minutes, and less often after it failed (no service, no consent)
      if (stale && now() - lastOs > Math.min(6 * 3600e3, 10 * 60e3 * 2 ** Math.min(5, failures))) {
        lastOs = now();
        const pos = await read().catch(() => null);
        if (pos) {
          failures = 0;
          const near = last && Number.isFinite(last.lat) && distanceKm(last, pos) < 5;
          const info = near ? { name: last.name, country: last.country, countryCode: last.countryCode, tz: last.tz } : await describe(pos).catch(() => ({}));
          o.world.setDevice({ ...pos, ...info });
        } else failures += 1;
      }
      const here = await o.world.here?.().catch(() => null);
      if (!here || here.via !== 'device' || !Number.isFinite(here.lat)) return null;
      const place = { lat: here.lat, lon: here.lon, name: here.name || '', country: here.country || '', countryCode: here.countryCode || '', tz: here.tz || '', at: now() };
      if (!place.name && !place.countryCode) Object.assign(place, await describe(place).catch(() => ({})), { lat: here.lat, lon: here.lon });
      const moved = isTravel(last, place);
      const prev = last;
      if (!last || moved || distanceKm(last, place) > 5) {
        last = place;
        if (file) { try { fs.mkdirSync(`${o.home}/world`, { recursive: true }); fs.writeFileSync(file, JSON.stringify(last)); } catch { /* best effort */ } }
      }
      if (moved) { o.onTravel?.({ from: prev, to: place }); return { from: prev, to: place }; }
      return null;
    } catch (err) {
      o.log?.(`location: ${err.message}`);
      return null;
    } finally { busy = false; }
  }

  const timer = setInterval(() => { check(); }, o.everyMs || 5 * 60e3);
  timer.unref?.();
  return { check, last: () => last, close() { clearInterval(timer); } };
}
