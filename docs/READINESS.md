# Readiness: engineering, and separately, launch

Two numbers, never one. Engineering readiness asks whether the code is written
and tested on staging. Launch readiness asks whether every item is also switched
on for a real user. A missing key, domain or provider approval does not make the
engineering weaker, and it does not disappear because the engineering is good.

Reproduce with `node scripts/readiness.mjs` (numbers) or `--markdown` (the table
below). Every item carries evidence that can be opened.

| # | item | engineering | operational | evidence |
| --- | --- | --- | --- | --- |
| 1 | Registration, sign-in, sessions, logout | done | done | test/auth.test.js, test/csrf.test.js; E2E step "registration" and "the session is dead after logout" |
| 2 | Password reset | done | blocked-owner | test/email-plumbing.test.js (link from the mail resets the password) |
| 3 | Email verification | done | blocked-owner | test/email-plumbing.test.js, test/email-templates.test.js (both languages) |
| 4 | Task list and claim rules | done | done | test/phase16.test.js, scripts/load-write.mjs (40 concurrent claims) |
| 5 | Reward provider adapters | done | blocked-owner | test/providers-adapters.test.js, test/moonetix.test.js, test/bitlabs.test.js, test/offerwallgg.test.js |
| 6 | Signed postbacks, idempotency, reversals | done | blocked-external | scripts/load-write.mjs (50 duplicate postbacks → one credit), per-provider reversal tests |
| 7 | Ledger and balance integrity | done | done | test/ledger.test.js, test/balances.test.js; staging money tables unchanged across every load run |
| 8 | Withdrawal cycle | done | blocked-owner | test/admin-withdrawals.test.js, test/minimum-display.test.js, test/maturity.test.js |
| 9 | Six payout methods, state machine and validation | done | blocked-owner | test/network-guards.test.js; docs/WITHDRAWAL-METHODS-VERIFICATION.md |
| 10 | Fees, minimum, hold and payout schedule | done | done | test/fees-fx.test.js, test/payout-schedule.test.js, test/policy-rules.test.js |
| 11 | Admin panel and role capabilities | done | done | test/admin-authorization-matrix.test.js (51 routes), test/admin-roles.test.js |
| 12 | Admin MFA and recovery | done | not-started | test/mfa-enrolment.test.js, test/client-api-headers.test.js; walked in a browser on staging: enrol, confirm, turn off by authenticator code and by recovery code |
| 13 | Support tickets and replies | done | done | test/admin-support.test.js, test/email-plumbing.test.js |
| 14 | In-app notifications | done | done | test/phase16.test.js, E2E step "notifications read" |
| 15 | Policies, versions and acceptance | done | blocked-owner | test/policies.test.js, test/policy-versions.test.js |
| 16 | Bilingual content pages | done | done | test/content-pages.test.js, test/i18n.test.js, test/unit-wording.test.js |
| 17 | Security hardening and authorization | done | blocked-external | test/admin-authorization-matrix.test.js, test/csrf.test.js, test/edge-guard.test.js, test/network-guards.test.js |
| 18 | Backups and a restore drill | done | done | scripts/backup.mjs, scripts/backup-restore.mjs, .github/workflows/restore-drill.yml |
| 19 | Health endpoint and monitoring | done | not-started | test/account-export.test.js (health), live 200 on staging |
| 20 | Load and concurrency evidence | done | done | scripts/load-test.mjs (staging, 478 requests), scripts/load-write.mjs (write invariants) |
| 21 | End-to-end journey in CI | done | done | scripts/e2e-staging.mjs (16 steps), .github/workflows/ci.yml job e2e-staging |
| 22 | Data export and retention | done | done | test/account-export.test.js, test/retention.test.js; the Profile download verified in a browser |
| 23 | Custom domain | missing | blocked-owner | none: the account has no zone, so no DNS, no WAF and no branded address |
| 24 | Provider activation and real traffic | done | blocked-owner | test/providers.test.js, admin Providers panel with the four conditions |

The red-team pass (docs/LEGAL-REVIEW.md, test/redteam.test.js, test/resilience.test.js)
changed no readiness line: it fixed four defects inside items already marked done,
and its finding about the payout panel and the two-factor panel is why item 12 now
carries a browser walk as evidence instead of a test file alone.

Engineering readiness: **95.8%** (23/24 done, 1 missing)
Launch readiness: **50%** (12/24 items both engineered and switched on)
Blocked on the owner: 8 · blocked on an external party: 2 · not started: 2

## How the two numbers are computed

- **engineering**: `done` = 1, `partial` = 0.5, `missing` = 0, over the 24 items.
- **launch**: an item counts only when its engineering is done *and* its
  operational step is done. Items blocked on the owner, on an external party, or
  not started do not count, however complete the code is.

## What this means in practice

Engineering is essentially complete except for one item: a custom domain, which
is not an engineering gap at all but a purchase that also unlocks DNS, a WAF and
the Offerwall.GG placement.

Launch readiness is held back by things only the owner or an outside party can
move: an email provider key, six real minimum transfers, provider activation and
placement approval, enrolling admin MFA, an external uptime monitor, and the
policy wording approval. None of them is a code change waiting to be written.
