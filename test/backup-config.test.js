import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  REQUIRED_SECRETS, REQUIRED_VARS, REQUIRED_NAMES, missingConfig, loadBackupConfig,
} from '../src/backup/config.js';

const full = {
  CLOUDFLARE_ACCOUNT_ID: 'account-id',
  BACKUP_KV_NAMESPACE_ID: 'kv-namespace-id',
  BACKUP_CLOUDFLARE_API_TOKEN: 'cf-token',
  BACKUP_ENCRYPTION_KEY: 'a2V5',
};

describe('backup configuration contract', () => {
  it('is exactly two secrets and two variables', () => {
    assert.deepEqual(REQUIRED_SECRETS, ['BACKUP_CLOUDFLARE_API_TOKEN', 'BACKUP_ENCRYPTION_KEY']);
    assert.deepEqual(REQUIRED_VARS, ['CLOUDFLARE_ACCOUNT_ID', 'BACKUP_KV_NAMESPACE_ID']);
    assert.equal(REQUIRED_NAMES.length, 4);
  });

  it('accepts a complete environment and maps every value', () => {
    const cfg = loadBackupConfig(full);
    assert.equal(cfg.accountId, 'account-id');
    assert.equal(cfg.kvNamespaceId, 'kv-namespace-id');
    assert.equal(cfg.apiToken, 'cf-token');
    assert.equal(cfg.encryptionKey, 'a2V5');
    assert.equal(cfg.storage, 'cloudflare-kv');
    assert.equal(cfg.retentionDays, 14);
    assert.equal(cfg.keepMin, 7);
  });

  it('lists every missing name at once and never a value', () => {
    const missing = missingConfig({});
    assert.deepEqual(missing.sort(), [...REQUIRED_NAMES].sort());
    assert.throws(() => loadBackupConfig({}), /Missing required configuration: .*BACKUP_ENCRYPTION_KEY/);
    try {
      loadBackupConfig({ BACKUP_CLOUDFLARE_API_TOKEN: 'secret-value-here' });
    } catch (err) {
      assert.equal(err.message.includes('secret-value-here'), false, 'an error must not echo a value');
    }
  });

  it('local storage needs the key and a directory, not the remote values', () => {
    const missing = missingConfig({ BACKUP_STORAGE: 'local', BACKUP_DIR: '/tmp/x', BACKUP_ENCRYPTION_KEY: 'k' });
    assert.deepEqual(missing, []);
  });

  it('the preflight script exits non-zero and prints names only', () => {
    let output = '';
    let failed = false;
    try {
      output = execFileSync(process.execPath, [new URL('../scripts/backup-preflight.mjs', import.meta.url).pathname],
        { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
      failed = true;
      output = `${err.stdout || ''}${err.stderr || ''}`;
    }
    assert.equal(failed, true, 'must fail when configuration is missing');
    for (const name of REQUIRED_NAMES) assert.ok(output.includes(name), `preflight should name ${name}`);
    assert.match(output, /Secrets and variables -> Actions/);
  });

  it('the preflight passes when all five are present', () => {
    const out = execFileSync(process.execPath, [new URL('../scripts/backup-preflight.mjs', import.meta.url).pathname],
      { env: { ...full, PATH: process.env.PATH }, encoding: 'utf8' });
    assert.match(out, /Backup configuration complete: 2 secrets, 2 variables/);
  });
});

describe('workflows use the same five names', () => {
  const files = ['backup.yml', 'restore-drill.yml'];
  for (const file of files) {
    it(`${file} maps three secrets and two variables, and nothing else`, () => {
      const yml = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
      const secrets = [...yml.matchAll(/\$\{\{\s*secrets\.([A-Z_]+)\s*\}\}/g)].map((m) => m[1]);
      const vars = [...yml.matchAll(/\$\{\{\s*vars\.([A-Z_]+)\s*\}\}/g)].map((m) => m[1]);
      assert.deepEqual([...new Set(secrets)].sort(), [...REQUIRED_SECRETS].sort());
      assert.equal(secrets.includes('BACKUP_GITHUB_TOKEN'), false, 'the GitHub token is gone from the contract');
      assert.deepEqual([...new Set(vars)].sort(), [...REQUIRED_VARS].sort());
      assert.equal(secrets.includes('CLOUDFLARE_ACCOUNT_ID'), false, 'the account id is a variable, not a secret');
      assert.equal(secrets.includes('BACKUP_KV_NAMESPACE_ID'), false, 'the namespace id is a variable, not a secret');
      assert.match(yml, /node scripts\/backup-preflight\.mjs/, 'must fail fast before doing any work');
      assert.equal(/upload-artifact/.test(yml), false);
    });
  }
});

describe('docs match the five names', () => {
  it('docs/BACKUPS.md documents the same two secrets and two variables', () => {
    const doc = readFileSync(new URL('../docs/BACKUPS.md', import.meta.url), 'utf8');
    for (const name of REQUIRED_NAMES) assert.ok(doc.includes(name), `BACKUPS.md must mention ${name}`);
    assert.match(doc, /Settings .* Secrets and variables .* Actions .* Secrets/);
    assert.match(doc, /Settings .* Secrets and variables .* Actions .* Variables/);
  });
});
