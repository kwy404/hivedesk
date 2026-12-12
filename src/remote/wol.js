// Wake-on-LAN for the person's own computers (docs/1.0/PLAN.md section 12, owner goal "Wake-on-LAN for own
// devices"). A magic packet is 6 bytes of 0xFF followed by the 6 byte hardware (MAC) address 16 times, sent
// as one UDP datagram to the broadcast address of the local network (port 9 by default, 7 also common).
// The list of devices lives in <home>/remote/wol.json and only the person at this computer edits it. This
// computer's own hardware addresses come from os.networkInterfaces(), so the person can copy them to the
// other machine's list. Nothing here listens on the network.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import crypto from 'node:crypto';

export const WOL_PORTS = [9, 7];
export const MAX_DEVICES = 32;

const err = (code, message) => Object.assign(new Error(message), { code });

/** "AA:BB:CC:DD:EE:FF", "aa-bb-cc-dd-ee-ff" or "aabb.ccdd.eeff" as 6 bytes, or null. */
export function parseMac(text) {
  const hex = String(text || '').trim().toLowerCase().replace(/[\s:.-]/g, '');
  if (!/^[0-9a-f]{12}$/.test(hex)) return null;
  const b = Buffer.from(hex, 'hex');
  // all zero and broadcast addresses are not a device
  if (b.every((x) => x === 0) || b.every((x) => x === 0xff)) return null;
  return b;
}

/** 6 bytes as "AA:BB:CC:DD:EE:FF". */
export const formatMac = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(':').toUpperCase();

/** The 102 byte magic packet for a MAC address (text or 6 bytes). */
export function magicPacket(mac) {
  const m = Buffer.isBuffer(mac) && mac.length === 6 ? mac : parseMac(mac);
  if (!m) throw err('bad_request', 'that is not a hardware (MAC) address');
  const out = Buffer.alloc(102, 0xff);
  for (let i = 0; i < 16; i++) m.copy(out, 6 + i * 6);
  return out;
}

/** Reads a magic packet back: the MAC it wakes, or null when the bytes are not one. */
export function readMagicPacket(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 102) return null;
  for (let i = 0; i < 6; i++) if (buf[i] !== 0xff) return null;
  const mac = buf.subarray(6, 12);
  for (let i = 1; i < 16; i++) if (!buf.subarray(6 + i * 6, 12 + i * 6).equals(mac)) return null;
  return formatMac(mac);
}

/** A broadcast address or a host name/IP on one line, else null. */
export function cleanTarget(a) {
  const s = String(a ?? '').trim();
  if (!s) return null;
  if (s.length > 253 || !/^[a-zA-Z0-9.:-]+$/.test(s)) return null;
  return s;
}

/** The directed broadcast address of an IPv4 interface (address and netmask in dotted form). */
export function broadcastOf(address, netmask) {
  const a = String(address).split('.').map(Number);
  const m = String(netmask).split('.').map(Number);
  if (a.length !== 4 || m.length !== 4 || [...a, ...m].some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null;
  return a.map((x, i) => (x & m[i]) | (~m[i] & 255)).join('.');
}

/** This computer's own network cards: name, MAC, IPv4 address and broadcast (loopback and virtual zero MACs left out). */
export function ownInterfaces(nets = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(nets || {})) {
    for (const n of list || []) {
      if (n.internal || n.family !== 'IPv4' && n.family !== 4) continue;
      if (!parseMac(n.mac)) continue;
      out.push({ name, mac: formatMac(parseMac(n.mac)), address: n.address, broadcast: broadcastOf(n.address, n.netmask) });
    }
  }
  return out;
}

/**
 * Sends the magic packet. Resolves { mac, address, port, bytes }.
 * @param {{ mac: string, address?: string, port?: number, repeat?: number, createSocket?: Function }} o
 */
export async function wake({ mac, address = '255.255.255.255', port = 9, repeat = 3, createSocket = dgram.createSocket } = {}) {
  const packet = magicPacket(mac);
  const target = cleanTarget(address);
  if (!target) throw err('bad_request', 'that is not a network address');
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw err('bad_request', 'the port must be between 1 and 65535');
  const v6 = target.includes(':');
  const sock = createSocket(v6 ? 'udp6' : 'udp4');
  try {
    await new Promise((resolve, reject) => {
      sock.once('error', reject);
      sock.bind(0, () => {
        try { if (!v6) sock.setBroadcast(true); } catch { /* not allowed here: unicast still works */ }
        resolve();
      });
    });
    const n = Math.max(1, Math.min(5, Number(repeat) || 1));
    for (let i = 0; i < n; i++) {
      await new Promise((resolve, reject) => sock.send(packet, 0, packet.length, p, target, (e) => (e ? reject(err('send_failed', `the wake packet could not be sent: ${e.message}`)) : resolve())));
    }
    return { mac: readMagicPacket(packet), address: target, port: p, bytes: packet.length, sent: n };
  } finally {
    try { sock.close(); } catch { /* closed */ }
  }
}

/** The saved devices, in <home>/remote/wol.json. */
export class WolDevices {
  constructor({ file = null } = {}) {
    this.file = file;
    this.list = [];
    if (file) {
      try {
        const j = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(j.devices)) this.list = j.devices.filter((d) => d && parseMac(d.mac)).slice(0, MAX_DEVICES);
      } catch { /* first run */ }
    }
  }

  _save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, devices: this.list }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  all() { return this.list.map((d) => ({ ...d })); }

  get(id) { return this.list.find((d) => d.id === id) || null; }

  save({ id, name, mac, address, port } = {}) {
    const m = parseMac(mac);
    if (!m) throw err('bad_request', 'that is not a hardware (MAC) address');
    const label = String(name || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60) || formatMac(m);
    const target = address == null || address === '' ? null : cleanTarget(address);
    if (address != null && address !== '' && !target) throw err('bad_request', 'that is not a network address');
    const p = port == null || port === '' ? 9 : Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw err('bad_request', 'the port must be between 1 and 65535');
    const old = id ? this.get(String(id)) : null;
    if (!old && this.list.length >= MAX_DEVICES) throw err('conflict', `at most ${MAX_DEVICES} devices`);
    const dev = { id: old?.id || `wd_${crypto.randomBytes(5).toString('hex')}`, name: label, mac: formatMac(m), address: target, port: p };
    if (old) Object.assign(old, dev); else this.list.push(dev);
    this._save();
    return { ...dev };
  }

  remove(id) {
    const n = this.list.length;
    this.list = this.list.filter((d) => d.id !== id);
    if (this.list.length !== n) this._save();
    return { removed: this.list.length !== n };
  }
}
