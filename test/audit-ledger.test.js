import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SqliteDriver } from '../src/db/sqlite-driver.js';
import { migrate } from '../src/db/migrate.js';

function audit(dbPath) {
  try {
    const out = execFileSync('node', ['scripts/audit-ledger.mjs', '--db', dbPath], { encoding: 'utf8' });
    return { code: 0, report: JSON.parse(out) };
  } catch (err) {
    return { code: err.status ?? 1, report: JSON.parse(err.stdout) };
  }
}

describe('ledger audit', () => {
  it('passes on a clean database', () => {
    const out = execFileSync('node', ['scripts/audit-ledger.mjs', '--seed'], { encoding: 'utf8' });
    const report = JSON.parse(out);
    assert.equal(report.passed, true);
    assert.equal(report.checks.length, 7);
  });

  it('the database itself refuses a duplicated idempotency key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'earnhub-audit-'));
    const path = join(dir, 'db.sqlite');
    const driver = new SqliteDriver(path);
    await migrate(driver);
    driver.close?.();

    const db = new DatabaseSync(path);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO users (id,email,password_hash,display_name,role,status,referral_code,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run('usr_a', 'a@test.local', 'x', 'A', 'user', 'active', 'CODE1', now, now);
    const insert = db.prepare(`INSERT INTO ledger_entries (id,user_id,kind,amount_cents,ref_type,ref_id,idempotency_key,memo,created_by,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    insert.run('l1', 'usr_a', 'offer_reward', 100, 'provider_conversion', 'tx1', 'same-key', 'm', 'test', now);
    // The storage layer is the first guard: the same key cannot be written twice.
    assert.throws(
      () => insert.run('l2', 'usr_a', 'offer_reward', 100, 'provider_conversion', 'tx1', 'same-key', 'm', 'test', now),
      /UNIQUE constraint failed: ledger_entries.idempotency_key/,
    );
    // And a double credit with two different keys is what the audit is for.
    insert.run('l3', 'usr_a', 'offer_reward', 100, 'provider_conversion', 'tx1', 'another-key', 'm', 'test', now);
    db.close();

    const { code, report } = audit(path);
    assert.equal(code, 1);
    assert.equal(report.passed, false);
    const failed = report.checks.filter((c) => !c.ok).map((c) => c.name);
    assert.ok(failed.some((n) => /credited twice/.test(n)), failed.join(', '));
  });

  it('catches a withdrawal with no hold entry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'earnhub-audit2-'));
    const path = join(dir, 'db.sqlite');
    const driver = new SqliteDriver(path);
    await migrate(driver);
    driver.close?.();
    const db = new DatabaseSync(path);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO users (id,email,password_hash,display_name,role,status,referral_code,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run('usr_b', 'b@test.local', 'x', 'B', 'user', 'active', 'CODE2', now, now);
    db.prepare(`INSERT INTO withdrawal_requests (id,user_id,amount_cents,method,destination,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?)`).run('w1', 'usr_b', 700, 'eg_instapay', '01000000000', 'requested', now, now);
    db.close();

    const { code, report } = audit(path);
    assert.equal(code, 1);
    const failed = report.checks.filter((c) => !c.ok).map((c) => c.name);
    assert.ok(failed.some((n) => /hold entry/.test(n)), failed.join(', '));
  });
});
