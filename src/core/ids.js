import { randomBytes, randomUUID, createHash, createHmac, timingSafeEqual } from 'node:crypto';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function newId(prefix) {
  const bytes = randomBytes(20);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return prefix ? `${prefix}_${out}` : out;
}

export function newToken() {
  return randomBytes(32).toString('base64url');
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function md5Hex(value) {
  return createHash('md5').update(value).digest('hex');
}

export function hmacHex(secret, body) {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function hmacSha1Hex(secret, value) {
  return createHmac('sha1', secret).update(value).digest('hex');
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function uuid() {
  return randomUUID();
}

export function randomReferralCode() {
  const bytes = randomBytes(6);
  let out = '';
  for (const b of bytes) out += 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32];
  return out;
}
