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


## Phase 1.5 additions

- **Sessions**: HttpOnly `eh_session` cookie plus a double-submit `eh_csrf` cookie; cookie-authenticated
  mutations require a matching `x-csrf-token` header (403 otherwise). Sign-in and signed webhook routes are
  exempt so a stale cookie can never block a fresh sign-in. Bearer tokens still work for API clients.
- **Where cookies are used**: on the API origin itself (first-party) the client uses the HttpOnly session
  cookie plus the CSRF header; verified on the deployed Worker (login, reload, still signed in, localStorage
  empty). On the separate Pages origin the `/api/*` path is proxied to the Worker by `functions/api/[[path]].js`,
so the call is same-origin there too and the client uses the same cookies. There is no token path in
the browser at all
  there: third-party cookies still work in current Chrome but are being phased out, and depending on them
  would break the Pages deployment in browsers that block them. `*.workers.dev` and `*.pages.dev` are on the
  public suffix list, which matters for cookie *scope* (a cookie can never be set for the shared suffix
  itself), not for whether a cookie can be set on the specific host — measured: a cookie set on
  `earnhub-api.printixsuport0.workers.dev` is stored and sent normally.
- **Email verification and password recovery**: tables and endpoints exist; without a configured provider
  every send returns `503 EMAIL_NOT_CONFIGURED` and no token row is created. No delivery is simulated.
- **CPX Research**: disabled by default (`CPX_ENABLED=false`) until the postback signature template is
  confirmed — see `docs/CPX-INTEGRATION.md`.
- **Password hashing**: PBKDF2-SHA256, 100,000 iterations. Cloudflare Workers rejects higher counts
  (`NotSupportedError: iteration counts above 100000 are not supported`), so the limit is a platform
  constraint, not a choice. Configurable with `PASSWORD_ITERATIONS`.

## Backups

Backups are encrypted at rest with AES-256-GCM (`src/backup/crypto.js`): a `EHENC1` header, a random
12-byte IV per file and a 16-byte auth tag, so a tampered or truncated file fails to decrypt instead
of restoring silently. The key is 32 random bytes kept in the vault and in the GitHub secret store,
never in the repository; the manifest stores only a 12-character fingerprint of it. A manifest also
records the plaintext and ciphertext SHA-256, the table list and row counts, so a restore can prove
what it is about to load. Dumps contain password hashes and live session rows and are treated as
secrets: they live outside the repository and are never uploaded anywhere except as an encrypted
artifact.
