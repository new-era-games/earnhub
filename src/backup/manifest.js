import { sha256, keyFingerprint } from './crypto.js';

// A manifest travels next to every encrypted backup so a restore can prove what
// it is looking at without holding the key.
export function buildManifest({ plaintext, ciphertext, key, tables, rowCounts, source, createdAt }) {
  return {
    format: 'earnhub-backup/1',
    createdAt: createdAt || new Date().toISOString(),
    source,
    algorithm: 'aes-256-gcm',
    keyFingerprint: keyFingerprint(key),
    plaintextBytes: plaintext.length,
    ciphertextBytes: ciphertext.length,
    plaintextSha256: sha256(plaintext),
    ciphertextSha256: sha256(ciphertext),
    tableCount: tables.length,
    tables,
    rowCounts,
  };
}

export function checkManifest(manifest, { plaintext, ciphertext, key }) {
  const problems = [];
  if (manifest.format !== 'earnhub-backup/1') problems.push('unknown manifest format');
  if (plaintext && sha256(plaintext) !== manifest.plaintextSha256) problems.push('plaintext sha256 mismatch');
  if (ciphertext && sha256(ciphertext) !== manifest.ciphertextSha256) problems.push('ciphertext sha256 mismatch');
  if (key && keyFingerprint(key) !== manifest.keyFingerprint) problems.push('key fingerprint mismatch');
  return { ok: problems.length === 0, problems };
}

// Tables present in a SQL dump, with a rough row count per table.
export function summariseDump(sql) {
  const tables = [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?([a-z_]+)"?/gi)].map((m) => m[1]);
  const rowCounts = {};
  for (const table of tables) {
    const re = new RegExp(`INSERT INTO "?${table}"?`, 'g');
    rowCounts[table] = (sql.match(re) || []).length;
  }
  return { tables: [...new Set(tables)].sort(), rowCounts };
}
