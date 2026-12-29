import { SCHEMA_SQL } from './schema-sql.js';

// The schema is embedded (generated from schema.sql by scripts/build-schema.mjs)
// so migrations run identically on Node and on Cloudflare D1.
// The embedded schema is the full, idempotent DDL (CREATE TABLE IF NOT EXISTS),
// so a fresh database and an existing one both converge to the same shape.
export const MIGRATIONS = [
  { version: 1, name: 'initial_schema', sql: SCHEMA_SQL },
  { version: 2, name: 'email_verification_and_password_reset', sql: 'SELECT 1' },
  // Version 2 shipped as a no-op, so databases created before the email tables
  // were added to SCHEMA_SQL never got them. Re-running the full idempotent
  // DDL converges every existing database to the current shape.
  { version: 3, name: 'converge_schema', sql: SCHEMA_SQL },
  { version: 4, name: 'withdrawal_states_and_payment_records', up: migrateWithdrawalStates },
];

// Version 4 rebuilds withdrawal_requests with the requested/approved/rejected/paid
// states and adds the proof-of-payment table. SQLite cannot alter a CHECK
// constraint in place, so the table is rebuilt and its rows are carried over.
async function migrateWithdrawalStates(db) {
  const row = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'withdrawal_requests'");
  if (row && String(row.sql).includes("'pending_review'")) {
    await db.exec(`CREATE TABLE withdrawal_requests_v4 (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
      method        TEXT NOT NULL,
      destination   TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN (
                      'requested','approved','rejected','paid','cancelled')),
      hold_entry_id TEXT,
      decision_by   TEXT,
      decision_at   TEXT,
      decision_note TEXT,
      created_at    TEXT NOT NULL
    )`);
    await db.exec(`INSERT INTO withdrawal_requests_v4
      (id, user_id, amount_cents, method, destination, status, hold_entry_id, decision_by, decision_at, decision_note, created_at)
      SELECT id, user_id, amount_cents, method, destination,
        CASE status WHEN 'pending_review' THEN 'requested'
                    WHEN 'approved_pending_payout' THEN 'approved'
                    ELSE status END,
        hold_entry_id, decision_by, decision_at, decision_note, created_at
      FROM withdrawal_requests`);
    await db.exec('DROP TABLE withdrawal_requests');
    await db.exec('ALTER TABLE withdrawal_requests_v4 RENAME TO withdrawal_requests');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawal_requests(user_id, created_at DESC)');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawal_requests(status)');
  }
  await db.exec(`CREATE TABLE IF NOT EXISTS withdrawal_payments (
    id              TEXT PRIMARY KEY,
    withdrawal_id   TEXT NOT NULL REFERENCES withdrawal_requests(id) ON DELETE CASCADE,
    amount_cents    INTEGER NOT NULL CHECK (amount_cents > 0),
    method          TEXT NOT NULL,
    provider_ref    TEXT NOT NULL,
    proof_type      TEXT,
    proof_ref       TEXT,
    note            TEXT,
    recorded_by     TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    paid_at         TEXT NOT NULL,
    created_at      TEXT NOT NULL
  )`);
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawal_payments_one_per_request
    ON withdrawal_payments(withdrawal_id)`);
}

export async function migrate(db, log = () => {}) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`);
  const applied = new Set((await db.all('SELECT version FROM schema_migrations')).map((r) => Number(r.version)));
  const ran = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    if (typeof migration.up === 'function') {
      await migration.up(db);
    } else {
      await db.exec(migration.sql);
    }
    await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [
      migration.version,
      new Date().toISOString(),
    ]);
    ran.push(migration.version);
    log(`applied migration ${migration.version} (${migration.name})`);
  }
  return ran;
}
