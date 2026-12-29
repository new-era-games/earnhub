import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync, readFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { planRetention, pairBackups } from '../src/backup/retention.js';
import { localStorageAdapter } from '../src/backup/storage/local.js';
import { cloudflareKvStorage } from '../src/backup/storage/cloudflare-kv.js';
import { getStorage } from '../src/backup/storage/index.js';
import { newKey, keyFromEnv, encryptBuffer, decryptBuffer } from '../src/backup/crypto.js';
import { SqliteDriver } from '../src/db/sqlite-driver.js';
import { splitStatements } from '../src/db/sql-split.js';

const DUMP = `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT);
CREATE TABLE IF NOT EXISTS ledger_entries (id TEXT PRIMARY KEY, amount_cents INTEGER);
INSERT INTO users VALUES ('u1','a@test.local');
INSERT INTO users VALUES ('u2','b@test.local');
INSERT INTO ledger_entries VALUES ('l1', 100);
INSERT INTO ledger_entries VALUES ('l2', 60);
`;

const runBackup = (env) => execFileSync(process.execPath,
  [new URL('../scripts/backup.mjs', import.meta.url).pathname],
  { env: { ...process.env, ...env }, stdio: 'pipe', encoding: 'utf8' });

describe('backup retention', () => {
  it('keeps the newest and everything inside the window', () => {
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const items = [0, 1, 3, 20, 40].map((d) => ({ key: `b${d}`, createdAt: new Date(now - d * day).toISOString() }));
    const { keep, remove } = planRetention(items, { retentionDays: 14, keepMin: 1, now });
    assert.deepEqual(keep.map((i) => i.key), ['b0', 'b1', 'b3']);
    assert.deepEqual(remove.map((i) => i.key), ['b20', 'b40']);
  });

  it('never drops below the minimum, even outside the window', () => {
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const items = [0, 30, 60, 90, 120, 150, 180, 210].map((d) => ({ key: `b${d}`, createdAt: new Date(now - d * day).toISOString() }));
    const { keep, remove } = planRetention(items, { retentionDays: 14, keepMin: 7, now });
    assert.equal(keep.length, 7);
    assert.equal(keep[0].key, 'b0', 'the newest always stays');
    assert.equal(remove.length, 1);
  });

  it('pairs a backup with its manifest and marks incomplete pairs', () => {
    const files = [
      { key: 'a.sql.enc', size: 10, createdAt: '2026-01-01T00:00:00Z' },
      { key: 'a.sql.enc.json', size: 5, createdAt: '2026-01-01T00:00:00Z' },
      { key: 'b.sql.enc', size: 10, createdAt: '2026-01-02T00:00:00Z' },
    ];
    const pairs = pairBackups(files);
    assert.equal(pairs[0].key, 'b.sql.enc');
    assert.equal(pairs[0].complete, false);
    assert.equal(pairs[1].complete, true);
  });
});

describe('backup against private storage', () => {
  let dir; let key;
  before(() => { dir = mkdtempSync(join(tmpdir(), 'eh-store-')); key = newKey(); });

  it('stores, verifies from storage and keeps every backup under the minimum', () => {
    const dumpFile = join(dir, 'source.sql');
    writeFileSync(dumpFile, DUMP);
    const out = JSON.parse(runBackup({
      BACKUP_STORAGE: 'local', BACKUP_DIR: join(dir, 'store'), BACKUP_SOURCE_FILE: dumpFile,
      BACKUP_ENCRYPTION_KEY: key, BACKUP_KEEP_MIN: '3', BACKUP_RETENTION_DAYS: '14',
    }));
    assert.equal(out.verifiedFromStorage, true);
    assert.equal(out.tables, 2);
    assert.ok(out.ciphertextSha256);
    const stored = readdirSync(join(dir, 'store'));
    assert.ok(stored.some((f) => f.endsWith('.sql.enc')));
    assert.ok(stored.some((f) => f.endsWith('.sql.enc.json')));
  });

  it('retention works across separate runs on persistent storage', () => {
    const dumpFile = join(dir, 'source2.sql');
    const store = join(dir, 'store2');
    writeFileSync(dumpFile, DUMP);
    const env = {
      BACKUP_STORAGE: 'local', BACKUP_DIR: store, BACKUP_SOURCE_FILE: dumpFile,
      BACKUP_ENCRYPTION_KEY: key, BACKUP_KEEP_MIN: '3', BACKUP_RETENTION_DAYS: '14',
    };
    // Three runs on the same day: nothing is old enough to drop.
    for (let i = 0; i < 3; i += 1) runBackup(env);
    assert.equal(readdirSync(store).filter((f) => f.endsWith('.sql.enc')).length, 3);

    // Age them past the window, then run again: the new backup stays, the two
    // most recent old ones stay because of the minimum, the rest go.
    const aged = Date.now() - 30 * 24 * 60 * 60 * 1000;
    for (const file of readdirSync(store)) utimesSync(join(store, file), new Date(aged), new Date(aged));
    const out = JSON.parse(runBackup(env));
    const left = readdirSync(store).filter((f) => f.endsWith('.sql.enc')).sort();
    assert.equal(left.length, 3, 'minimum of three is kept');
    assert.equal(out.retainedBackups, 3);
    assert.equal(out.removed.length, 1);
    assert.ok(out.file, 'the newest backup is the one just written');
  });

  it('a failed store deletes nothing and exits non-zero', () => {
    const store = join(dir, 'store3');
    const dumpFile = join(dir, 'source3.sql');
    writeFileSync(dumpFile, DUMP);
    const env = { BACKUP_STORAGE: 'local', BACKUP_DIR: store, BACKUP_SOURCE_FILE: dumpFile, BACKUP_ENCRYPTION_KEY: key, BACKUP_KEEP_MIN: '1' };
    runBackup(env);
    const before = readdirSync(store);
    // Break the storage: point the adapter at a path that is a regular file.
    const brokenStore = join(dir, 'store3-blocked');
    writeFileSync(brokenStore, 'not a directory');
    let failed = false;
    try { runBackup({ ...env, BACKUP_DIR: brokenStore }); } catch { failed = true; }
    assert.equal(failed, true, 'the run must fail loudly');
    assert.deepEqual(readdirSync(store).sort(), before.sort(), 'no backup may be removed when a store fails');
  });
});

describe('private storage adapters', () => {
  it('the KV adapter lists, uploads and deletes through the Cloudflare API', async () => {
    const calls = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const method = init.method || 'GET';
      calls.push({ url: String(url), method });
      if (method === 'GET' && String(url).includes('/keys')) {
        return new Response(JSON.stringify({
          success: true,
          result: [{ name: 'b1.sql.enc', metadata: { createdAt: '2026-01-01T00:00:00Z', size: 10 } },
            { name: 'b1.sql.enc.json', metadata: { createdAt: '2026-01-01T00:00:00Z', size: 5 } }],
        }), { status: 200 });
      }
      if (method === 'GET') return new Response(Buffer.from('cipher'), { status: 200 });
      return new Response(JSON.stringify({ success: true, result: null }), { status: 200 });
    };
    try {
      const storage = cloudflareKvStorage({ accountId: 'acc', namespaceId: 'ns', token: 't' });
      assert.equal(storage.describe().adapter, 'cloudflare-kv');
      const list = await storage.list();
      assert.equal(list.length, 2);
      assert.equal(list[0].createdAt, '2026-01-01T00:00:00Z');
      assert.equal((await storage.get('b1.sql.enc')).toString(), 'cipher');
      await storage.put('b2.sql.enc', Buffer.from('abc'));
      await storage.delete('b1.sql.enc');
      assert.ok(calls.some((c) => c.method === 'PUT'));
      assert.ok(calls.some((c) => c.method === 'DELETE'));
      assert.ok(calls.every((c) => !c.url.includes('artifacts')), 'never touches Actions artifacts');
      assert.ok(calls.every((c) => c.url.includes('/storage/kv/namespaces/ns')), 'only the configured namespace');
    } finally {
      globalThis.fetch = original;
    }
  });

  it('a storage outage is an error, not a silent success', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response('boom', { status: 500 });
    try {
      const storage = cloudflareKvStorage({ accountId: 'acc', namespaceId: 'ns', token: 't' });
      await assert.rejects(() => storage.list(), /KV list failed: 500/);
      await assert.rejects(() => storage.put('x.sql.enc', Buffer.from('a')), /KV put x.sql.enc failed: 500/);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('refuses to build a KV adapter without account, namespace or token', () => {
    assert.throws(() => cloudflareKvStorage({}), /BACKUP_KV_NAMESPACE_ID and BACKUP_CLOUDFLARE_API_TOKEN are required/);
  });

  it('has no R2 path, because enabling R2 needs a paid subscription', () => {
    assert.throws(() => getStorage({ BACKUP_STORAGE: 'r2' }), /Unsupported BACKUP_STORAGE: r2/);
  });

  it('defaults to Cloudflare KV storage', () => {
    const storage = getStorage({ CLOUDFLARE_ACCOUNT_ID: 'acc', BACKUP_KV_NAMESPACE_ID: 'ns', BACKUP_CLOUDFLARE_API_TOKEN: 't' });
    assert.equal(storage.name, 'cloudflare-kv');
  });
});

describe('restore comparison', () => {
  it('applies a stored backup into an isolated database and matches every table', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'eh-restore-'));
    const key = newKey();
    const dumpFile = join(dir, 'source.sql');
    writeFileSync(dumpFile, DUMP);
    runBackup({ BACKUP_STORAGE: 'local', BACKUP_DIR: join(dir, 'store'), BACKUP_SOURCE_FILE: dumpFile, BACKUP_ENCRYPTION_KEY: key, BACKUP_KEEP_MIN: '1' });

    const file = readdirSync(join(dir, 'store')).find((f) => f.endsWith('.sql.enc'));
    const blob = readFileSync(join(dir, 'store', file));
    const plaintext = decryptBuffer(keyFromEnv(key), blob).toString('utf8');
    const restored = new SqliteDriver(':memory:');
    for (const statement of splitStatements(plaintext)) {
      if (statement.trim()) await restored.exec(statement);
    }
    const users = await restored.get('SELECT count(*) AS n FROM users');
    const ledger = await restored.get('SELECT count(*) AS n, sum(amount_cents) AS total FROM ledger_entries');
    assert.equal(Number(users.n), 2);
    assert.equal(Number(ledger.n), 2);
    assert.equal(Number(ledger.total), 160);
  });

  it('refuses to restore a tampered backup', () => {
    const key = keyFromEnv(newKey());
    const blob = encryptBuffer(key, Buffer.from(DUMP));
    blob[blob.length - 5] ^= 0xff;
    assert.throws(() => decryptBuffer(key, blob));
  });
});

describe('workflows never publish backups', () => {
  it('the backup workflow has no artifact upload', () => {
    const yml = readFileSync(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8');
    assert.equal(/upload-artifact/.test(yml), false, 'backups must not be published as artifacts');
    assert.match(yml, /BACKUP_STORAGE: cloudflare-kv/);
  });

  it('the restore drill workflow exists and runs the drill script', () => {
    const yml = readFileSync(new URL('../.github/workflows/restore-drill.yml', import.meta.url), 'utf8');
    assert.match(yml, /node scripts\/backup-restore\.mjs/);
    assert.equal(/upload-artifact/.test(yml), false);
  });
});
