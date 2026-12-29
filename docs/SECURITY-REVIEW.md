# Security review — Phase 1.5

Scope: authentication and session handling, authorization, rate limiting, provider callbacks,
ledger integrity, withdrawal restrictions, secret handling. Evidence is the test suite
(`node --test test/*.test.js`, 133 tests) plus live checks against the deployed Worker.

Status legend: **Fixed** = implemented and covered by a test; **Partial** = implemented with a
documented gap; **Open** = not implemented.

## Critical

None open.

| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| C1 | Temporary admin password was known to the build process | **Fixed** | Rotated on the live deployment; old password now returns 401, new one 200. New password lives only in the vault (`EarnHub admin (rotated, earnhub-api)`, copy link issued to the owner). |
| C2 | Provider credits could be posted with an unconfirmed signature scheme | **Fixed** | `CPX_ENABLED` defaults to false and `CPX_SECRET` was deleted from the Worker; a signed postback now returns `503 PROVIDER_DISABLED`, balance unchanged (`test/cpx.test.js`). |

## High

| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| H1 | Session tokens stored in `localStorage` were readable by any XSS | **Fixed** | The browser holds no credential in JavaScript any more. Sign-in sets an HttpOnly `eh_session` cookie plus a double-submit `eh_csrf` cookie; a cookie-authenticated mutation without a matching `x-csrf-token` returns 403 (`test/csrf.test.js`, `test/phase16.test.js`; live 403 without the header). On `earnhub-f3q.pages.dev` the `/api/*` path is proxied to the Worker by `functions/api/[[path]].js`, so the page and the API are same-origin and the cookies are first-party. `localStorage` and `sessionStorage` are never touched: `test/phase16.test.js` fails the build if the shipped client mentions either, or an `Authorization` header. |
| H2 | Bearer token in `localStorage` on the cross-site Pages origin | **Fixed (removed)** | The cross-site path is gone: Pages proxies `/api/*` to the Worker, the client always calls its own origin with `credentials: 'same-origin'`, and no token is stored or sent by the web client. The API still accepts `Authorization: Bearer` for non-browser clients, with a 256-bit token stored only as a SHA-256 hash, revocable, 7-day expiry. |
| H3 | No Content-Security-Policy, so any injected script would run | **Fixed** | `scripts/build-client.mjs` hashes the inline scripts and generates the policy; the Worker sends it on the document response and Pages gets the same value in `dist/_headers`. `script-src` has no `unsafe-inline` and no `unsafe-eval`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `connect-src 'self'`. Verified live on both hosts (`content-security-policy` response header) and in a real browser session with no console violations. |
| H3 | CPX postback signature scheme unverified against provider documentation | **Fixed (feature disabled)** | cpx-research.com/en/doc.php documents `secure_hash = md5(user_id-app_secure_hash)` for the outbound request only; the postback hash is not published. Integration stays disabled until the owner supplies the app's postback template. See `docs/CPX-INTEGRATION.md`. |

## Medium

| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| M1 | No email verification, so unverified accounts can earn | **Partial (architecture ready)** | Endpoints and tables exist (`email_verifications`), tokens stored as SHA-256 hashes, single use, TTL. With no provider configured every send returns `503 EMAIL_NOT_CONFIGURED` and no token row is created (`test/email.test.js`, 6 tests). |
| M2 | No password recovery | **Partial (architecture ready)** | Same pattern as M1: `password_resets`, single use, 30-minute TTL, revokes all sessions, no account enumeration (`test/email.test.js`). |
| M3 | No 2FA | **Open** | Not implemented. |
| M4 | Rate limiting is per-instance (D1 counters, fixed window) | **Partial** | Login and sign-up limits are enforced and tested (`test/fraud.test.js`); no distributed limiter, so limits are approximate under high concurrency. |
| M5 | No device fingerprinting / fraud vendor | **Open** | Only IP clustering, daily caps and per-event ceilings. |
| M6 | Password hashing capped at 100,000 PBKDF2 iterations | **Documented trade-off** | Cloudflare Workers WebCrypto rejects higher counts: live error `NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported (requested 210000)`. Default lowered to 100,000 for parity between local and edge. Not silently weakened: it is configurable (`PASSWORD_ITERATIONS`) and documented. |

## Low

| # | Finding | Status | Evidence |
| --- | --- | --- | --- |
| L1 | Test accounts existed with known passwords on the staging database | **Fixed** | All eight test accounts suspended through the admin UI (audit log records each change); verified in the users table. |
| L2 | `ADMIN_EMAIL`/`ADMIN_PASSWORD` seeding path could create a default admin | **Mitigated** | Only runs when both env vars are set and no admin exists; not set on the Worker. |
| L3 | No CSRF protection for bearer clients | **Accepted** | Bearer tokens are not sent ambiently by the browser, so CSRF does not apply. |
| L4 | Withdrawal approvals could be confused with payouts | **Mitigated** | No `paid` status exists in the schema; approving sets `approved_pending_payout` and returns `payoutExecuted: false` (`test/withdrawals.test.js`). |
| L5 | Secrets in the repository | **Verified clean** | Pre-push scan for tokens, private keys and `.env` files; `.gitignore` excludes `data/`, `*.db`, `.env`, `.wrangler/`, `node_modules/`. Worker secrets only (`BOOTSTRAP_SECRET`). |

## Authorization and session checks performed

- Every admin endpoint returns 403 for a normal user and 401 without a session (19 tests in `test/admin.test.js`).
- Session invalidation: logout, password change and suspension all invalidate existing sessions (tested).
- Ledger integrity: append-only triggers, overdraft trigger, unique idempotency keys, parallel-claim tests.
- Withdrawals: disabled path writes nothing; enabled path reserves funds and can only be approved/rejected.
- Provider callbacks: HMAC for ads/surveys/offers, hash for CPX, replay protection by unique event id.
