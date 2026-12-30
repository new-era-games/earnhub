import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { SqliteDriver } from '../src/db/sqlite-driver.js';
import { migrate, MIGRATIONS } from '../src/db/migrate.js';

describe('schema and migrations', () => {
  let db;
  before(async () => {
    db = new SqliteDriver(':memory:');
    await migrate(db);
  });

  it('is idempotent: running migrations twice changes nothing', async () => {
    const again = await migrate(db);
    assert.equal(again.length, 0);
    const rows = await db.all('SELECT * FROM schema_migrations');
    assert.equal(rows.length, MIGRATIONS.length);
    const versions = rows.map((r) => Number(r.version)).sort((a, b) => a - b);
    assert.deepEqual(versions, MIGRATIONS.map((m) => m.version).sort((a, b) => a - b));
  });

  it('has every required table', async () => {
    const names = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
    for (const table of ['users', 'sessions', 'tasks', 'task_completions', 'offers', 'provider_events',
      'ledger_entries', 'withdrawal_requests', 'admin_audit_log', 'activity_log', 'rate_limits',
      'email_verifications', 'password_resets', 'provider_revenue', 'provider_callback_replays',
      'notifications', 'support_tickets', 'support_messages', 'user_settings',
      'policy_versions', 'policy_acceptances', 'policy_review_items']) {
      assert.ok(names.includes(table), `missing table ${table}`);
    }
  });

  it('converges a database that was migrated before the email tables existed', async () => {
    const old = new SqliteDriver(':memory:');
    await migrate(old);
    // Simulate production: the email tables were never created and version 3
    // has not run yet.
    await old.exec('DROP TABLE email_verifications');
    await old.exec('DROP TABLE password_resets');
    await old.run('DELETE FROM schema_migrations WHERE version = 3');
    const before = (await old.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
    assert.equal(before.includes('email_verifications'), false);
    const ran = await migrate(old);
    assert.deepEqual(ran, [3]);
    const after = (await old.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
    assert.ok(after.includes('email_verifications'));
    assert.ok(after.includes('password_resets'));
  });

  it('rebuilds an old withdrawal table into the new states', async () => {
    const old = new SqliteDriver(':memory:');
    await migrate(old);
    await old.exec(`CREATE TABLE wd_old (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      method TEXT NOT NULL, destination TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','approved_pending_payout','rejected','cancelled')),
      hold_entry_id TEXT, decision_by TEXT, decision_at TEXT, decision_note TEXT, created_at TEXT NOT NULL)`);
    await old.exec('DROP TABLE withdrawal_requests');
    await old.exec('ALTER TABLE wd_old RENAME TO withdrawal_requests');
    await old.run(`INSERT INTO users (id, email, password_hash, display_name, referral_code, created_at, updated_at)
      VALUES ('u1','wd@test.local','x','W','WCODE1','2026-01-01','2026-01-01')`);
    await old.exec(`INSERT INTO withdrawal_requests VALUES ('wd1','u1',500,'bank','EG123','pending_review',NULL,NULL,NULL,NULL,'2026-01-01')`);
    await old.run('DELETE FROM schema_migrations WHERE version = 4');
    const ran = await migrate(old);
    assert.deepEqual(ran, [4]);
    const row = await old.get('SELECT status FROM withdrawal_requests WHERE id = ?', ['wd1']);
    assert.equal(row.status, 'requested');
    const tables = (await old.all("SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name);
    assert.ok(tables.includes('withdrawal_payments'));
  });

  it('enforces unique emails', async () => {
    await db.run(`INSERT INTO users (id, email, password_hash, display_name, referral_code, created_at, updated_at)
      VALUES ('u1', 'dup@test.local', 'x', 'A', 'CODE1', '2026-01-01', '2026-01-01')`);
    await assert.rejects(
      () => db.run(`INSERT INTO users (id, email, password_hash, display_name, referral_code, created_at, updated_at)
        VALUES ('u2', 'dup@test.local', 'x', 'B', 'CODE2', '2026-01-01', '2026-01-01')`),
      /UNIQUE/,
    );
  });

  it('enforces one completion per user per task', async () => {
    await db.run(`INSERT INTO tasks (id, slug, title, description, category, reward_cents, verification, created_at)
      VALUES ('t1', 'task-one', 'T', 'D', 'microtask', 10, 'server', '2026-01-01')`);
    await db.run(`INSERT INTO task_completions (id, user_id, task_id, idempotency_key, reward_cents, created_at)
      VALUES ('c1', 'u1', 't1', 'key-1', 10, '2026-01-01')`);
    await assert.rejects(
      () => db.run(`INSERT INTO task_completions (id, user_id, task_id, idempotency_key, reward_cents, created_at)
        VALUES ('c2', 'u1', 't1', 'key-2', 10, '2026-01-01')`),
      /UNIQUE/,
    );
  });

  it('enforces unique ledger idempotency keys', async () => {
    await db.run(`INSERT INTO ledger_entries (id, user_id, kind, amount_cents, idempotency_key, created_at)
      VALUES ('l1', 'u1', 'task_reward', 10, 'lk-1', '2026-01-01')`);
    await assert.rejects(
      () => db.run(`INSERT INTO ledger_entries (id, user_id, kind, amount_cents, idempotency_key, created_at)
        VALUES ('l2', 'u1', 'task_reward', 10, 'lk-1', '2026-01-01')`),
      /UNIQUE/,
    );
  });

  it('enforces unique provider event ids per provider', async () => {
    await db.run(`INSERT INTO provider_events (id, provider, provider_event_id, signature_valid, payload, received_at)
      VALUES ('p1', 'ads', 'evt-1', 1, '{}', '2026-01-01')`);
    await assert.rejects(
      () => db.run(`INSERT INTO provider_events (id, provider, provider_event_id, signature_valid, payload, received_at)
        VALUES ('p2', 'ads', 'evt-1', 1, '{}', '2026-01-01')`),
      /UNIQUE/,
    );
  });

  it('has the append-only and overdraft triggers installed', async () => {
    const triggers = (await db.all("SELECT name FROM sqlite_master WHERE type = 'trigger'")).map((r) => r.name);
    assert.ok(triggers.includes('ledger_entries_no_update'));
    assert.ok(triggers.includes('ledger_entries_no_delete'));
    assert.ok(triggers.includes('ledger_entries_no_overdraft'));
  });

  it('rejects an unknown ledger kind at the database level', async () => {
    await assert.rejects(
      () => db.run(`INSERT INTO ledger_entries (id, user_id, kind, amount_cents, idempotency_key, created_at)
        VALUES ('l3', 'u1', 'free_money', 10, 'lk-3', '2026-01-01')`),
      /CHECK/,
    );
  });
});
