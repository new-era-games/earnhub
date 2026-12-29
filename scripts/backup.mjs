#!/usr/bin/env node
// Encrypted production backup.
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... BACKUP_ENCRYPTION_KEY=... \
//     node scripts/backup.mjs
//
// Exports D1, encrypts the dump with AES-256-GCM, writes <date>.sql.enc plus a
// manifest, verifies both, then applies the retention policy. Nothing is
// written into the repository: BACKUP_DIR must be outside it.
import { mkdirSync, writeFileSync, readFileSync, readdirSync, unlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { keyFromEnv, encryptBuffer, decryptBuffer, sha256 } from '../src/backup/crypto.js';
import { buildManifest, checkManifest, summariseDump } from '../src/backup/manifest.js';

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID;
const TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const DB_ID = process.env.BACKUP_D1_ID || 'b712c14f-fb80-4428-8a09-19c9f149e9ce';
const DIR = process.env.BACKUP_DIR || '/workspace/backups';
const RETENTION_DAYS = Number(process.env.BACKUP_RETENTION_DAYS || 14);
const KEEP_MIN = Number(process.env.BACKUP_KEEP_MIN || 7);
const SOURCE_FILE = process.env.BACKUP_SOURCE_FILE || '';

async function exportD1() {
  if (SOURCE_FILE) {
    return { sql: readFileSync(SOURCE_FILE, 'utf8'), source: `file:${SOURCE_FILE}` };
  }
  if (!ACCOUNT || !TOKEN) throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${DB_ID}/export`,
    { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ output_format: 'polling' }) },
  );
  const body = await res.json();
  if (!body.success) throw new Error(`D1 export failed: ${JSON.stringify(body.errors)}`);
  const url = body.result?.result?.signed_url;
  if (!url) throw new Error('D1 export returned no download URL');
  const dump = await fetch(url);
  if (!dump.ok) throw new Error(`Dump download failed: ${dump.status}`);
  return { sql: await dump.text(), source: `d1:${DB_ID}`, bookmark: body.result.at_bookmark };
}

function prune(dir, retentionDays, keepMin) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql.enc')).sort();
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const removed = [];
  for (const file of files.slice(0, Math.max(0, files.length - keepMin))) {
    const full = join(dir, file);
    if (statSync(full).mtimeMs < cutoff) {
      unlinkSync(full);
      try { unlinkSync(`${full}.json`); } catch { /* manifest may be absent */ }
      removed.push(file);
    }
  }
  return removed;
}

async function main() {
  const key = keyFromEnv(process.env.BACKUP_ENCRYPTION_KEY);
  const { sql, source, bookmark } = await exportD1();
  const plaintext = Buffer.from(sql, 'utf8');
  const ciphertext = encryptBuffer(key, plaintext);
  const { tables, rowCounts } = summariseDump(sql);

  mkdirSync(DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
  const base = join(DIR, `earnhub-${stamp}.sql.enc`);
  writeFileSync(base, ciphertext, { mode: 0o600 });
  const manifest = buildManifest({ plaintext, ciphertext, key, tables, rowCounts, source, createdAt: new Date().toISOString() });
  manifest.bookmark = bookmark ?? null;
  writeFileSync(`${base}.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });

  // Integrity: decrypt what we just wrote and compare hashes before reporting success.
  const roundTrip = decryptBuffer(key, readFileSync(base));
  const check = checkManifest(manifest, { plaintext: roundTrip, ciphertext: readFileSync(base), key });
  if (!check.ok || sha256(roundTrip) !== sha256(plaintext)) {
    throw new Error(`Backup verification failed: ${check.problems.join(', ')}`);
  }
  const removed = prune(DIR, RETENTION_DAYS, KEEP_MIN);

  console.log(JSON.stringify({
    file: base,
    bytes: ciphertext.length,
    plaintextBytes: plaintext.length,
    plaintextSha256: manifest.plaintextSha256,
    ciphertextSha256: manifest.ciphertextSha256,
    keyFingerprint: manifest.keyFingerprint,
    tables: tables.length,
    rowCounts,
    verified: true,
    pruned: removed,
    retentionDays: RETENTION_DAYS,
  }, null, 2));
}

main().catch((err) => {
  console.error(`backup failed: ${err.message}`);
  process.exit(1);
});
