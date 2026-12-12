// Brave-like privacy for the agent browser, on top of the ad and tracker blocker (adblock.js):
//   - fingerprinting protection: one small, fixed set of answers to the questions sites use to tell machines
//     apart (CPU count, memory, GPU name, screen size, battery, media devices, the "HeadlessChrome" name). The
//     same answers on every page and every run, so the agent looks like many other computers, not like this one;
//   - HTTPS upgrade: plain http:// addresses are tried over https:// first; a site that has no HTTPS falls back
//     to http:// once and is remembered for the session (IP addresses, "localhost" and intranet names are left alone);
//   - third-party cookies blocked: the profile's own setting (the same switch as in the browser's settings) plus
//     the launch flag of newer Chrome builds;
//   - cosmetic filtering: the element hiding rules of the filter lists ("##.ad-banner") hide the empty boxes and
//     "sponsored" blocks that are left when the ad requests themselves were blocked.
import fs from 'node:fs';
import path from 'node:path';

/** The fixed answers. Common values, so they say little about the machine. */
export const FINGERPRINT = Object.freeze({
  hardwareConcurrency: 4,
  deviceMemory: 8,
  screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24 },
  webglVendor: 'Google Inc.',
  webglRenderer: 'ANGLE (Generic GPU)'
});

/** The user agent without the "Headless" marker (headless Chrome says HeadlessChrome/120 otherwise). */
export function cleanUserAgent(ua) {
  return String(ua || '').replace(/HeadlessChrome/g, 'Chrome').replace(/\s*Headless\b/gi, '');
}

/**
 * The script every page and frame runs before its own scripts (Page.addScriptToEvaluateOnNewDocument): the
 * fixed answers above, and the generic element hiding rules as one style sheet.
 * @param {{ css?: string }} [o]
 */
export function protectionScript(o = {}) {
  const fp = JSON.stringify(FINGERPRINT);
  const css = JSON.stringify(String(o.css || ''));
  return `(() => {
  const FP = ${fp};
  const CSS = ${css};
  const def = (obj, name, value) => { try { Object.defineProperty(obj, name, { get: () => value, configurable: true, enumerable: true }); } catch (e) {} };
  try {
    def(Navigator.prototype, 'hardwareConcurrency', FP.hardwareConcurrency);
    def(Navigator.prototype, 'deviceMemory', FP.deviceMemory);
    def(Navigator.prototype, 'webdriver', false);
    if ('getBattery' in Navigator.prototype) def(Navigator.prototype, 'getBattery', undefined);
    for (const k of Object.keys(FP.screen)) def(Screen.prototype, k, FP.screen[k]);
    def(Screen.prototype, 'pixelDepth', FP.screen.colorDepth);
    if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      const md = Object.getPrototypeOf(navigator.mediaDevices);
      Object.defineProperty(md, 'enumerateDevices', { value: function enumerateDevices() { return Promise.resolve([]); }, configurable: true, writable: true });
    }
    const patch = (C) => {
      if (!C || !C.prototype || !C.prototype.getParameter) return;
      const orig = C.prototype.getParameter;
      Object.defineProperty(C.prototype, 'getParameter', { configurable: true, writable: true, value: function getParameter(p) {
        if (p === 0x9245) return FP.webglVendor;
        if (p === 0x9246) return FP.webglRenderer;
        return orig.apply(this, arguments);
      } });
    };
    patch(typeof WebGLRenderingContext !== 'undefined' ? WebGLRenderingContext : null);
    patch(typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext : null);
  } catch (e) {}
  if (CSS) {
    const add = () => {
      const root = document.documentElement;
      if (!root) return false;
      const s = document.createElement('style');
      s.setAttribute('data-hd-cosmetic', '');
      s.textContent = CSS;
      (document.head || root).appendChild(s);
      return true;
    };
    if (!add()) {
      const mo = new MutationObserver(() => { if (add()) mo.disconnect(); });
      mo.observe(document, { childList: true, subtree: true });
    }
  }
})();`;
}

/* ---------------- HTTPS upgrade ---------------- */

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Whether a host is tried over HTTPS first: not an IP, not "localhost", not a one word intranet name or .local. */
export function upgradable(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || IPV4.test(h) || h.includes(':')) return false;
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return false;
  return h.includes('.');
}

/**
 * The https:// form of an http:// address, or null when it stays as it is.
 * @param {string} url
 * @param {Set<string>} [httpOnly] hosts that had no HTTPS in this session
 */
export function upgradeUrl(url, httpOnly) {
  let u;
  try { u = new URL(String(url || '')); } catch { return null; }
  if (u.protocol !== 'http:' || !upgradable(u.hostname)) return null;
  if (httpOnly?.has(u.host.toLowerCase())) return null;
  u.protocol = 'https:';
  return u.href;
}

/** The http:// address an upgraded https:// address came from (same host and port, same path). */
export function downgradeUrl(url) {
  try { const u = new URL(String(url || '')); if (u.protocol !== 'https:') return null; u.protocol = 'http:'; return u.href; } catch { return null; }
}

/* ---------------- third-party cookies ---------------- */

/** Launch flags for privacy (unknown flags are ignored by older builds). */
export const PRIVACY_FLAGS = Object.freeze(['--test-third-party-cookie-phaseout']);

/**
 * Writes the profile's privacy settings before the browser starts: third-party cookies blocked, Do Not Track
 * and Global Privacy Control on, no password saving, no prediction service, safe defaults for the agent.
 * Keeps every other setting of the profile.
 * @param {string} profileDir
 */
export function writeProfilePrefs(profileDir) {
  const file = path.join(profileDir, 'Default', 'Preferences');
  let prefs = {};
  try { prefs = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { prefs = {}; }
  prefs.profile = { ...(prefs.profile || {}), block_third_party_cookies: true, cookie_controls_mode: 1, password_manager_enabled: false };
  prefs.enable_do_not_track = true;
  prefs.credentials_enable_service = false;
  prefs.net = { ...(prefs.net || {}), network_prediction_options: 2 };
  prefs.brave = { ...(prefs.brave || {}), shields: { ...(prefs.brave?.shields || {}), stats_badge_visible: false } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(prefs));
  return prefs;
}

/* ---------------- cosmetic filtering ---------------- */

const MAX_GENERIC = 20000;
const MAX_SELECTOR = 400;
const badSelector = (s) => !s || s.length > MAX_SELECTOR || /[{}]|<\/?style|:-abp-|:has-text|:xpath|:matches-|:upward|:remove|:style\(|:watch-attr|:min-text-length/i.test(s);

/**
 * Parses the element hiding rules of a list.
 * @param {string} text
 * @returns {{ generic: string[], specific: Array<{ domains: string[], notDomains: string[], selector: string }>, exceptions: Array<{ domains: string[], selector: string }> }}
 */
export function parseCosmetic(text) {
  const out = { generic: [], specific: [], exceptions: [] };
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('!') || t.startsWith('[')) continue;
    // ##sel, domains##sel, domains#@#sel; skip procedural (#?#), CSS injection (#$#) and scriptlets (#+js)
    const m = /^([^#]*)(#@?#)(?![+$?%])(.+)$/.exec(t);
    if (!m || /#\+js|#\$#|#\?#|#%#/.test(t)) continue;
    const selector = m[3].trim();
    if (badSelector(selector)) continue;
    const doms = m[1].split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
    const domains = doms.filter((d) => !d.startsWith('~'));
    const notDomains = doms.filter((d) => d.startsWith('~')).map((d) => d.slice(1));
    if (m[2] === '#@#') { out.exceptions.push({ domains, selector }); continue; }
    if (!domains.length && !notDomains.length) { if (out.generic.length < MAX_GENERIC) out.generic.push(selector); }
    else out.specific.push({ domains, notDomains, selector });
  }
  return out;
}

const onDomain = (host, d) => host === d || host.endsWith(`.${d}`);

/** CSS that hides the given selectors, in groups (one bad selector only drops its own group). */
export function hideCss(selectors, value = 'display: none !important') {
  const list = [...new Set(selectors)];
  const parts = [];
  for (let i = 0; i < list.length; i += 50) parts.push(`${list.slice(i, i + 50).join(',\n')} { ${value}; }`);
  return parts.join('\n');
}

/**
 * The element hiding of many lists.
 * @param {string[]} texts
 */
export function createCosmetic(texts) {
  const all = { generic: [], specific: [], exceptions: [] };
  for (const t of texts) {
    const p = parseCosmetic(t);
    all.generic.push(...p.generic);
    all.specific.push(...p.specific);
    all.exceptions.push(...p.exceptions);
  }
  const genericExcepted = new Set(all.exceptions.filter((e) => !e.domains.length).map((e) => e.selector));
  const generic = all.generic.filter((s) => !genericExcepted.has(s)).slice(0, MAX_GENERIC);
  return {
    count: generic.length + all.specific.length,
    /** The style sheet every page gets. */
    genericCss: () => hideCss(generic),
    /** The extra rules of one site: its own hiding rules, and the generic rules it is excepted from shown again. */
    siteCss(host) {
      const h = String(host || '').toLowerCase();
      if (!h) return '';
      const hide = all.specific.filter((r) => (!r.domains.length || r.domains.some((d) => onDomain(h, d))) && !r.notDomains.some((d) => onDomain(h, d))).map((r) => r.selector);
      const show = all.exceptions.filter((e) => e.domains.some((d) => onDomain(h, d))).map((e) => e.selector);
      const hideSet = hide.filter((s) => !show.includes(s));
      return [hideSet.length ? hideCss(hideSet) : '', show.length ? hideCss(show, 'display: revert !important') : ''].filter(Boolean).join('\n');
    }
  };
}

/** A script that adds a style sheet to the page now (for the site rules after a navigation). */
export function addStyleScript(css) {
  return `(() => { const s = document.createElement('style'); s.setAttribute('data-hd-cosmetic-site', ''); s.textContent = ${JSON.stringify(String(css || ''))}; (document.head || document.documentElement).appendChild(s); return true; })()`;
}
