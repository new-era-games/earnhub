#!/usr/bin/env node
// Full restore drill: private storage -> verify -> decrypt -> isolated D1 ->
// compare every table, row counts and ledger totals -> clean up.
//
//   BACKUP_REPO=owner/private-repo BACKUP_GITHUB_TOKEN=... \
//   CLOUDFLARE_ACCOUNT_ID=... BACKUP_CLOUDFLARE_API_TOKEN=... BACKUP_ENCRYPTION_KEY=... \
//   node scripts/backup-restore.mjs [--file <key>]
//
// It never writes to the production database and always deletes the isolated
// database and every temporary file it created.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyFromEnv, decryptBuffer, sha256 } from '../src/backup/crypto.js';
import { checkManifest, summariseDump } from '../src/backup/manifest.js';
import { getStorage } from '../src/backup/storage/index.js';
import { splitStatements } from '../src/db/sql-split.js';
import { loadBackupConfig } from '../src/backup/config.js';

let CONFIG; let ACCOUNT; let TOKEN; let PROD_DB;
const API = 'https://api.cloudflare.com/client/v4';
const TABLES = ['activity_log', 'admin_audit_log', 'email_verifications', 'ledger_entries', 'offers',
  'password_resets', 'provider_events', 'rate_limits', 'schema_migrations', 'sessions',
  'task_completions', 'tasks', 'users', 'withdrawal_requests'];

const args = process.argv.slice(2);
const fileArg = args.indexOf('--file');
const wanted = fileArg === -1 ? null : args[fileArg + 1];

async function cf(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) throw new Error(`Cloudflare API ${path} failed: ${res.status} ${JSON.stringify(body.errors || body)}`);
  return body;
}

const query = (dbId, sql) => cf(`/accounts/${ACCOUNT}/d1/database/${dbId}/query`, {
  method: 'POST', body: JSON.stringify({ sql }),
});

async function main() {
  CONFIG = loadBackupConfig(process.env);
  ACCOUNT = CONFIG.accountId;
  TOKEN = CONFIG.apiToken;
  PROD_DB = CONFIG.databaseId;
  const key = keyFromEnv(CONFIG.encryptionKey);
  const storage = getStorage({ ...process.env, BACKUP_CLOUDFLARE_API_TOKEN: CONFIG.apiToken, BACKUP_KV_NAMESPACE_ID: CONFIG.kvNamespaceId, BACKUP_GITHUB_TOKEN: CONFIG.storageToken, BACKUP_REPO: CONFIG.repo });
  const workDir = mkdtempSync(join(tmpdir(), 'earnhub-restore-'));
  let testDb = null;

  try {
    const stored = await storage.list();
    const candidates = stored.filter((f) => f.key.endsWith('.sql.enc')).map((f) => f.key).sort().reverse();
    const target = wanted || candidates[0];
    if (!target) throw new Error('No backups found in storage');

    const blob = await storage.get(target);
    const manifest = JSON.parse((await storage.get(`${target}.json`)).toString('utf8'));
    const plaintext = decryptBuffer(key, blob);
    const check = checkManifest(manifest, { plaintext, ciphertext: blob, key });
    if (!check.ok) throw new Error(`Backup verification failed: ${check.problems.join(', ')}`);
    const { tables, rowCounts } = summariseDump(plaintext.toString('utf8'));

    const sqlPath = join(workDir, 'restore.sql');
    writeFileSync(sqlPath, plaintext, { mode: 0o600 });

    const created = await cf(`/accounts/${ACCOUNT}/d1/database`, {
      method: 'POST', body: JSON.stringify({ name: `earnhub-restore-test-${Date.now()}` }),
    });
    testDb = created.result.uuid;

    const statements = splitStatements(plaintext.toString('utf8'))
      .filter((s) => s.trim() && !/^PRAGMA/i.test(s.trim()));
    for (const statement of statements) {
      await query(testDb, statement);
    }

    const comparison = [];
    let mismatches = 0;
    for (const table of TABLES) {
      const restored = await query(testDb, `SELECT count(*) AS n FROM ${table}`);
      const production = await query(PROD_DB, `SELECT count(*) AS n FROM ${table}`);
      const a = Number(restored.result?.[0]?.results?.[0]?.n ?? -1);
      const b = Number(production.result?.[0]?.results?.[0]?.n ?? -1);
      if (a !== b) mismatches += 1;
      comparison.push({ table, restored: a, production: b, match: a === b });
    }
    const ledgerRestored = await query(testDb, 'SELECT count(*) AS n, coalesce(sum(amount_cents),0) AS total FROM ledger_entries');
    const ledgerProd = await query(PROD_DB, 'SELECT count(*) AS n, coalesce(sum(amount_cents),0) AS total FROM ledger_entries');
    const lr = ledgerRestored.result?.[0]?.results?.[0];
    const lp = ledgerProd.result?.[0]?.results?.[0];
    const ledgerMatch = Number(lr.n) === Number(lp.n) && Number(lr.total) === Number(lp.total);
    if (!ledgerMatch) mismatches += 1;

    console.log(JSON.stringify({
      storage: storage.describe(),
      backup: target,
      keyFingerprint: manifest.keyFingerprint,
      manifestMatches: true,
      plaintextSha256: sha256(plaintext),
      tablesInDump: tables.length,
      statementsExecuted: statements.length,
      isolatedDatabase: testDb,
      comparison,
      ledger: { restored: lr, production: lp, match: ledgerMatch },
      allTablesMatch: mismatches === 0,
      rowCounts,
    }, null, 2));

    if (mismatches !== 0) process.exitCode = 2;
  } finally {
    if (testDb) {
      await cf(`/accounts/${ACCOUNT}/d1/database/${testDb}`, { method: 'DELETE' }).catch((err) => {
        console.error(`warning: could not delete the isolated database ${testDb}: ${err.message}`);
      });
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`restore drill failed: ${err.message}`);
  process.exit(1);
});
