# The one launch checklist

Every line is either **done** with the evidence that proves it, or **open** with
the person who closes it. Nothing here is a wish: an item is done when the
evidence can be opened by someone who was not there.

Status as of 2027-01-01, staging only. Production has not been touched.

## A. Email (Resend)

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| A1 | Transport, templates and outbox built and tested | done | `src/services/email.js`, `test/email-templates.test.js`, `test/email-plumbing.test.js`, `docs/EMAIL.md` |
| A2 | A verified sending domain and `EMAIL_FROM` | open | owner: a Resend account, the domain below verified, and one API key into `wrangler secret put EMAIL_API_KEY` |
| A3 | One real send to a real inbox, verified by hand | open | after A2: a password reset to the owner's own address, then the link opened |
| A4 | Bounce and complaint handling understood | open | owner reads Resend's policy for his plan; no code change until then |

## B. Moonetix

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| B1 | Technical review against the published spec | done | `docs/MOONETIX-REVIEW.md` |
| B2 | Postback refuses traffic while off | done | live staging: 503 on `POST /api/providers/moonetix/postback` |
| B3 | Account, offerwall, terms accepted by the owner | open | owner. Nobody accepts a provider's terms on his behalf |
| B4 | Cap confirmed (10,000 cents) | open | owner confirms; the number has not been changed by anyone |
| B5 | One end-to-end test conversion in the provider's sandbox | open | after B3: one task, one postback, one credit, checked against the provider's report |

## C. Two-factor for admins

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| C1 | Enrolment, confirmation, recovery codes, disable | done | walked on staging 2027-01-01: enrol → confirm → disable by authenticator code → re-enrol → disable by recovery code |
| C2 | The panel can turn it off (no lockout) | done | `test/client-api-headers.test.js`; the bug that made it impossible is fixed in `e644026` |
| C3 | The owner enrols on his own admin account | open | owner, 2 minutes, from the Two-factor panel |
| C4 | Recovery codes stored offline | open | owner, at enrolment. They are shown once |

## D. Domain, DNS, SSL, WAF — out of the plan (owner decision, 2027-01-01 12:38)

The owner decided there is no budget for a domain and that
`https://getearnhub.pages.dev` is the launch address. Nothing in this section is
a launch prerequisite any more. The exact procedure stays in
`docs/DOMAIN-SETUP.md` for the day it changes.

What that costs, stated plainly: no zone means no WAF managed rules, no
rate-limit rules, no DNSSEC and no custom cache rules; the app's own per-account
and per-network limits, its CSP and Cloudflare's unmetered DDoS protection are
what stand in their place. It also means Offerwall.GG has to accept a
`pages.dev` placement, which is now asked of them in writing on ticket OW-6F0130.

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| D1 | The plan and the exact steps | done | `docs/CUSTOM-DOMAIN-PLAN.md` |
| D2 | A registered domain | open | owner: purchase. Offerwall.GG rejects free subdomains, so this also unblocks the placement |
| D3 | Zone in Cloudflare, DNS pointed at Pages | open | after D2: 30 minutes, no code |
| D4 | SSL active on the apex and `www` | open | after D3, automatic, verified by opening both |
| D5 | WAF and bot rules | open | after D3: Cloudflare's managed rules plus a rate rule on `/api/auth/*`. Our own limiter is per-account and per-network and stays |
| D6 | `CLIENT_ORIGIN` updated to the new domain | open | after D4: one variable, one deploy, then a sign-in from the new origin |

## E. Monitoring

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| E1 | `/api/health` tells a monitor whether the database is readable | done | live 200 with `migrations: 17`; `maintenance: true` only while paused |
| E2 | An uptime check that runs on a schedule | open | `.github/workflows/uptime.yml` exists; it needs the production URL (after D4) and its schedule switched on |
| E3 | An alert that reaches a person | open | owner: choose where (email now, WhatsApp later) |
| E4 | A ledger audit on a schedule | open | `scripts/audit-ledger.mjs` exists; run it from the same workflow once production has traffic |

## F. The six withdrawal methods

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| F1 | Six routes, three states each, admin panel with a required test reference | done | Payouts panel, verified in a browser 2027-01-01 |
| F2 | Minimum transfer to each route, done for real | open | owner: six transfers, each recorded with its reference in the panel |
| F3 | Fees and limits confirmed against each provider's published sheet | open | owner reads them; the panel stores the figures per route |
| F4 | `WITHDRAWALS_ENABLED=true` | open | last, after F2, F3 and the policy publication in G3 |

## G. Terms and policies

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| G1 | Privacy: the provider paragraph corrected | ready, unpublished | `docs/POLICY-PROPOSAL-PRIVACY.md`; needs the owner's approval, then version 3 |
| G2 | Withdrawal wording that stays true after opening | ready, unpublished | `docs/POLICY-PROPOSAL-WITHDRAWALS.md`; terms v3 and rewards v2 |
| G3 | Rewards: Nova wording | ready, unpublished | `docs/NOVA-POLICY-PROPOSAL.md` and `src/content/policy-drafts/rewards-v2.js` |
| G4 | Publish order: policies first, switches second | done as a rule | `test/ops-switches.test.js` fails if the switch gets ahead of the text |
| G5 | Owner reads the six documents once, end to end | open | owner |

## H. Legal

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| H1 | An engineer's read of the six documents against the code | done | `docs/LEGAL-REVIEW.md`, explicitly not legal advice |
| H2 | A lawyer reads the terms, the governing-law clause and the age rule | open | owner. Clause 12 is the one that needs a lawyer, not an engineer |
| H3 | Consumer-protection and data-protection duties for Egypt confirmed | open | owner, with H2 |

## I. Launch approval

| # | item | state | evidence / who |
| --- | --- | --- | --- |
| I1 | Every engineering item in `docs/READINESS.md` green on staging | done | 660 tests, E2E green, load invariants unchanged |
| I2 | The owner has seen the acceptance report and the red-team findings | done | the report of 2027-01-01 |
| I3 | The owner approves the production deploy in writing | open | owner |
| I4 | Deploy, then smoke: health, sign-in, one task, one ledger entry | open | after I3, 10 minutes |
| I5 | Rollback ready before the deploy starts | done | `docs/RUNBOOK.md`, rollback section; previous worker version kept |

## The order that cannot be reordered

1. Domain (D2–D4) → email (A2–A3) → monitoring (E2–E3).
2. Policies published (G1–G3) → withdrawals opened (F4).
3. Legal review (H2) before any real user is paid.
4. Owner's written approval (I3) before production.

Everything else can move in parallel.

## Closed in the 7:57 sprint (items that were not on the 40)

| # | item | state | evidence |
| --- | --- | --- | --- |
| J1 | A way to stop the platform in an incident | done | `MAINTENANCE_MODE`: 503 everywhere except health, health says `maintenance: true`, the sweep skips. `test/activation-guards.test.js`, `test/ops-switches.test.js`, exercised live on staging |
| J2 | Guards against unintended activation | done | withdrawals closed → refused with no row and no entry; a provider without a secret is inactive and its postback credits nothing; a method cannot go live without a test reference; a crypto payout cannot go to the wrong network |
| J3 | Recovery after a pause without a duplicate | done | the same idempotency key replays as a duplicate after the pause lifts, and the entry count does not move |
| J4 | The language of an acceptance | done | migration 18 adds `lang`; sign-up and the accept route both record it; an existing acceptance is never overwritten |
| J5 | Every sentence of the three drafts checked against behaviour | done | `docs/POLICY-VERIFICATION.md` |
| J6 | The domain and email specifications, down to the record | done | `docs/DOMAIN-SETUP.md`, `docs/RESEND-SETUP.md` |
| J7 | A safe test protocol for each of the six payout routes | done | `docs/WITHDRAWAL-METHODS-VERIFICATION.md`, the protocol section |

The 40-item list stands at 13 done and 27 open. Three of the open ones moved from
"unknown" to "ready with an exact procedure": A2/A3 (email), D2–D6 (domain), F2/F3
(the six transfers). None of them is done, and none is blocked by anything except
the owner's accounts and purchases.
