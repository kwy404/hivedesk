// Pictures, stickers and voice notes people send in DMs and groups: kept on disk under <home>/chirp/media/social
// (in memory when there is no folder, as in tests) and read back as data URLs by the UI.
import fs from 'node:fs';
import path from 'node:path';
import { newId, fail } from './util.js';

export const MAX_MEDIA_BYTES = 6 * 1024 * 1024;
const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', webm: 'audio/webm', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4' };
const EXT = Object.fromEntries(Object.entries(MIME).map(([k, v]) => [v, k]));

export function createMedia({ home } = {}) {
  const dir = home ? path.join(home, 'chirp', 'media', 'social') : null;
  const mem = new Map();
  return {
    /** Saves base64 data of an allowed type. Returns { id, mime, bytes }. */
    save({ data, mime }) {
      const ext = EXT[String(mime || '').split(';')[0]];
      if (!ext) throw fail('bad_request', 'Only pictures and short audio can be sent.');
      const buf = Buffer.from(String(data || '').replace(/^data:[^,]*,/, ''), 'base64');
      if (!buf.length) throw fail('bad_request', 'Empty file.');
      if (buf.length > MAX_MEDIA_BYTES) throw fail('bad_request', 'The file is too big (6 MB at most).');
      const id = `${newId('m')}.${ext}`;
      if (dir) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, id), buf); } else mem.set(id, buf);
      return { id, mime: MIME[ext], bytes: buf.length };
    },
    /** The data URL of a saved file, or null. */
    read(id) {
      const name = String(id || '');
      if (!/^m_[0-9a-f]{12}\.[a-z0-9]{2,4}$/.test(name)) return null;
      const ext = name.split('.').pop();
      let buf = mem.get(name) || null;
      if (!buf && dir) { try { buf = fs.readFileSync(path.join(dir, name)); } catch { buf = null; } }
      return buf ? `data:${MIME[ext] || 'application/octet-stream'};base64,${buf.toString('base64')}` : null;
    },
  };
}
