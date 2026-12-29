# Security model and limitations

## Controls implemented and tested

| Control | Where | Test |
| --- | --- | --- |
| Passwords hashed with scrypt (per-user salt, timing-safe compare) | `src/core/password.js` | `test/auth.test.js` |
| Sessions are random 256-bit tokens; only SHA-256 hashes are stored | `src/services/auth.js`, `sessions` | `test/auth.test.js` |
| Session revocation on logout, on password change, on suspension | `src/services/auth.js` | `test/auth.test.js` |
| Role checks on every admin endpoint (server-side, not hidden buttons) | `src/http/routes/admin.routes.js` | 10 tests in `test/admin.test.js` |
| Balance derived from an append-only ledger | `src/services/ledger.js` | `test/ledger.test.js` |
| Ledger rows cannot be updated or deleted (DB triggers) | `schema.sql` | `test/ledger.test.js` |
| Debits cannot overdraw (DB trigger + service mapping to 409) | `schema.sql`, `ledger.js` | `test/ledger.test.js` |
| Duplicate reward claims rejected (unique constraints + idempotency keys) | `task_completions`, `ledger_entries` | `test/tasks.test.js` |
| Provider callbacks require HMAC-SHA256 signature over the raw body | `src/services/providers.js` | `test/providers.test.js` |
| Provider event replay never credits twice | `provider_events` unique key | `test/providers.test.js` |
| Withdrawals refuse to run without a payout provider | `src/services/withdrawals.js` | `test/withdrawals.test.js` |
| Referral bonus only after a verified earning event, once per invite | `src/services/tasks.js` | `test/referrals.test.js` |
| Login and sign-up rate limiting, multi-account IP detection, daily caps | `src/services/fraud.js` | `test/fraud.test.js` |
| Admin mutations written to an audit log with the reason | `src/http/routes/admin.routes.js` | `test/admin.test.js` |
| CORS restricted to configured origins, `nosniff`, `no-referrer` | `src/http/app.js` | code review |

## Deliberate limitations (Phase 1)

1. **No live payment path.** No payout provider is connected. Withdrawals return
   `409 WITHDRAWALS_DISABLED` and write nothing. There is no "paid" state in the schema.
2. **No live ad / survey / offer provider.** The endpoints and tables exist; without a provider
   secret they return `503 PROVIDER_NOT_CONFIGURED`. The UI labels every such feature "not enabled".
3. **Email verification is not enforced.** `email_verified` exists but no mail provider is wired.
4. **No 2FA, no password reset by email.** Both need a mail or SMS provider.
5. **Sessions are bearer tokens** (also set as an HttpOnly cookie). Token theft is mitigated by
   revocation and short lifetimes, not by binding to a device fingerprint.
6. **Fraud prevention is basic**: rate limits, IP clustering, daily caps, per-event ceilings. No
   device fingerprinting, no behavioural scoring, no third-party fraud vendor.
7. **SQLite (or D1) only.** Fine for Phase 1 traffic; a move to Postgres would need a driver
   rewrite behind the same repository interface.
8. **No background jobs.** Withdrawal review, provider reconciliation and cap resets are manual or
   request-time.
9. **Staging is a static preview.** The GitHub Pages URL serves the client with a labelled,
   read-only snapshot; it is not a live server. A live staging URL requires a host that runs Node 22
   (or an edge runtime with D1) — a platform decision, not a code change.

## Threat notes

- **Client-side tampering:** the client cannot set a balance; every mutation is authorised and
  computed server-side. Nothing in the client is trusted.
- **Replay:** both task claims and provider events are replay-safe by unique keys.
- **Privilege escalation:** `role` is never accepted from a request body; it is set only by the
  bootstrap endpoint (secret + first-admin-only) or by direct database access.
- **Prompt-injection style attacks:** provider callbacks are treated as data. Only signed payloads
  with valid amounts are accepted; no instruction inside a payload is ever executed.
