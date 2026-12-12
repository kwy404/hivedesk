// SSD or spinning disk under a folder: memory mapped weights stream from the disk when they do not fit in
// RAM, which is fine on an SSD and painfully slow on an HDD, so the app warns before a download or a load.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const run = (cmd, args, ms = 8000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: ms, windowsHide: true }, (err, out) => resolve(err ? null : String(out)));
});

/** Major and minor numbers of a Linux st_dev (glibc encoding). */
export function devNumbers(dev) {
  const d = BigInt(dev);
  const major = Number(((d >> 8n) & 0xfffn) | ((d >> 32n) & ~0xfffn));
  const minor = Number((d & 0xffn) | ((d >> 12n) & ~0xffn));
  return { major, minor };
}

/**
 * 'ssd', 'hdd' or 'unknown' for the disk that holds dir.
 * @param {string} dir
 * @param {{ platform?: string, runImpl?: typeof run, readFile?: (f: string) => string, realpath?: (f: string) => string, stat?: (f: string) => { dev: number } }} [o]
 * @returns {Promise<{ kind: 'ssd'|'hdd'|'unknown', from: string }>}
 */
export async function diskKind(dir, o = {}) {
  const platform = o.platform || process.platform;
  const readFile = o.readFile || ((f) => fs.readFileSync(f, 'utf8'));
  try {
    if (platform === 'linux') {
      const st = (o.stat || fs.statSync)(dir);
      const { major, minor } = devNumbers(st.dev);
      const real = (o.realpath || fs.realpathSync)(`/sys/dev/block/${major}:${minor}`);
      // A partition has no queue of its own: its parent folder is the disk.
      for (const d of [real, path.posix.dirname(real)]) {
        let v = null;
        try { v = readFile(path.posix.join(d, 'queue', 'rotational')).trim(); } catch { continue; }
        if (v === '1') return { kind: 'hdd', from: 'sysfs' };
        if (v === '0') return { kind: 'ssd', from: 'sysfs' };
      }
      return { kind: 'unknown', from: 'sysfs' };
    }
    if (platform === 'win32') {
      const letter = (/^([a-z]):/i.exec(String(dir)) || /^([a-z]):/i.exec(path.resolve(dir)))?.[1];
      if (!letter) return { kind: 'unknown', from: 'none' };
      const ps = `(Get-Partition -DriveLetter ${letter.toUpperCase()} | Get-Disk | Get-PhysicalDisk).MediaType`;
      const out = await (o.runImpl || run)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
      if (/HDD/i.test(out || '')) return { kind: 'hdd', from: 'powershell' };
      if (/SSD/i.test(out || '')) return { kind: 'ssd', from: 'powershell' };
      return { kind: 'unknown', from: 'powershell' };
    }
    // Every Mac sold since 2020 boots from flash storage.
    if (platform === 'darwin') return { kind: 'ssd', from: 'assumed' };
  } catch { /* below */ }
  return { kind: 'unknown', from: 'none' };
}

/** Bytes per second the disk gives to memory mapped weights (page faults, not a sequential copy). */
export function diskBandwidth(kind) {
  return kind === 'hdd' ? 0.08e9 : kind === 'ssd' ? 1.5e9 : 0.8e9;
}
