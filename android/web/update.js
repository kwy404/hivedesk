// In app update for the APK. The app reads the release's signed update manifest (latest.json, see
// desktop/update/manifest.js: its "android" entry names hivedesk-android.apk with size and SHA-256)
// and checks the Ed25519 signature with the same public key as the desktop app when the WebView can.
// Without a manifest it asks the GitHub API for the latest release. A newer APK is opened in the
// browser, which downloads it; Android then installs it only when it is signed with the same key as
// the installed app, so a tampered APK cannot replace HiveDesk.

import { compareVersions, parseVersion } from '../update/version.js';
import { UPDATE_PUBLIC_KEY } from '../update/pubkey.js';

export const REPO = 'kwy404/hivedesk';
export const APK = 'hivedesk-android.apk';
const LATEST = `https://github.com/${REPO}/releases/latest/download/`;
const SIGN_CONTEXT = 'hivedesk-update-manifest-v1\n';

const b64 = (s) => Uint8Array.from(atob(String(s).trim()), (c) => c.charCodeAt(0));

/** True when the signature checks; null when this WebView cannot check Ed25519. */
export async function verifySignature(bytes, sigB64, publicKeyB64 = UPDATE_PUBLIC_KEY, subtle = globalThis.crypto?.subtle) {
  if (!subtle) return null;
  let key;
  try {
    key = await subtle.importKey('raw', b64(publicKeyB64), { name: 'Ed25519' }, false, ['verify']);
  } catch {
    return null;
  }
  const ctx = new TextEncoder().encode(SIGN_CONTEXT);
  const data = new Uint8Array(ctx.length + bytes.length);
  data.set(ctx, 0);
  data.set(bytes, ctx.length);
  try {
    return await subtle.verify({ name: 'Ed25519' }, key, b64(sigB64), data);
  } catch {
    return false;
  }
}

/**
 * The update offer from a manifest, or null when there is nothing newer for Android.
 * @param {any} m parsed latest.json
 * @param {string} current the installed versionName
 */
export function offerFromManifest(m, current) {
  const a = m?.android;
  if (!a || typeof a.url !== 'string' || !parseVersion(m.version)) return null;
  if (!/^https:\/\/github\.com\/kwy404\/hivedesk\/releases\/download\/[^/?#]+\/[^/?#]+\.apk$/.test(a.url)) return null;
  if (current && parseVersion(current) && compareVersions(m.version, current) <= 0) return null;
  return { version: m.version, url: a.url, size: a.size, sha256: a.sha256, notes: m.notes || {}, channel: m.channel || 'stable' };
}

/** The update offer from a GitHub API release, or null. */
export function offerFromRelease(r, current) {
  const tag = String(r?.tag_name || '').replace(/^v/, '');
  if (!parseVersion(tag) || r.draft) return null;
  const asset = (r.assets || []).find((x) => x?.name === APK);
  if (!asset) return null;
  if (current && parseVersion(current) && compareVersions(tag, current) <= 0) return null;
  return { version: tag, url: asset.browser_download_url, size: asset.size, notes: { en: String(r.body || '').slice(0, 4000) }, channel: r.prerelease ? 'beta' : 'stable' };
}

/**
 * Looks for a newer APK. get(url) resolves { status, bytes: Uint8Array } (native HTTP in the app, so
 * the GitHub redirects work without CORS). Resolves { offer, verified } or { offer: null }.
 */
export async function checkForUpdate(current, get) {
  try {
    const [m, s] = await Promise.all([get(`${LATEST}latest.json`), get(`${LATEST}latest.json.sig`)]);
    if (m.status === 200 && m.bytes?.length) {
      const verified = s.status === 200 ? await verifySignature(m.bytes, new TextDecoder().decode(s.bytes)) : false;
      if (verified === false) return { offer: null, reason: 'bad_signature' };
      const manifest = JSON.parse(new TextDecoder().decode(m.bytes));
      const offer = offerFromManifest(manifest, current);
      if (offer || manifest?.android) return { offer, verified: verified === true };
    }
  } catch {
    /* fall back to the API */
  }
  const r = await get(`https://api.github.com/repos/${REPO}/releases/latest`);
  if (r.status !== 200) return { offer: null, reason: 'offline' };
  return { offer: offerFromRelease(JSON.parse(new TextDecoder().decode(r.bytes)), current), verified: false };
}
