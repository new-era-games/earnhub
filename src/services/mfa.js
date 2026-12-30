/**
 * Admin MFA: TOTP (RFC 6238) with recovery codes.
 *
 * Self-contained: no library, no paid service, no network call. The secret is
 * stored on the user row; recovery codes are stored as SHA-256 hashes so a
 * database read never reveals a usable code.
 *
 * TOTP here is HMAC-SHA1 over the 30-second counter, six digits, with a window
 * of one step either side to absorb clock drift. That is what every
 * authenticator app expects.
 */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;
const WINDOW = 1;

function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    const idx = BASE32.indexOf(char);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function generateTotpSecret(bytes = 20) {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return base32Encode(buf);
}

async function hmacSha1(keyBytes, msgBytes) {
  const key = await globalThis.crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'],
  );
  return new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, msgBytes));
}

/** The six digits for a given counter value. */
export async function totpAt(secret, counter) {
  const key = base32Decode(secret);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i -= 1) {
    msg[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const digest = await hmacSha1(key, msg);
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff);
  return String(binary % (10 ** DIGITS)).padStart(DIGITS, '0');
}

/** Verify a code the user typed, allowing one step either side for clock drift. */
export async function verifyTotp(secret, code, { now = Date.now() } = {}) {
  const clean = String(code ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  const counter = Math.floor(now / 1000 / STEP_SECONDS);
  for (let drift = -WINDOW; drift <= WINDOW; drift += 1) {
    if (await totpAt(secret, counter + drift) === clean) return true;
  }
  return false;
}

export function otpauthUri({ secret, account, issuer = 'EarnHub' }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export async function hashRecoveryCode(code) {
  const data = new TextEncoder().encode(String(code).trim().toUpperCase());
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomRecoveryCode() {
  const bytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 5)}-${hex.slice(5)}`.toUpperCase();
}

export async function generateRecoveryCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i += 1) codes.push(randomRecoveryCode());
  return codes;
}

/** A code can be used once: it is marked used at the moment it succeeds. */
export async function consumeRecoveryCode(db, userId, code, nowIso) {
  const hash = await hashRecoveryCode(code);
  const row = await db.get(
    'SELECT id FROM admin_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
    [userId, hash],
  );
  if (!row) return false;
  await db.run('UPDATE admin_recovery_codes SET used_at = ? WHERE id = ?', [nowIso, row.id]);
  return true;
}
