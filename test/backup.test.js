import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, utimesSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyFromEnv, newKey, encryptBuffer, decryptBuffer, sha256, keyFingerprint } from '../src/backup/crypto.js';
import { buildManifest, checkManifest, summariseDump } from '../src/backup/manifest.js';

const key = () => keyFromEnv(newKey());

describe('encrypted backups', () => {
  it('round-trips a dump through AES-256-GCM', () => {
    const k = key();
    const plain = Buffer.from('CREATE TABLE users (id TEXT);\nINSERT INTO users VALUES (1);\n');
    const blob = encryptBuffer(k, plain);
    assert.notEqual(blob.toString('utf8'), plain.toString('utf8'), 'ciphertext must not contain the plaintext');
    assert.equal(sha256(decryptBuffer(k, blob)), sha256(plain));
  });

  it('refuses a tampered file instead of restoring it', () => {
    const k = key();
    const blob = encryptBuffer(k, Buffer.from('SELECT 1;'));
    blob[blob.length - 1] ^= 0xff;
    assert.throws(() => decryptBuffer(k, blob), /authenticate|unable/i);
  });

  it('refuses the wrong key', () => {
    const blob = encryptBuffer(key(), Buffer.from('SELECT 1;'));
    assert.throws(() => decryptBuffer(key(), blob), /authenticate|unable/i);
  });

  it('refuses a file that is not one of ours', () => {
    assert.throws(() => decryptBuffer(key(), Buffer.from('CREATE TABLE x (a TEXT);')), /Not an EarnHub encrypted backup/);
  });

  it('rejects a key of the wrong length', () => {
    assert.throws(() => keyFromEnv(Buffer.alloc(16).toString('base64')), /32 bytes/);
    assert.throws(() => keyFromEnv(''), /not set/);
  });

  it('a manifest detects a swapped backup or a different key', () => {
    const k = key();
    const plain = Buffer.from('CREATE TABLE users (id TEXT);');
    const blob = encryptBuffer(k, plain);
    const manifest = buildManifest({ plaintext: plain, ciphertext: blob, key: k, tables: ['users'], rowCounts: { users: 0 }, source: 'test' });
    assert.deepEqual(checkManifest(manifest, { plaintext: plain, ciphertext: blob, key: k }), { ok: true, problems: [] });
    assert.equal(checkManifest(manifest, { plaintext: plain, ciphertext: blob, key: key() }).ok, false);
    assert.equal(checkManifest(manifest, { plaintext: Buffer.from('other'), ciphertext: blob, key: k }).ok, false);
  });

  it('summarises the tables and rows of a dump', () => {
    const { tables, rowCounts } = summariseDump(
      'CREATE TABLE IF NOT EXISTS users (id TEXT);\nINSERT INTO users VALUES (1);\nINSERT INTO users VALUES (2);\nCREATE TABLE ledger_entries (id TEXT);\n',
    );
    assert.deepEqual(tables, ['ledger_entries', 'users']);
    assert.equal(rowCounts.users, 2);
    assert.equal(rowCounts.ledger_entries, 0);
  });

  it('the key fingerprint identifies the key without revealing it', () => {
    const k = key();
    const fp = keyFingerprint(k);
    assert.equal(fp.length, 12);
    assert.equal(fp.includes(k.toString('base64').slice(0, 8)), false);
  });

  it('retention keeps the newest backups and drops the old ones', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'eh-retention-'));
    const now = Date.now();
    for (let i = 0; i < 5; i += 1) {
      const file = join(dir, `earnhub-2026-01-0${i + 1}_00-00-00.sql.enc`);
      writeFileSync(file, 'x');
      writeFileSync(`${file}.json`, '{}');
      const age = (30 - i * 7) * 24 * 60 * 60 * 1000; // oldest first
      utimesSync(file, new Date(now - age), new Date(now - age));
    }
    const before = readdirSync(dir).filter((f) => f.endsWith('.sql.enc')).length;
    process.env.BACKUP_ENCRYPTION_KEY = newKey();
    process.env.BACKUP_SOURCE_FILE = '/dev/null';
    process.env.BACKUP_DIR = dir;
    process.env.BACKUP_RETENTION_DAYS = '10';
    process.env.BACKUP_KEEP_MIN = '2';
    // Run the real script as a subprocess so the retention code under test is the shipped one.
    const { execFileSync } = await import('node:child_process');
    execFileSync(process.execPath, [new URL('../scripts/backup.mjs', import.meta.url).pathname], { env: process.env, stdio: 'pipe' });
    const after = readdirSync(dir).filter((f) => f.endsWith('.sql.enc'));
    assert.ok(after.length < before + 1, 'old backups must be pruned');
    assert.ok(after.length >= 2, 'the minimum number of backups is kept');
    assert.ok(after.some((f) => f.includes('2026-01-05')), 'the newest backup survives');
  });
});
