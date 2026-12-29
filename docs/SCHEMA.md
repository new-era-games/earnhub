# Database schema (migration 001)

SQLite-compatible DDL in `src/db/schema.sql`. Every table, index and trigger is created
idempotently; the migration runner records applied versions in `schema_migrations`.

## Money invariants

1. `ledger_entries.amount_cents` is an **integer** number of minor units (cents). Positive = credit,
   negative = debit. `CHECK (amount_cents <> 0)`.
2. `ledger_entries` is append-only: triggers `ledger_entries_no_update` and
   `ledger_entries_no_delete` raise `ABORT` on any UPDATE or DELETE.
3. `ledger_entries_no_overdraft` aborts an insert of a negative amount when
   `SUM(amount_cents) + new_amount < 0` for that user.
4. `ledger_entries.idempotency_key` is UNIQUE. Posting the same key twice is a no-op.
5. No table stores a balance. Balance is always `SELECT SUM(amount_cents) FROM ledger_entries
   WHERE user_id = ?`.

## Tables

### users
`id` (PK), `email` (UNIQUE), `password_hash` (scrypt), `display_name`, `country`, `role`
(`user`|`admin`), `status` (`active`|`suspended`), `referral_code` (UNIQUE), `referred_by` (FK
users), `referral_rewarded_at`, `signup_ip`, `risk_score`, `email_verified`, `created_at`,
`updated_at`.

### sessions
`id` (PK), `user_id` (FK), `token_hash` (UNIQUE, SHA-256 of the bearer token — raw tokens are never
stored), `ip`, `user_agent`, `created_at`, `expires_at`, `revoked_at`.

### tasks
`id` (PK), `slug` (UNIQUE), `title`, `description`, `category`
(`onboarding`|`microtask`|`survey`|`ad`|`offer`), `reward_cents`, `currency`,
`verification` (`server`|`provider`), `provider`, `status` (`active`|`paused`|`archived`),
`sort_order`, `created_at`.

### task_completions
`id` (PK), `user_id` (FK), `task_id` (FK), `idempotency_key` (UNIQUE), `reward_cents`, `status`
(`verified`|`reversed`), `created_at`, **UNIQUE (user_id, task_id)**.

### offers
`id` (PK), `slug` (UNIQUE), `title`, `description`, `provider`, `payout_cents`, `status`
(`draft`|`active`|`paused`), `requires_provider`, `created_at`.

### provider_events
`id` (PK), `provider`, `provider_event_id`, `signature_valid`, `payload`, `received_at`,
`processed`, `note`, **UNIQUE (provider, provider_event_id)**.

### ledger_entries
`id` (PK), `user_id` (FK), `kind` (`task_reward`|`offer_reward`|`survey_reward`|`ad_reward`|
`referral_reward`|`admin_adjustment`|`withdrawal_hold`|`withdrawal_reversal`), `amount_cents`,
`currency`, `ref_type`, `ref_id`, `idempotency_key` (UNIQUE), `memo`, `created_by`, `created_at`.

### withdrawal_requests
`id` (PK), `user_id` (FK), `amount_cents`, `method`, `destination`, `status`
(`pending_review`|`approved_pending_payout`|`rejected`|`cancelled`), `hold_entry_id`, `decision_by`,
`decision_at`, `decision_note`, `created_at`. There is deliberately **no `paid` status**: this build
cannot execute a payout.

### admin_audit_log
`id` (PK), `admin_user_id`, `action`, `target_type`, `target_id`, `details` (JSON), `ip`,
`created_at`. Written by every admin mutation.

### activity_log
`id` (PK), `user_id`, `kind`, `severity` (`info`|`warn`|`high`), `details` (JSON), `ip`,
`created_at`. Fraud and security signals.

### rate_limits
`key` (PK), `window_start`, `count`. Fixed-window counters for login and sign-up throttling.

## Indexes

`users(referred_by)`, `users(created_at)`, `sessions(user_id)`, `task_completions(user_id)`,
`ledger_entries(user_id, created_at DESC)`, `withdrawal_requests(user_id, created_at DESC)`,
`withdrawal_requests(status)`, `admin_audit_log(created_at DESC)`, `activity_log(created_at DESC)`.
