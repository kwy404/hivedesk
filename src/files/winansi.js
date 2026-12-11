// Text to WinAnsiEncoding (Windows code page 1252), the encoding src/files/pdf.js uses with the standard
// 14 PDF fonts. It covers the Latin letters of Portuguese, Spanish, French, German, Italian and most western
// European languages. Anything else falls back to something close in plain ASCII: accents the code page
// lacks are dropped (a letter with its mark removed), Cyrillic and Greek are transliterated, common symbols
// get a text form, and the rest (Chinese, Japanese, Korean, Arabic, emoji, ...) becomes "?". The standard
// fonts have no glyphs for those scripts and no font is embedded, so the PDF says so honestly: use DOCX,
// HTML or TXT for such text (they keep every character).

// Unicode code points of the bytes 0x80..0x9F in code page 1252 (0 = unused byte).
const HIGH = [0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178];

/** Unicode code point to WinAnsi byte. */
const TO_BYTE = new Map();
for (let b = 0x20; b <= 0x7e; b++) TO_BYTE.set(b, b);
for (let b = 0xa0; b <= 0xff; b++) TO_BYTE.set(b, b);
HIGH.forEach((u, i) => { if (u) TO_BYTE.set(u, 0x80 + i); });

const CYR = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
  і: 'i', ї: 'i', є: 'ie', ґ: 'g', ў: 'u'
};
const GREEK = {
  α: 'a', β: 'b', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'e', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p',
  ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'ph', χ: 'ch', ψ: 'ps', ω: 'o'
};
const SYMBOLS = {
  '‐': '-', '‑': '-', '‒': '-', '―': '-', '−': '-', '′': "'", '″': '"',
  '←': '<-', '→': '->', '↔': '<->', '⇒': '=>', '≤': '<=', '≥': '>=', '≠': '!=', '≈': '~',
  '∞': 'inf', '✓': 'v', '✔': 'v', '✗': 'x', '•': '•', '●': '•', '▪': '•',
  '◦': 'o', '‣': '>', '⁃': '-', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
  ' ': ' ', '​': '', '‌': '', '‍': '', '﻿': '', '…': '…',
  'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd', 'ı': 'i', 'ħ': 'h', 'Ħ': 'H', 'œ': 'œ',
  '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '№': 'No.', '₽': 'RUB', '₹': 'INR', '₩': 'KRW', '₺': 'TRY',
  '　': ' ', '、': ',', '。': '.', '，': ',', '．': '.', '：': ':', '；': ';', '！': '!', '？': '?',
  '（': '(', '）': ')'
};

function fallback(ch) {
  if (ch in SYMBOLS) return SYMBOLS[ch];
  const lower = ch.toLowerCase();
  const tr = CYR[lower] ?? GREEK[lower];
  if (tr !== undefined) return ch !== lower && tr ? tr[0].toUpperCase() + tr.slice(1) : tr;
  // A letter with a mark the code page lacks: its base letter (NFD splits it, the marks are dropped).
  const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (base && base !== ch && [...base].every((c) => TO_BYTE.has(c.codePointAt(0)))) return base;
  if (/\s/.test(ch)) return ' ';
  return '?';
}

/** True when every character of the text has a WinAnsi byte (or is a line break or tab). */
export function isWinAnsi(text) {
  for (const ch of String(text)) if (!TO_BYTE.has(ch.codePointAt(0)) && ch !== '\n' && ch !== '\t' && ch !== '\r') return false;
  return true;
}

/**
 * Text to a WinAnsi "binary string" (one char per byte, 0x20..0xFF). Tabs become spaces, other control
 * characters are dropped. `lossy` counts the characters that needed a fallback.
 * @param {string} text
 * @param {{ lossy: number }} [stats]
 */
export function toWinAnsi(text, stats) {
  let out = '';
  for (const ch of String(text ?? '')) {
    const cp = ch.codePointAt(0);
    const b = TO_BYTE.get(cp);
    if (b !== undefined) { out += String.fromCharCode(b); continue; }
    if (ch === '\t') { out += ' '; continue; }
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    const f = fallback(ch);
    if (stats && f !== ch) stats.lossy = (stats.lossy || 0) + 1;
    for (const c of f) { const fb = TO_BYTE.get(c.codePointAt(0)); out += fb !== undefined ? String.fromCharCode(fb) : '?'; }
  }
  return out;
}

/** Unicode text of a WinAnsi "binary string" (the inverse of toWinAnsi for the bytes it writes). */
export function fromWinAnsi(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const b = s.charCodeAt(i) & 255;
    out += b >= 0x80 && b <= 0x9f ? String.fromCharCode(HIGH[b - 0x80] || 0x3f) : String.fromCharCode(b);
  }
  return out;
}
