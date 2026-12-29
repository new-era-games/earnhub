import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// Backup file format:
//   EHENC1 | iv(12) | authTag(16) | ciphertext
// AES-256-GCM: the tag makes a tampered or truncated file fail loudly instead
// of restoring half a database.
export const MAGIC = Buffer.from('EHENC1');

export function keyFromEnv(raw) {
  if (!raw) throw new Error('BACKUP_ENCRYPTION_KEY is not set');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error(`BACKUP_ENCRYPTION_KEY must be 32 bytes of base64 (got ${key.length} bytes)`);
  }
  return key;
}

export function newKey() {
  return randomBytes(32).toString('base64');
}

export function keyFingerprint(key) {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

export function encryptBuffer(key, plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function decryptBuffer(key, blob) {
  if (blob.length >= MAGIC.length && !blob.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Not an EarnHub encrypted backup');
  }
  if (blob.length < MAGIC.length + 28) throw new Error('Encrypted backup is truncated');
  const iv = blob.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = blob.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const body = blob.subarray(MAGIC.length + 28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}
