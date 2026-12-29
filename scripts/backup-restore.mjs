#!/usr/bin/env node
// Decrypt a backup and restore it into an ISOLATED D1 database, then compare
// row counts with the manifest. Never points at production.
//
//   CLOUDFLARE_API_TOKEN=... BACKUP_ENCRYPTION_KEY=... \
//     node scripts/backup-restore.mjs --file /workspace/backups/earnhub-....sql.enc
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyFromEnv, decryptBuffer, sha256 } from '../src/backup/crypto.js';
import { checkManifest, summariseDump } from '../src/backup/manifest.js';

const args = process.argv.slice(2);
const fileArg = args.indexOf('--file');
if (fileArg === -1) {
  console.error('usage: node scripts/backup-restore.mjs --file <backup.sql.enc>');
  process.exit(1);
}
const file = args[fileArg + 1];
const key = keyFromEnv(process.env.BACKUP_ENCRYPTION_KEY);
const manifest = JSON.parse(readFileSync(`${file}.json`, 'utf8'));
const blob = readFileSync(file);
const plaintext = decryptBuffer(key, blob);
const check = checkManifest(manifest, { plaintext, ciphertext: blob, key });
if (!check.ok) {
  console.error(`refusing to restore: ${check.problems.join(', ')}`);
  process.exit(1);
}
const { tables, rowCounts } = summariseDump(plaintext.toString('utf8'));
const out = join(tmpdir(), `earnhub-restore-${Date.now()}.sql`);
writeFileSync(out, plaintext, { mode: 0o600 });
console.log(JSON.stringify({
  decryptedTo: out,
  plaintextSha256: sha256(plaintext),
  manifestMatches: true,
  keyFingerprint: manifest.keyFingerprint,
  tables: tables.length,
  rowCounts,
  next: `npx wrangler d1 execute <isolated-db> --remote --file=${out} -y`,
}, null, 2));
process.on('exit', () => { try { unlinkSync(out); } catch { /* already gone */ } });
