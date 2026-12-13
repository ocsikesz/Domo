// Tapo KLAP protocol (local LAN control, firmware 1.1+). Pure functions, ported
// from python-kasa's KlapTransportV2 / KlapEncryptionSession so they can be
// checked against the Python implementation.
import { cbc } from '@noble/ciphers/aes.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** KLAP v2 auth hash: sha256(sha1(username) + sha1(password)). */
export function authHash(username: string, password: string): Uint8Array {
  return sha256(concat(sha1(utf8ToBytes(username)), sha1(utf8ToBytes(password))));
}

/** What the device must answer in handshake1 if our credentials match. */
export function serverHash(local: Uint8Array, remote: Uint8Array, auth: Uint8Array): Uint8Array {
  return sha256(concat(local, remote, auth));
}

/** Body we send in handshake2. */
export function clientHash(local: Uint8Array, remote: Uint8Array, auth: Uint8Array): Uint8Array {
  return sha256(concat(remote, local, auth));
}

function int32be(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, n, false);
  return b;
}

export class KlapSession {
  private key: Uint8Array;
  private iv: Uint8Array;
  private sig: Uint8Array;
  seq: number;

  constructor(local: Uint8Array, remote: Uint8Array, auth: Uint8Array) {
    const base = concat(local, remote, auth);
    this.key = sha256(concat(utf8ToBytes('lsk'), base)).slice(0, 16);
    const fullIv = sha256(concat(utf8ToBytes('iv'), base));
    this.iv = fullIv.slice(0, 12);
    this.seq = new DataView(fullIv.buffer, fullIv.byteOffset + 28, 4).getInt32(0, false);
    this.sig = sha256(concat(utf8ToBytes('ldk'), base)).slice(0, 28);
  }

  private ivSeq(seq: number): Uint8Array {
    return concat(this.iv, int32be(seq));
  }

  /** Returns the request body and the seq to put in the URL. */
  encrypt(json: string): { body: Uint8Array; seq: number } {
    this.seq = (this.seq + 1) | 0; // wraps like a signed int32
    const seq = this.seq;
    const cipher = cbc(this.key, this.ivSeq(seq)).encrypt(utf8ToBytes(json));
    const signature = sha256(concat(this.sig, int32be(seq), cipher));
    return { body: concat(signature, cipher), seq };
  }

  decrypt(body: Uint8Array, seq: number): string {
    const plain = cbc(this.key, this.ivSeq(seq)).decrypt(body.slice(32));
    return utf8Decode(plain);
  }
}

/** UTF-8 decode without relying on TextDecoder (not in every Hermes build). */
export function utf8Decode(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; ) {
    const c = b[i++];
    let cp: number;
    if (c < 0x80) cp = c;
    else if (c < 0xe0) cp = ((c & 0x1f) << 6) | (b[i++] & 0x3f);
    else if (c < 0xf0) cp = ((c & 0x0f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f);
    else cp = ((c & 0x07) << 18) | ((b[i++] & 0x3f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f);
    out += String.fromCodePoint(cp);
  }
  return out;
}
