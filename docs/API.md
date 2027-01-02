# API reference

Base URL: the server origin. All request and response bodies are JSON.
Authentication: `Authorization: Bearer <token>` (or the `eh_session` cookie set on sign-in).

## Auth

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | – | `{email, password, displayName, country?, referralCode?}` → `{user, token, expiresAt}` |
| POST | `/api/auth/login` | – | `{email, password}` → `{user, token, expiresAt}`; rate limited |
| POST | `/api/auth/logout` | user | revokes the session |
| GET | `/api/auth/me` | user | current user |
| POST | `/api/bootstrap` | secret | one-time admin creation, header `x-bootstrap-secret` |

## User

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/dashboard` | wallet, task counts, recent ledger entries, referrals, provider status |
| GET | `/api/tasks` | tasks with `claimable` / `completed` flags |
| POST | `/api/tasks/:id/claim` | header `Idempotency-Key`; 201 on first claim, 200 replay, 409 on duplicate |
| GET | `/api/offers` | offer catalogue with `enabled` flags |
| POST | `/api/offers/:id/start` | 409 while the provider is not configured |
| GET | `/api/wallet` | wallet summary + last 50 ledger entries |
| GET | `/api/wallet/transactions?limit&offset` | paged statement |
| POST | `/api/withdrawals` | 409 `WITHDRAWALS_DISABLED` while withdrawals are off; otherwise creates a `requested` row and holds the amount |
| GET | `/api/withdrawals` | own requests |
| GET | `/api/referrals` | code, invites, rewarded count |
| GET | `/api/providers` | public provider status |
| PATCH | `/api/me` | `{displayName?, country?}` |
| POST | `/api/me/password` | `{currentPassword, newPassword}`; revokes all sessions |
| GET | `/api/me/completions` | own completed tasks |

## Admin (role `admin` required, otherwise 403)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/admin/stats` | users, tasks, completions, withdrawals, fraud flags, ledger totals |
| GET | `/api/admin/users?search&limit&offset` | users with balances |
| GET | `/api/admin/users/:id` | user + wallet + ledger |
| POST | `/api/admin/users/:id/status` | `{status: active\|suspended}` |
| POST | `/api/admin/adjustments` | `{userId, amountCents, reason, idempotencyKey}` |
| GET | `/api/admin/withdrawals?status` | all requests |
| POST | `/api/admin/withdrawals/:id/decision` | `{decision: approve\|reject, note?}`; moves a request to `approved` or `rejected`; never executes a payout |
| POST | `/api/admin/withdrawals/:id/payment` | `{idempotencyKey, providerRef, proofType?, proofRef?, note?, paidAt?}`; records a manual payout, requires an `approved` request, sets `paid`; never calls a provider and never moves money |
| GET | `/api/admin/withdrawals/payments` | every recorded payout with its reference and proof |
| GET | `/api/admin/tasks` | every task with status, reward and paid total |
| POST | `/api/admin/tasks/:id/status` | `{status: active\|paused}`; the change is written to the audit log |
| POST | `/api/admin/tasks/:id/reward` | `{rewardCents, note?}`; 0 to 100000; applies to new completions only; the old and new amount are written to the audit log |
| POST | `/api/admin/tasks/:id/description` | `{description, descriptionAr, note?}`; up to 600 characters each, English required; the old and new text in both languages are written to the audit log |
| GET | `/api/admin/audit-log` | admin action history |
| GET | `/api/admin/activity` | fraud signals + provider events |

## Providers

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/providers/:provider/callback` | `:provider` ∈ `ads`, `surveys`, `offers`; header `x-earnhub-signature` = HMAC-SHA256 hex of the raw body. Body: `{event_id, user_id, amount_cents}` |

Error shape: `{ "error": { "code": "...", "message": "...", "details": {...} } }`.
Common codes: `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `ALREADY_COMPLETED`,
`PROVIDER_VERIFICATION_REQUIRED`, `TASK_REQUIREMENT_NOT_MET`, `DAILY_CAP_REACHED`,
`INSUFFICIENT_FUNDS`, `WITHDRAWALS_DISABLED`, `PROVIDER_NOT_CONFIGURED`, `RATE_LIMITED`.


## Health

`GET /api/health` (and `HEAD`) answers without a session:

```json
{ "ok": true, "service": "earnhub-api", "time": "2026-12-31T20:26:00.000Z",
  "database": { "reachable": true, "migrations": 17 } }
```

A Worker that cannot read D1 answers `503` with `database.reachable: false`. No
flag, count or secret is in the answer, so it is safe to leave open to a monitor.

## Account data export

`GET /api/account/export` (session required) returns everything the platform
holds about the caller in one document: profile, settings, wallet balances, up
to 1000 ledger entries, task completions, withdrawals, referrals, tickets with
their messages, notifications and the policy versions they accepted. Format tag
`earnhub-account-export/1`. The Profile screen offers it as a JSON download.
