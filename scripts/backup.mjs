#!/usr/bin/env node
// Encrypted production backup into private storage.
//
//   BACKUP_STORAGE=github-private-repo BACKUP_REPO=owner/private-repo \
//   BACKUP_GITHUB_TOKEN=... CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
//   BACKUP_ENCRYPTION_KEY=... node scripts/backup.mjs
//
// Order of operations matters:
//   1. export, encrypt, build the manifest;
//   2. store both files;
//   3. download them again and compare hashes (a backup that cannot be read back
//      is not a backup);
//   4. only then apply retention, which never touches the newest backup and
//      never runs when step 3 failed.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyFromEnv, encryptBuffer, decryptBuffer, sha256 } from '../src/backup/crypto.js';
import { buildManifest, checkManifest, summariseDump } from '../src/backup/manifest.js';
import { planRetention, pairBackups } from '../src/backup/retention.js';
import { getStorage } from '../src/backup/storage/index.js';

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID;
const TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const DB_ID = process.env.BACKUP_D1_ID || 'b712c14f-fb80-4428-8a09-19c9f149e9ce';
const RETENTION_DAYS = Number(process.env.BACKUP_RETENTION_DAYS || 14);
const KEEP_MIN = Number(process.env.BACKUP_KEEP_MIN || 7);
const SOURCE_FILE = process.env.BACKUP_SOURCE_FILE || '';

async function exportD1() {
  if (SOURCE_FILE) return { sql: readFileSync(SOURCE_FILE, 'utf8'), source: `file:${SOURCE_FILE}` };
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

async function main() {
  const key = keyFromEnv(process.env.BACKUP_ENCRYPTION_KEY);
  const storage = getStorage(process.env);
  const workDir = mkdtempSync(join(tmpdir(), 'earnhub-backup-'));
  const cleanup = () => rmSync(workDir, { recursive: true, force: true });

  try {
    const { sql, source, bookmark } = await exportD1();
    const plaintext = Buffer.from(sql, 'utf8');
    const ciphertext = encryptBuffer(key, plaintext);
    const { tables, rowCounts } = summariseDump(sql);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
    // A short random suffix keeps two runs in the same second from overwriting
    // each other, which would silently shrink the retention set.
    const suffix = Math.random().toString(16).slice(2, 8);
    const keyName = `earnhub-${stamp}-${suffix}.sql.enc`;
    const manifest = buildManifest({ plaintext, ciphertext, key, tables, rowCounts, source, createdAt: new Date().toISOString() });
    manifest.bookmark = bookmark ?? null;
    writeFileSync(join(workDir, keyName), ciphertext, { mode: 0o600 });

    await storage.put(keyName, ciphertext);
    await storage.put(`${keyName}.json`, Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));

    // Read it back from storage and prove the round trip before anything else.
    const remoteBlob = await storage.get(keyName);
    const remoteManifest = JSON.parse((await storage.get(`${keyName}.json`)).toString('utf8'));
    const decrypted = decryptBuffer(key, remoteBlob);
    const check = checkManifest(remoteManifest, { plaintext: decrypted, ciphertext: remoteBlob, key });
    const verified = check.ok && sha256(decrypted) === sha256(plaintext) && sha256(remoteBlob) === sha256(ciphertext);
    if (!verified) {
      throw new Error(`Stored backup failed verification, retention skipped: ${check.problems.join(', ')}`);
    }

    // Retention runs only after a verified store, and never removes the newest.
    const stored = await storage.list();
    const backups = pairBackups(stored);
    const { keep, remove } = planRetention(backups, { retentionDays: RETENTION_DAYS, keepMin: KEEP_MIN });
    const removed = [];
    for (const item of remove) {
      if (item.key === keyName) continue; // never the one we just wrote
      if (item.manifestKey) await storage.delete(item.manifestKey);
      await storage.delete(item.key);
      removed.push(item.key);
    }

    console.log(JSON.stringify({
      stored: storage.describe(),
      file: keyName,
      bytes: ciphertext.length,
      plaintextBytes: plaintext.length,
      plaintextSha256: manifest.plaintextSha256,
      ciphertextSha256: manifest.ciphertextSha256,
      keyFingerprint: manifest.keyFingerprint,
      tables: tables.length,
      rowCounts,
      verifiedFromStorage: true,
      retainedBackups: keep.length,
      removed,
      retentionDays: RETENTION_DAYS,
      keepMin: KEEP_MIN,
    }, null, 2));
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error(`backup failed: ${err.message}`);
  process.exit(1);
});
