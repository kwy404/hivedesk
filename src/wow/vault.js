// Encryption at rest for the PC time machine: AES-256-GCM, one random 256 bit key per computer account. The key is
// kept where the system keeps secrets when it can: Windows protected storage (DPAPI, tied to this Windows
// account), the macOS keychain, or the Linux key ring (secret-tool); else in a file only this account can read
// (<home>/wow/tm/key, mode 600). status() says which, in plain words, so the UI never promises more than it does.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { defaultRun, hasProgram } from '../control/screen.js';

const SERVICE = 'hivedesk-time-machine';

/** iv (12) + tag (16) + ciphertext. */
export function seal(key, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

export function open(key, box) {
  const b = Buffer.isBuffer(box) ? box : Buffer.from(box);
  if (b.length < 28) throw Object.assign(new Error('damaged file'), { code: 'damaged' });
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

const WIN_PROTECT = `Add-Type -AssemblyName System.Security
$b = [Convert]::FromBase64String($env:HD_IN)
$o = [Security.Cryptography.ProtectedData]::Protect($b, $null, 'CurrentUser')
[Convert]::ToBase64String($o)`;
const WIN_UNPROTECT = `Add-Type -AssemblyName System.Security
$b = [Convert]::FromBase64String($env:HD_IN)
$o = [Security.Cryptography.ProtectedData]::Unprotect($b, $null, 'CurrentUser')
[Convert]::ToBase64String($o)`;

/**
 * The key of this account, made on first use.
 * @param {{ dir: string, platform?: string, run?: Function, has?: (name: string) => boolean }} o
 * @returns {Promise<{ key: Buffer, where: 'dpapi'|'keychain'|'keyring'|'file' }>}
 */
export async function loadKey(o) {
  const platform = o.platform || process.platform;
  const run = o.run || defaultRun;
  const has = o.has || ((n) => hasProgram(n, process.env, platform));
  fs.mkdirSync(o.dir, { recursive: true });
  const meta = path.join(o.dir, 'key.json');
  let info = null;
  try { info = JSON.parse(fs.readFileSync(meta, 'utf8')); } catch { info = null; }
  const ps = (script, input) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { HD_IN: input }, timeout: 30000 });
  const writeMeta = (where, extra = {}) => fs.writeFileSync(meta, JSON.stringify({ where, ...extra }));
  const fileKey = () => {
    const f = path.join(o.dir, 'key');
    try { const k = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'base64'); if (k.length === 32) return k; } catch { /* new */ }
    const k = crypto.randomBytes(32);
    fs.writeFileSync(f, k.toString('base64'), { mode: 0o600 });
    try { fs.chmodSync(f, 0o600); } catch { /* Windows */ }
    return k;
  };
  // an existing key is read from where it was put
  if (info?.where === 'dpapi') {
    const r = await ps(WIN_UNPROTECT, info.blob);
    return { key: Buffer.from(String(r.stdout).trim(), 'base64'), where: 'dpapi' };
  }
  if (info?.where === 'keychain') {
    const r = await run('security', ['find-generic-password', '-s', SERVICE, '-a', 'key', '-w']);
    return { key: Buffer.from(String(r.stdout).trim(), 'base64'), where: 'keychain' };
  }
  if (info?.where === 'keyring') {
    const r = await run('secret-tool', ['lookup', 'service', SERVICE, 'account', 'key']);
    const k = Buffer.from(String(r.stdout).trim(), 'base64');
    if (k.length === 32) return { key: k, where: 'keyring' };
    throw Object.assign(new Error('the time machine key is missing from the key ring'), { code: 'no_key' });
  }
  if (info?.where === 'file') return { key: fileKey(), where: 'file' };
  // a new key
  const key = crypto.randomBytes(32);
  const b64 = key.toString('base64');
  try {
    if (platform === 'win32') {
      const r = await ps(WIN_PROTECT, b64);
      const blob = String(r.stdout).trim();
      if (blob.length > 40) { writeMeta('dpapi', { blob }); return { key, where: 'dpapi' }; }
    } else if (platform === 'darwin') {
      await run('security', ['add-generic-password', '-U', '-s', SERVICE, '-a', 'key', '-w', b64]);
      writeMeta('keychain');
      return { key, where: 'keychain' };
    } else if (has('secret-tool') && (o.env || process.env).DBUS_SESSION_BUS_ADDRESS) {
      await run('sh', ['-c', `printf %s "$HD_IN" | secret-tool store --label="HiveDesk time machine" service ${SERVICE} account key`], { env: { HD_IN: b64 }, timeout: 15000 });
      const back = await run('secret-tool', ['lookup', 'service', SERVICE, 'account', 'key']);
      if (String(back.stdout).trim() === b64) { writeMeta('keyring'); return { key, where: 'keyring' }; }
    }
  } catch { /* the system store is not usable: the file below */ }
  const f = path.join(o.dir, 'key');
  fs.writeFileSync(f, b64, { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch { /* Windows */ }
  writeMeta('file');
  return { key, where: 'file' };
}

/** Forgets the key (after everything it locked was deleted). */
export async function dropKey(o) {
  const platform = o.platform || process.platform;
  const run = o.run || defaultRun;
  let info = null;
  try { info = JSON.parse(fs.readFileSync(path.join(o.dir, 'key.json'), 'utf8')); } catch { info = null; }
  try {
    if (info?.where === 'keychain' && platform === 'darwin') await run('security', ['delete-generic-password', '-s', SERVICE, '-a', 'key']);
    if (info?.where === 'keyring') await run('secret-tool', ['clear', 'service', SERVICE, 'account', 'key']);
  } catch { /* already gone */ }
  for (const f of ['key', 'key.json']) fs.rmSync(path.join(o.dir, f), { force: true });
}
