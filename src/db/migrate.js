import { SCHEMA_SQL } from './schema-sql.js';

// The schema is embedded (generated from schema.sql by scripts/build-schema.mjs)
// so migrations run identically on Node and on Cloudflare D1.
// The embedded schema is the full, idempotent DDL (CREATE TABLE IF NOT EXISTS),
// so a fresh database and an existing one both converge to the same shape.
async function migrateWithdrawalSchedule(db) {
  // D1 and node:sqlite differ in how they expose PRAGMA results, so the safe
  // check is to try the ALTER and ignore "duplicate column".
  for (const [column, type] of [['due_at', 'TEXT'], ['sequence', 'INTEGER'], ['updated_at', 'TEXT']]) {
    try {
      await db.exec(`ALTER TABLE withdrawal_requests ADD COLUMN ${column} ${type}`);
    } catch (err) {
      if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
    }
  }
}

async function migrateMoneyStates(db) {
  const add = async (sql) => {
    try { await db.exec(sql); } catch (err) {
      if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
    }
  };
  await add('ALTER TABLE ledger_entries ADD COLUMN revenue_id TEXT');
  await db.exec(`CREATE TABLE IF NOT EXISTS provider_settlements (
    id              TEXT PRIMARY KEY,
    provider        TEXT NOT NULL,
    period_start    TEXT,
    period_end      TEXT,
    amount_cents    INTEGER NOT NULL CHECK (amount_cents > 0),
    received_at     TEXT NOT NULL,
    reference       TEXT NOT NULL,
    source          TEXT NOT NULL,
    note            TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    created_by      TEXT NOT NULL,
    created_at      TEXT NOT NULL
  )`);
  await db.exec(`CREATE TABLE IF NOT EXISTS provider_claims (
    id             TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider       TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    amount_cents   INTEGER NOT NULL CHECK (amount_cents > 0),
    kind           TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
    note           TEXT,
    created_at     TEXT NOT NULL,
    UNIQUE (provider, transaction_id, kind)
  )`);
  await db.exec(`CREATE TABLE IF NOT EXISTS platform_reserve_movements (
    id           TEXT PRIMARY KEY,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    direction    TEXT NOT NULL CHECK (direction IN ('in','out')),
    reason       TEXT NOT NULL,
    ref          TEXT,
    created_by   TEXT NOT NULL,
    created_at   TEXT NOT NULL
  )`);
}

export 
/**
 * Withdrawal methods, with a three-state model per method.
 *
 *   disabled   not offered at all
 *   untested   configured but never proven with a real send and receive
 *   live       proven; only an admin can move a method here
 *
 * Nothing is live by default, and a method cannot reach live without a recorded
 * test reference: the rule is "no method is shown as available before a real
 * transfer has been tested".
 */
async function migrateWithdrawalMethods(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS withdrawal_methods (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    kind TEXT NOT NULL,
    countries TEXT NOT NULL DEFAULT '*',
    currency TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'disabled',
    requires_network INTEGER NOT NULL DEFAULT 0,
    networks TEXT,
    fee_flat_cents INTEGER,
    fee_percent_bp INTEGER,
    min_cents INTEGER,
    max_cents INTEGER,
    eta_days_min INTEGER,
    eta_days_max INTEGER,
    instructions TEXT,
    last_test_reference TEXT,
    last_tested_at TEXT,
    state_reason TEXT,
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  await db.exec(`CREATE TABLE IF NOT EXISTS withdrawal_method_events (
    id TEXT PRIMARY KEY,
    method_id TEXT NOT NULL,
    action TEXT NOT NULL,
    from_state TEXT,
    to_state TEXT,
    detail TEXT,
    actor_id TEXT,
    created_at TEXT NOT NULL
  )`);
  const at = new Date().toISOString();
  const defaults = [
    ['eg_vodafone_cash', 'Vodafone Cash', 'mobile_wallet', 'EG', 'EGP', 0, null],
    ['eg_instapay', 'InstaPay', 'instant_payment', 'EG', 'EGP', 0, null],
    ['eg_instapay_bank', 'InstaPay to a local bank account', 'bank_transfer', 'EG', 'EGP', 0, null],
    ['usdt_bybit', 'USDT via Bybit', 'crypto', '*', 'USDT', 1, 'TRC20,ERC20'],
    ['usdt_faucetpay', 'USDT via FaucetPay', 'crypto', '*', 'USDT', 1, 'FAUCETPAY'],
    ['usdt_binance', 'USDT via Binance', 'crypto', '*', 'USDT', 1, 'TRC20,ERC20,BEP20'],
  ];
  for (const [id, label, kind, countries, currency, requiresNetwork, networks] of defaults) {
    await db.run(
      `INSERT INTO withdrawal_methods
         (id, label, kind, countries, currency, state, requires_network, networks, updated_at, created_at)
       VALUES (?,?,?,?,?,'disabled',?,?,?,?)
       ON CONFLICT (id) DO NOTHING`,
      [id, label, kind, countries, currency, requiresNetwork, networks, at, at],
    );
  }
}

/**
 * Network and method guards.
 *
 * ERC20 and BEP20 share one address shape, so an 0x address alone cannot say
 * which chain it belongs to. A crypto withdrawal therefore stores the network
 * the user explicitly confirmed, and a payout is refused when the network being
 * paid does not match it: a wrong-network send cannot be undone.
 *
 * `live_blocked_reason` marks a method that must stay untested until an outside
 * party confirms the route exists (InstaPay to a local bank account).
 */
async function migrateNetworkGuards(db) {
  const add = async (sql) => {
    try { await db.exec(sql); } catch (err) {
      if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
    }
  };
  await add('ALTER TABLE withdrawal_requests ADD COLUMN network TEXT');
  await add('ALTER TABLE withdrawal_requests ADD COLUMN network_confirmed INTEGER NOT NULL DEFAULT 0');
  await add('ALTER TABLE withdrawal_requests ADD COLUMN network_confirmed_at TEXT');
  await add('ALTER TABLE withdrawal_methods ADD COLUMN live_blocked_reason TEXT');
  await db.run(
    `UPDATE withdrawal_methods SET live_blocked_reason = ?
      WHERE id = 'eg_instapay_bank' AND live_blocked_reason IS NULL`,
    ['Waiting for InstaPay to confirm that the bank-transfer route is supported'],
  );
}

/**
 * Platform withdrawal fee and the display-only exchange rate.
 *
 * The fee is a setting, not a constant: an admin changes it and the next
 * request uses the new number. The rate is only for showing an estimate in the
 * user's currency; no live FX source is called anywhere.
 */
async function migrateFeeAndFx(db) {
  const add = async (sql) => {
    try { await db.exec(sql); } catch (err) {
      if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
    }
  };
  await add('ALTER TABLE withdrawal_requests ADD COLUMN fee_cents INTEGER NOT NULL DEFAULT 0');
  await add('ALTER TABLE withdrawal_requests ADD COLUMN net_cents INTEGER');
  await add('ALTER TABLE withdrawal_requests ADD COLUMN fx_rate TEXT');
  await add('ALTER TABLE withdrawal_requests ADD COLUMN fx_rate_at TEXT');
  await add('ALTER TABLE withdrawal_requests ADD COLUMN fx_estimate_cents INTEGER');
  await db.exec(`CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  )`);
  const at = new Date().toISOString();
  for (const [key, value] of [['withdrawal_fee_bp', '300'], ['fx_egp_per_usd', null]]) {
    await db.run('INSERT INTO platform_settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT (key) DO NOTHING',
      [key, value, at]);
  }
}

/**
 * Admin MFA: a TOTP secret per admin plus single-use recovery codes.
 *
 * Off until the admin enrols. Once enabled, a sensitive financial action needs a
 * valid code; a lost phone falls back to a recovery code, each usable once.
 */
async function migrateAdminMfa(db) {
  const add = async (sql) => {
    try { await db.exec(sql); } catch (err) {
      if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
    }
  };
  await add('ALTER TABLE users ADD COLUMN totp_secret TEXT');
  await add('ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0');
  await add('ALTER TABLE users ADD COLUMN totp_confirmed_at TEXT');
  await db.exec(`CREATE TABLE IF NOT EXISTS admin_recovery_codes (
    id        TEXT PRIMARY KEY,
    user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at   TEXT,
    created_at TEXT NOT NULL
  )`);
  await db.exec('CREATE INDEX IF NOT EXISTS idx_recovery_user ON admin_recovery_codes(user_id)');
}

/**
 * Version 15: five admin roles. The column is additive and nullable; an admin
 * created before this migration is a super admin, so nobody loses access.
 */
async function migrateAdminRoles(db) {
  const add = async (sql) => {
    try { await db.exec(sql); } catch (err) {
      if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
    }
  };
  await add('ALTER TABLE users ADD COLUMN admin_role TEXT');
  await db.exec("UPDATE users SET admin_role = 'super_admin' WHERE role = 'admin' AND (admin_role IS NULL OR admin_role = '')");
  await db.exec(`CREATE TABLE IF NOT EXISTS admin_role_events (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_role  TEXT,
    to_role    TEXT NOT NULL,
    actor_id   TEXT NOT NULL,
    note       TEXT,
    created_at TEXT NOT NULL
  )`);
  await db.exec('CREATE INDEX IF NOT EXISTS idx_admin_role_events_user ON admin_role_events(user_id, created_at DESC)');
}

/**
 * One open withdrawal per account, enforced by the database.
 *
 * The service checks for an open request before inserting one, but two
 * requests that arrive at the same moment both pass that check: a double
 * click or two tabs held two reservations at once in testing. A partial unique
 * index makes the rule true no matter how the requests interleave.
 */
async function migrateOneOpenWithdrawal(db) {
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_withdrawal
    ON withdrawal_requests(user_id) WHERE status = 'requested'`);
}

/**
 * Two indexes for the two lists a user and an operator load constantly.
 *
 * EXPLAIN QUERY PLAN showed the Earn screen scanning `tasks` and then sorting
 * in a temporary B-tree, and the withdrawals queue doing the same per status.
 * Neither is slow at today's size; both are the kind of query that becomes the
 * first slow one when there are rows.
 */
async function migrateListOrderIndexes(db) {
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_tasks_status_order
    ON tasks(status, sort_order, created_at)`);
  await db.exec(`CREATE INDEX IF NOT EXISTS idx_withdrawals_status_created
    ON withdrawal_requests(status, created_at DESC)`);
}

export const MIGRATIONS = [
  { version: 1, name: 'initial_schema', sql: SCHEMA_SQL },
  { version: 2, name: 'email_verification_and_password_reset', sql: 'SELECT 1' },
  // Version 2 shipped as a no-op, so databases created before the email tables
  // were added to SCHEMA_SQL never got them. Re-running the full idempotent
  // DDL converges every existing database to the current shape.
  { version: 3, name: 'converge_schema', sql: SCHEMA_SQL },
  { version: 4, name: 'withdrawal_states_and_payment_records', up: migrateWithdrawalStates },
  { version: 5, name: 'four_balance_buckets_and_provider_revenue', up: migrateBalances },
  { version: 6, name: 'provider_reversal_kind_and_callback_replays', up: migrateProviderReversalKind },
  // Version 7 adds the user-platform tables (notifications, support, settings).
  // The embedded schema is idempotent DDL, so running it again only creates
  // what is missing and never touches existing rows.
  { version: 7, name: 'user_platform_tables', sql: SCHEMA_SQL },
  // Version 8 adds the terms and policies tables (versions, acceptances,
  // review items). Idempotent DDL: only what is missing gets created.
  { version: 8, name: 'policy_versions_and_acceptances', up: migratePolicies },
  // Version 9: the payout schedule lives on the request (first 40 days, then 10).
  { version: 9, name: 'withdrawal_payout_schedule', up: migrateWithdrawalSchedule },
  // Version 10: the five money states, provider settlements, claims and reserve.
  { version: 10, name: 'money_states_and_settlements', up: migrateMoneyStates },
  { version: 11, name: 'withdrawal_methods', up: migrateWithdrawalMethods },
  { version: 12, name: 'network_and_method_guards', up: migrateNetworkGuards },
  { version: 13, name: 'withdrawal_fee_and_fx', up: migrateFeeAndFx },
  { version: 14, name: 'admin_mfa', up: migrateAdminMfa },
  { version: 15, name: 'admin_roles', up: migrateAdminRoles },
  { version: 16, name: 'one_open_withdrawal_per_user', up: migrateOneOpenWithdrawal },
  { version: 17, name: 'list_order_indexes', up: migrateListOrderIndexes },
  { version: 18, name: 'policy_acceptance_language', up: migrateAcceptanceLanguage },
  { version: 19, name: 'withdrawal_fx_provenance', up: migrateWithdrawalFxProvenance },
  { version: 20, name: 'manual_payout_methods', up: migrateManualPayoutMethods },
  { version: 21, name: 'payout_eta_defaults', up: migratePayoutEtaDefaults },
  { version: 22, name: 'payout_eta_floor', up: migratePayoutEtaFloor },
];

/**
 * A manual transfer always takes at least a review, so "0 days" is not an
 * answer the screen can show. Methods still sitting at 0 get a real estimate.
 */
async function migratePayoutEtaFloor(db) {
  const ETA = {
    eg_instapay: [1, 2],
    eg_instapay_bank: [1, 3],
    eg_vodafone_cash: [1, 2],
    usdt_binance: [1, 3],
    usdt_bybit: [1, 3],
    usdt_faucetpay: [1, 3],
  };
  for (const [id, [min, max]] of Object.entries(ETA)) {
    await db.run(
      'UPDATE withdrawal_methods SET eta_days_min = ?, eta_days_max = ? WHERE id = ? AND (eta_days_min IS NULL OR eta_days_min = 0)',
      [min, max, id],
    );
  }
}

/**
 * How long each manual transfer is expected to take. The user is shown this
 * before confirming, so it cannot be left blank: a withdrawal screen with no
 * arrival time invites a promise the platform has not made. These are estimates
 * for a person sending the transfer by hand, and an admin can change them.
 */
async function migratePayoutEtaDefaults(db) {
  const ETA = {
    eg_instapay: [1, 2],
    eg_instapay_bank: [1, 3],
    eg_vodafone_cash: [1, 2],
    usdt_binance: [1, 3],
    usdt_bybit: [1, 3],
    usdt_faucetpay: [1, 3],
  };
  for (const [id, [min, max]] of Object.entries(ETA)) {
    await db.run(
      // A stored 0 means "not decided yet", not "same day": a manual transfer
      // always takes at least a review. Anything an admin set above zero stays.
      'UPDATE withdrawal_methods SET eta_days_min = ?, eta_days_max = ? WHERE id = ? AND (eta_days_min IS NULL OR eta_days_min = 0)',
      [min, max, id],
    );
  }
}

/**
 * Every payout method is manual in this phase: a person reviews the request,
 * sends the transfer from the platform's own account, and records the reference
 * and the proof. The column exists so the interface can say so, and so an
 * automated method can be added later without changing what a row means.
 */
async function migrateManualPayoutMethods(db) {
  try {
    await db.exec("ALTER TABLE withdrawal_methods ADD COLUMN payout_mode TEXT NOT NULL DEFAULT 'manual'");
  } catch (err) {
    if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
  }
}

/**
 * The rate a withdrawal was priced at has to be pinned to the request, with the
 * source it came from and the moment it was fetched. The platform setting only
 * ever holds the current number, so without this a request made today cannot be
 * explained once the daily refresh has moved the rate.
 */
async function migrateWithdrawalFxProvenance(db) {
  const add = async (sql) => {
    try { await db.exec(sql); } catch (err) {
      if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
    }
  };
  await add('ALTER TABLE withdrawal_requests ADD COLUMN fx_source TEXT');
  await add('ALTER TABLE withdrawal_requests ADD COLUMN fx_fetched_at TEXT');
}

// The acceptance record is evidence. The version, the time, the address and the
// agent were already kept; the language the person actually read was not, and a
// bilingual policy needs it to show which text was on screen.
async function migrateAcceptanceLanguage(db) {
  const cols = await db.all("PRAGMA table_info('policy_acceptances')");
  if (!cols.some((c) => c.name === 'lang')) {
    await db.exec("ALTER TABLE policy_acceptances ADD COLUMN lang TEXT");
  }
}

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

// Version 5 widens the ledger kind set (pending / reserved / paid buckets) and
// adds provider_revenue. SQLite cannot change a CHECK constraint in place, so
// the table is rebuilt and every existing entry is carried over untouched.
async function migrateBalances(db) {
  const row = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ledger_entries'");
  if (row && !String(row.sql).includes("'reward_pending'")) {
    await db.exec(`CREATE TABLE ledger_entries_v5 (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind            TEXT NOT NULL CHECK (kind IN (
                        'task_reward','offer_reward','survey_reward','ad_reward',
                        'referral_reward','admin_adjustment','withdrawal_hold','withdrawal_reversal',
                        'reward_pending','reward_release','reward_released',
                        'withdrawal_reserved','withdrawal_reserved_release',
                        'payout_paid','payout_settled')),
      amount_cents    INTEGER NOT NULL CHECK (amount_cents <> 0),
      currency        TEXT NOT NULL DEFAULT 'USD',
      ref_type        TEXT,
      ref_id          TEXT,
      idempotency_key TEXT NOT NULL UNIQUE,
      memo            TEXT,
      created_by      TEXT NOT NULL DEFAULT 'system',
      created_at      TEXT NOT NULL
    )`);
    await db.exec(`INSERT INTO ledger_entries_v5
      (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
      SELECT id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at
      FROM ledger_entries`);
    await db.exec('DROP TABLE ledger_entries');
    await db.exec('ALTER TABLE ledger_entries_v5 RENAME TO ledger_entries');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger_entries(user_id, created_at DESC)');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_ledger_kind ON ledger_entries(kind)');
    await db.exec(`CREATE TRIGGER IF NOT EXISTS ledger_entries_no_update BEFORE UPDATE ON ledger_entries
      BEGIN SELECT RAISE(ABORT, 'ledger_entries is append-only: updates are not allowed'); END`);
    await db.exec(`CREATE TRIGGER IF NOT EXISTS ledger_entries_no_delete BEFORE DELETE ON ledger_entries
      BEGIN SELECT RAISE(ABORT, 'ledger_entries is append-only: deletes are not allowed'); END`);
    await db.exec(`CREATE TRIGGER IF NOT EXISTS ledger_entries_no_overdraft BEFORE INSERT ON ledger_entries
      WHEN NEW.amount_cents < 0
      BEGIN
        SELECT RAISE(ABORT, 'insufficient_funds')
        WHERE (SELECT COALESCE(SUM(amount_cents), 0) FROM ledger_entries WHERE user_id = NEW.user_id)
              + NEW.amount_cents < 0;
      END`);
  }
  await db.exec(`CREATE TABLE IF NOT EXISTS provider_revenue (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL,
    gross_cents INTEGER NOT NULL CHECK (gross_cents >= 0), currency TEXT NOT NULL DEFAULT 'USD',
    status TEXT NOT NULL CHECK (status IN ('pending','confirmed','reversed')),
    fee_cents INTEGER NOT NULL DEFAULT 0, note TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (provider, event_id))`);
}

// Version 6 adds the provider reversal kind to the ledger CHECK and creates the
// callback-replay table. SQLite cannot alter a CHECK constraint in place, so
// ledger_entries is rebuilt again and every row is carried over; the three
// append-only triggers are recreated immediately after.
async function migrateProviderReversalKind(db) {
  const row = await db.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ledger_entries'");
  if (row && !String(row.sql).includes("'reward_reversal'")) {
    await db.exec(`CREATE TABLE ledger_entries_v6 (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind            TEXT NOT NULL CHECK (kind IN (
                        'task_reward','offer_reward','survey_reward','ad_reward',
                        'referral_reward','admin_adjustment','withdrawal_hold','withdrawal_reversal',
                        'reward_pending','reward_release','reward_released','reward_reversal',
                        'withdrawal_reserved','withdrawal_reserved_release',
                        'payout_paid','payout_settled')),
      amount_cents    INTEGER NOT NULL CHECK (amount_cents <> 0),
      currency        TEXT NOT NULL DEFAULT 'USD',
      ref_type        TEXT,
      ref_id          TEXT,
      idempotency_key TEXT NOT NULL UNIQUE,
      memo            TEXT,
      created_by      TEXT NOT NULL DEFAULT 'system',
      created_at      TEXT NOT NULL
    )`);
    await db.exec(`INSERT INTO ledger_entries_v6
      (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
      SELECT id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at
      FROM ledger_entries`);
    await db.exec('DROP TABLE ledger_entries');
    await db.exec('ALTER TABLE ledger_entries_v6 RENAME TO ledger_entries');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger_entries(user_id, created_at DESC)');
    await db.exec('CREATE INDEX IF NOT EXISTS idx_ledger_kind ON ledger_entries(kind)');
    await db.exec(`CREATE TRIGGER IF NOT EXISTS ledger_entries_no_update BEFORE UPDATE ON ledger_entries
      BEGIN SELECT RAISE(ABORT, 'ledger_entries is append-only: updates are not allowed'); END`);
    await db.exec(`CREATE TRIGGER IF NOT EXISTS ledger_entries_no_delete BEFORE DELETE ON ledger_entries
      BEGIN SELECT RAISE(ABORT, 'ledger_entries is append-only: deletes are not allowed'); END`);
    await db.exec(`CREATE TRIGGER IF NOT EXISTS ledger_entries_no_overdraft BEFORE INSERT ON ledger_entries
      WHEN NEW.amount_cents < 0
      BEGIN
        SELECT RAISE(ABORT, 'insufficient_funds')
        WHERE (SELECT COALESCE(SUM(amount_cents), 0) FROM ledger_entries WHERE user_id = NEW.user_id)
              + NEW.amount_cents < 0;
      END`);
  }
  await db.exec(`CREATE TABLE IF NOT EXISTS provider_callback_replays (
    provider TEXT NOT NULL, hash TEXT NOT NULL, event_key TEXT NOT NULL,
    first_seen_at TEXT NOT NULL, PRIMARY KEY (provider, hash))`);
}

// Version 8 creates the policy tables and then makes acceptance records
// append-only at the database level, so no code path can rewrite history.
async function migratePolicies(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS policy_versions (
    id TEXT PRIMARY KEY, doc_key TEXT NOT NULL, version INTEGER NOT NULL,
    lang TEXT NOT NULL CHECK (lang IN ('en','ar')), title TEXT NOT NULL, body TEXT NOT NULL,
    summary TEXT, effective_at TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0,
    created_by TEXT, created_at TEXT NOT NULL, UNIQUE (doc_key, version, lang))`);
  await db.exec(`CREATE TABLE IF NOT EXISTS policy_acceptances (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    doc_key TEXT NOT NULL, version INTEGER NOT NULL, accepted_at TEXT NOT NULL,
    ip TEXT, user_agent TEXT, UNIQUE (user_id, doc_key, version))`);
  await db.exec(`CREATE TABLE IF NOT EXISTS policy_review_items (
    id TEXT PRIMARY KEY, doc_key TEXT NOT NULL, version INTEGER, note TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')), created_at TEXT NOT NULL)`);
  await db.exec('CREATE INDEX IF NOT EXISTS idx_policy_versions_doc ON policy_versions(doc_key, version DESC)');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_policy_acceptances_user ON policy_acceptances(user_id, doc_key)');
  await db.exec(`CREATE TRIGGER IF NOT EXISTS policy_acceptances_no_update BEFORE UPDATE ON policy_acceptances
    BEGIN SELECT RAISE(ABORT, 'policy_acceptances is append-only: updates are not allowed'); END`);
  await db.exec(`CREATE TRIGGER IF NOT EXISTS policy_acceptances_no_delete BEFORE DELETE ON policy_acceptances
    BEGIN SELECT RAISE(ABORT, 'policy_acceptances is append-only: deletes are not allowed'); END`);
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
