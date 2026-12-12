// .cube color look up tables (the common LUT file): checked before ffmpeg sees them, so a broken or huge file
// gives a plain message instead of a failed render. Pure, unit tested.

/**
 * @param {string} text
 * @returns {{ ok: true, title: string, size: number, kind: '3d' | '1d' } | { ok: false, error: string }}
 */
export function parseCube(text) {
  const lines = String(text || '').split(/\r?\n/);
  let title = '', size = 0, kind = null, rows = 0;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    let m;
    if ((m = /^TITLE\s+"?(.*?)"?$/.exec(l))) { title = m[1].slice(0, 80); continue; }
    if ((m = /^LUT_3D_SIZE\s+(\d+)$/.exec(l))) { size = Number(m[1]); kind = '3d'; continue; }
    if ((m = /^LUT_1D_SIZE\s+(\d+)$/.exec(l))) { size = Number(m[1]); kind = '1d'; continue; }
    if (/^(DOMAIN_MIN|DOMAIN_MAX|LUT_3D_INPUT_RANGE|LUT_1D_INPUT_RANGE)\b/.test(l)) continue;
    const parts = l.split(/\s+/);
    if (parts.length === 3 && parts.every((x) => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(x))) { rows++; continue; }
    return { ok: false, error: `unexpected line: ${l.slice(0, 40)}` };
  }
  if (!kind) return { ok: false, error: 'no LUT_3D_SIZE or LUT_1D_SIZE line' };
  if (kind === '3d' && (size < 2 || size > 128)) return { ok: false, error: `LUT size ${size} is out of range` };
  const need = kind === '3d' ? size ** 3 : size;
  if (rows !== need) return { ok: false, error: `the table has ${rows} rows, ${need} expected` };
  return { ok: true, title, size, kind };
}

/** A small .cube that warms the image (used as a built-in look and in tests). */
export function warmCube(size = 2) {
  const rows = [];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const v = (x) => x / (size - 1);
    rows.push(`${Math.min(1, v(r) * 1.06 + 0.02).toFixed(4)} ${v(g).toFixed(4)} ${Math.max(0, v(b) * 0.9).toFixed(4)}`);
  }
  return `TITLE "Warm"\nLUT_3D_SIZE ${size}\n${rows.join('\n')}\n`;
}
