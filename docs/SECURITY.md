# EarnHub security model

Last reviewed: 2026-12-30. Scope: the staging deployment and the code on `main`.
Nothing here claims the system is unhackable. It says what is in place, what was
tested, and what is still open.

## 1. Threat model

Likelihood and impact are for the current state: a staging deployment, no real
money moving, no provider live yet.

| Threat | Likelihood | Impact | Prevention | Detection | Response |
|---|---|---|---|---|---|
| Account / session theft | Medium | High (sees a balance, can request a payout) | Session tokens in HttpOnly, SameSite cookies; token rotated on login; all sessions revoked on password change; CSRF token required on every cookie-authenticated write | Failed-login log, `429` on repeated attempts, per-session revoke | Revoke all sessions, force password reset, review audit log |
| Admin account takeover | Low (one admin, rate limited) | Critical | Admin checked server-side on every admin route (`requireAdmin`), never by hiding UI; 429 after repeated failures; every admin action audited with actor, reason, reference | Audit log, failed-login log | Revoke sessions, rotate the admin password, review every audited action in the window |
| Balance / ledger tampering | Low | Critical | Ledger is append-only: no update or delete path exists; balances are derived, never stored; an admin adjustment needs a written reason and an idempotency key | Reconciliation: every bucket recomputed from entries, `balanced` flag, per-entry audit | Stop payouts (`WITHDRAWALS_ENABLED=false`), reconstruct the position from entries |
| Forged postbacks | Medium | High | HMAC-SHA256 over `userId:transactionId:currencyAmount`; the amount is inside the digest so it cannot be raised in flight; signature compared in constant time | `BAD_SIGNATURE` counters, postback log | Rotate the provider secret, review the conversion log |
| Duplicate rewards / payouts | Medium | High | Unique idempotency keys per ledger entry; postback idempotency on (transaction, status); one open withdrawal per user; payment idempotency key; a second payment is a no-op | Duplicate responses logged, one payment row per withdrawal | No action needed; investigate only if a duplicate ever records |
| Secret / API key theft | Low | Critical | Secrets are Worker secrets, never in the repo, the client bundle or logs; the repo and its history were scanned for long hex/base64 secrets (only backup SHA-256 digests found) | Secret rotation guide, audit on settings changes | Rotate every secret, redeploy, invalidate sessions |
| Privilege abuse | Low | High | Role read from the database on every request; no client-supplied role is trusted; a normal user calling an admin route gets 403 | Audit log of admin actions | Revoke the role, review the actions |
| DDoS / resource exhaustion | Medium | Medium | Cloudflare in front; per-route rate limits; bounded list limits; the cron does bounded work | Cloudflare analytics, 429 rate | Raise Cloudflare protection, tighten limits |
| SQL injection | Low | Critical | Every query is parameterised; no string-built SQL with user input | 500s would surface in logs; injection probes return 401/200 without error | Patch, audit the affected queries |
| XSS | Low | High | Strict CSP with script hashes and no `unsafe-inline` for scripts; all rendered user text escaped; `frame-ancestors 'none'` | CSP reports (browser), review of any `innerHTML` use | Patch the sink, rotate sessions |
| CSRF | Low | High | Cookie writes require `x-csrf-token` matching the session; bearer-token clients are not ambient-credential requests and are exempt by design | `CSRF_REQUIRED` responses | None if enforced; investigate any bypass |
| SSRF | Low | Medium | The server makes no outbound request built from user input; provider calls are fixed hosts | Outbound egress review | Remove the sink |
| IDOR / privilege escalation | Low | High | Every read is scoped by the authenticated user id; another user's withdrawal id returns 404, not data | 404 patterns in logs | Patch the scope check |
| Credential stuffing / brute force | Medium | High | Rate limits per IP and per account on login, reset and verification; generic error messages | 429 counts, failed-login log | Lock the account, force reset, block the source |
| Payment / currency / network tampering | Medium | Critical | Amount and network stored server-side at request time; the payout refuses a different network (`NETWORK_MISMATCH`); the fee and the FX rate are server settings, never client values | Payout refusal codes, audit | Stop payouts, review the request and payment rows |
| Referral / task / reward abuse | Medium | Medium | One reward per conversion; referral credit only on a real completion; daily caps; fraud flags | Fraud feed, caps | Freeze the account, reverse with a claim |
| Supply-chain compromise | Low | High | No runtime dependencies; dev dependencies only; CI runs the tests and a schema diff; branch protection requires the `test` check | CI on every PR, dependency audit | Pin, revert, re-run CI |

## 2. What is in place

- **Server-side authorization** on every route. Admin routes return 403 to a user
  token; verified on staging for finance, users, settings and reserve.
- **Rate limiting**: login returns 429 after repeated failures; the same guard
  covers reset, verification and withdrawals.
- **CSRF**: a cookie-authenticated write without a token returns `CSRF_REQUIRED`.
- **Cookies**: HttpOnly, SameSite=Lax, Secure in production.
- **Headers**: CSP (script hashes, no inline scripts, `frame-ancestors 'none'`),
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy`, `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`,
  `Cross-Origin-Resource-Policy`.
- **CORS**: no `Access-Control-Allow-Origin` for an unknown origin.
- **Errors**: `{error:{code,message,details}}` with no stack traces or secrets.
- **Money**: append-only ledger, derived balances, idempotency keys, coverage and
  due-date gates, audited admin financial actions.
- **Provider callbacks**: HMAC-SHA256, constant-time compare, amount inside the
  digest, idempotent on (transaction, status), reversals recorded as claims.
- **Ops**: a 15-minute sweep alerts admins on due withdrawals, coverage shortfall
  and reversals; it never moves money.
- **Repo**: no secrets in the tree or history (scanned); branch protection with a
  required `test` check; CI must pass before merge.

## 3. Known gaps

- **No MFA** on the admin account. The single highest-value addition before real
  money moves.
- **No custom Cloudflare WAF rules** yet: the account is on the default managed
  ruleset. Rules for `/api/auth/*` and `/api/providers/*` are the next step.
- **No re-authentication prompt** for sensitive admin actions (a fresh password
  or code before a payout). Currently mitigated by audit + due-date + coverage.
- **Backups**: encrypted, with a documented restore drill; the encryption key is
  held outside the repo.
- **No independent penetration test** by a third party; what ran here is an
  authorized self-test on staging.

## 4. Incident response

1. **Stop the bleeding**: set `WITHDRAWALS_ENABLED=false` (no payout can be
   recorded), and if needed disable a provider with `OFFERWALLGG_ENABLED=false`.
2. **Rotate**: provider secret, session secret, admin password; revoke all
   sessions (`revokeAllSessions`).
3. **Preserve**: export the audit log, the ledger for the window, and the
   postback log. Do not edit entries.
4. **Reconstruct**: recompute balances from the ledger; compare with payments.
5. **Notify**: the owner decides who else hears about it, with the facts.
6. **Learn**: write down the failed control, add the test that would have caught
   it, and re-run the suite before reopening payouts.
