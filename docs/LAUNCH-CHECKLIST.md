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

## D. Domain, DNS, SSL, WAF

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
