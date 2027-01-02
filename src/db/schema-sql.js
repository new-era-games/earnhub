// GENERATED FILE — do not edit. Source: src/db/schema.sql
// Regenerate with: node scripts/build-schema.mjs
export const SCHEMA_SQL = `-- EarnHub schema, migration 001.
-- Money is stored only as integer minor units (cents) in ledger_entries.
-- There is deliberately NO balance column anywhere: a user's balance is always
-- derived from the append-only ledger (SUM(amount_cents)).

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id                   TEXT PRIMARY KEY,
  email                TEXT NOT NULL UNIQUE,
  password_hash        TEXT NOT NULL,
  display_name         TEXT NOT NULL,
  country              TEXT,
  role                 TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  referral_code        TEXT NOT NULL UNIQUE,
  referred_by          TEXT REFERENCES users(id) ON DELETE SET NULL,
  referral_rewarded_at TEXT,
  signup_ip            TEXT,
  risk_score           INTEGER NOT NULL DEFAULT 0,
  email_verified       INTEGER NOT NULL DEFAULT 0,
  google_sub           TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub);
CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);

CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  ip          TEXT,
  user_agent  TEXT,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS tasks (
  id           TEXT PRIMARY KEY,
  slug         TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL,
  description_ar TEXT,
  category     TEXT NOT NULL CHECK (category IN ('onboarding','microtask','survey','ad','offer')),
  reward_cents INTEGER NOT NULL CHECK (reward_cents >= 0),
  currency     TEXT NOT NULL DEFAULT 'USD',
  verification TEXT NOT NULL CHECK (verification IN ('server','provider')),
  provider     TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  sort_order   INTEGER NOT NULL DEFAULT 100,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_completions (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id         TEXT NOT NULL REFERENCES tasks(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  reward_cents    INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('verified','reversed')),
  created_at      TEXT NOT NULL,
  UNIQUE (user_id, task_id)
);
CREATE INDEX IF NOT EXISTS idx_completions_user ON task_completions(user_id);

CREATE TABLE IF NOT EXISTS offers (
  id               TEXT PRIMARY KEY,
  slug             TEXT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  description      TEXT NOT NULL,
  provider         TEXT NOT NULL,
  payout_cents     INTEGER NOT NULL CHECK (payout_cents >= 0),
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused')),
  requires_provider INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_events (
  id                TEXT PRIMARY KEY,
  provider          TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  signature_valid   INTEGER NOT NULL,
  payload           TEXT NOT NULL,
  received_at       TEXT NOT NULL,
  processed         INTEGER NOT NULL DEFAULT 0,
  note              TEXT,
  UNIQUE (provider, provider_event_id)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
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
);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger_entries(user_id, created_at DESC);

-- The ledger is append-only: rows can never be edited or deleted.
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_update
BEFORE UPDATE ON ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'ledger_entries is append-only: updates are not allowed');
END;

CREATE TRIGGER IF NOT EXISTS ledger_entries_no_delete
BEFORE DELETE ON ledger_entries
BEGIN
  SELECT RAISE(ABORT, 'ledger_entries is append-only: deletes are not allowed');
END;

-- A debit can never take a balance below zero, enforced in the database itself.
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_overdraft
BEFORE INSERT ON ledger_entries
WHEN NEW.amount_cents < 0
BEGIN
  SELECT RAISE(ABORT, 'insufficient_funds')
  WHERE (SELECT COALESCE(SUM(amount_cents), 0) FROM ledger_entries WHERE user_id = NEW.user_id)
        + NEW.amount_cents < 0;
END;

-- Provider revenue as the provider reports it. Nothing is inferred: a row is
-- either a confirmed postback amount or a pending one awaiting reconciliation.
-- Every signed callback URL we have seen, keyed by its hash. Used to spot a
-- replayed callback and to count how often a provider retried a delivery.
CREATE TABLE IF NOT EXISTS provider_callback_replays (
  provider      TEXT NOT NULL,
  hash          TEXT NOT NULL,
  event_key     TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (provider, hash)
);

CREATE TABLE IF NOT EXISTS provider_revenue (
  id            TEXT PRIMARY KEY,
  provider      TEXT NOT NULL,
  event_id      TEXT NOT NULL,
  gross_cents   INTEGER NOT NULL CHECK (gross_cents >= 0),
  currency      TEXT NOT NULL DEFAULT 'USD',
  status        TEXT NOT NULL CHECK (status IN ('pending','confirmed','reversed')),
  fee_cents     INTEGER NOT NULL DEFAULT 0,
  note          TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (provider, event_id)
);

CREATE TABLE IF NOT EXISTS withdrawal_requests (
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
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawal_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawal_requests(status);
-- Proof of a manual payout. A row here is a record of money that moved outside
-- the platform; it never triggers a payment and never moves a balance.
CREATE TABLE IF NOT EXISTS withdrawal_payments (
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
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawal_payments_one_per_request
  ON withdrawal_payments(withdrawal_id);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id            TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL,
  action        TEXT NOT NULL,
  target_type   TEXT,
  target_id     TEXT,
  details       TEXT,
  ip            TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS activity_log (
  id         TEXT PRIMARY KEY,
  user_id    TEXT,
  kind       TEXT NOT NULL,
  severity   TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warn','high')),
  details    TEXT,
  ip         TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);

-- Migration 002: email verification and password recovery.
-- Tokens are stored as SHA-256 hashes; raw tokens never touch the database.
CREATE TABLE IF NOT EXISTS email_verifications (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_verifications_user ON email_verifications(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

-- User platform: notifications, support tickets, per-user settings.
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id          TEXT PRIMARY KEY,
  reference   TEXT NOT NULL UNIQUE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,
  subject     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','awaiting_user','resolved','closed')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_messages (
  id          TEXT PRIMARY KEY,
  ticket_id   TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_role TEXT NOT NULL CHECK (author_role IN ('user','admin','system')),
  author_id   TEXT,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, created_at);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id             TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  language            TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','ar')),
  email_notifications INTEGER NOT NULL DEFAULT 1,
  marketing_consent   INTEGER NOT NULL DEFAULT 0,
  updated_at          TEXT NOT NULL
);

-- Terms and policies: every document has versions per language; a user's
-- acceptance of a version is recorded once and can never be edited or deleted.
CREATE TABLE IF NOT EXISTS policy_versions (
  id           TEXT PRIMARY KEY,
  doc_key      TEXT NOT NULL,
  version      INTEGER NOT NULL,
  lang         TEXT NOT NULL CHECK (lang IN ('en','ar')),
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  summary      TEXT,
  effective_at TEXT NOT NULL,
  published    INTEGER NOT NULL DEFAULT 0,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE (doc_key, version, lang)
);
CREATE INDEX IF NOT EXISTS idx_policy_versions_doc ON policy_versions(doc_key, version DESC);

CREATE TABLE IF NOT EXISTS policy_acceptances (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_key      TEXT NOT NULL,
  version      INTEGER NOT NULL,
  accepted_at  TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  UNIQUE (user_id, doc_key, version)
);
CREATE INDEX IF NOT EXISTS idx_policy_acceptances_user ON policy_acceptances(user_id, doc_key);

-- Documents that still need a lawyer or an owner decision before launch.
CREATE TABLE IF NOT EXISTS policy_review_items (
  id         TEXT PRIMARY KEY,
  doc_key    TEXT NOT NULL,
  version    INTEGER,
  note       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at TEXT NOT NULL
);
`;
