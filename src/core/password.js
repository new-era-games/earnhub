// Password hashing with PBKDF2-HMAC-SHA256 through Web Crypto.
// Web Crypto is available on Node 22 and on Cloudflare Workers alike, so the
// exact same code runs in tests, locally and at the edge.
const SUBTLE = globalThis.crypto?.subtle;

const toHex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

async function derive(password, saltBytes, iterations) {
  const key = await SUBTLE.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await SUBTLE.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return toHex(bits);
}

export async function hashPassword(password, iterations = 210000) {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const hash = await derive(password, salt, iterations);
  return `pbkdf2$sha256$${iterations}$${toHex(salt)}$${hash}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 5 || parts[0] !== 'pbkdf2' || parts[1] !== 'sha256') return false;
  const iterations = Number(parts[2]);
  if (!Number.isInteger(iterations) || iterations < 1) return false;
  const salt = fromHex(parts[3]);
  const expected = parts[4];
  const actual = await derive(password, salt, iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function passwordProblems(password) {
  const problems = [];
  if (typeof password !== 'string') return ['Password is required'];
  if (password.length < 10) problems.push('Password must be at least 10 characters');
  if (password.length > 200) problems.push('Password must be at most 200 characters');
  if (!/[a-zA-Z]/.test(password)) problems.push('Password must contain a letter');
  if (!/[0-9]/.test(password)) problems.push('Password must contain a number');
  return problems;
}
