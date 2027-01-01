# Every sentence of the three drafts, checked against the platform

The three texts waiting for approval are Privacy v3, the withdrawal wording
(Terms v3 and Rewards v2), and the Nova paragraph (Rewards v2). This is the check
the owner asked for: does each sentence describe what the API, the database and
the interface actually do? Nothing here is published.

Evidence is a file and a test name. If a sentence ever stops being true, the test
named beside it fails first.

## Privacy v3

| sentence in the draft | what the platform does | evidence |
| --- | --- | --- |
| "Today no provider is active, so no data is sent to any provider" | Activation needs both a switch and a secret. BitLabs, CPX and Moonetix have neither. Offerwall.GG has its staging switch on and no secret, and the adapter reports `enabled: false`, `live: false`. A postback to it is refused and credits nothing. | `test/activation-guards.test.js` ("a provider with a flag but no secret is inactive…"), `test/policy-claims.test.js` ("no data is sent to any provider"), `src/services/providers.js` |
| "no task from a provider can be completed" | The catalogue lists three provider-shaped tasks so the page explains what will be available, each marked `claimable: false`; claiming one answers 409 `PROVIDER_VERIFICATION_REQUIRED`. | `test/policy-claims.test.js`, `src/services/tasks.js` |
| "What is sent is a random user identifier together with the task identifier" | The adapter builds the link with a per-account identifier derived from a salt, never the email, name or password. | `src/services/providers.js`, `test/providers-adapters.test.js` |
| "The provider reports back only whether a task was completed, rejected or reversed, and the amount" | Postbacks carry status and amount; a signed body is required, replay is refused, and a reversal is its own entry. | `test/providers.test.js`, `test/redteam.test.js` |
| "You can stop it at any time by not opening provider tasks" | Nothing forces a provider task; the starter tasks are server-verified and independent. | `test/tasks.test.js` |
| "This page is updated before the first task is offered" | Not a code claim: it is the publication order in `docs/LAUNCH-CHECKLIST.md` (G1 before B5). | checklist |

## Withdrawal wording (Terms v3, Rewards v2)

| sentence in the draft | what the platform does | evidence |
| --- | --- | --- |
| "Withdrawals are closed on this deployment… the endpoint refuses every request" | `WITHDRAWALS_ENABLED=false` by default; `POST /api/withdrawals` answers 409 `WITHDRAWALS_DISABLED` before it reads the amount, and writes no request row and no ledger entry. | `test/withdrawals.test.js`, `test/activation-guards.test.js` |
| "the minimum amount and any fee are shown before you confirm" | The wallet and request screen show both from the live settings; the fee is a setting, not a constant. | `test/minimum-display.test.js`, `test/fees-fx.test.js` |
| "A request reserves the amount from your available balance" | The hold is an append-only debit plus a move into the reserved bucket. | `test/withdrawals.test.js` |
| "a rejection returns it in full" | Rejection posts the release pair; the available balance returns to exactly what it was before the request. **Verified this sprint with a 400 Nova request: balance 1000 → 600 while held → 1000 after rejection.** | `test/policy-claims.test.js` ("a rejection returns the amount in full") |
| "A payout is only recorded with a reference from the payment provider" | A payout needs a provider reference and an idempotency key; the record is refused when the reserve does not cover it. | `test/admin-withdrawals.test.js` |
| "Nothing you earn is lost while they are closed" | Earning, the ledger and the statement keep working with withdrawals off. | `test/ledger.test.js` |

## Nova paragraph (Rewards v2)

| sentence in the draft | what the platform does | evidence |
| --- | --- | --- |
| "100 Nova = 1 USD" | The interface prints one Nova per stored cent, so 100 Nova is exactly one dollar. | `test/policy-claims.test.js` ("the interface shows one Nova per stored cent") |
| "Nova is the unit the interface uses to display your balance" | `nova()` formats the stored number; `money()` routes every user-facing amount through it. | `docs/app.js` lines 61–90 |
| "Internally the platform records amounts as whole numbers of cents, so no dollar balance is stored and no stored figure is converted" | `amount_cents INTEGER` on every money table; no code divides or multiplies a stored value when displaying it. | `src/db/schema-sql.js`, `src/services/ledger.js` |
| "Where a provider reports a different local currency, the platform records the provider figure alongside the credit" | The ledger entry keeps `currency` and the provider's own amount. | `src/services/ledger.js` |
| "it is not a promise of any exchange rate beyond that fixed ratio" | The EGP line is marked as an approximation and carries its source; no rate is promised. | `docs/app.js`, `test/fees-fx.test.js` |

## Policy acceptance: how a record is made

The claim in the Nova plan is that acceptance records the version, the time, the
address, the agent and the language. That was true except for the language, which
was not stored. It is now:

- `policy_acceptances` has `doc_key`, `version`, `accepted_at`, `ip`,
  `user_agent`, and (migration 18) `lang`.
- `POST /api/policies/accept` takes the language the screen was showing and
  records it; sign-up records the language the form was submitted in.
- An existing acceptance is never overwritten: a second acceptance of the same
  version is reported as a duplicate and the original row stands.
- Evidence: `test/activation-guards.test.js` ("an acceptance records the language
  that was on screen"), `test/policies.test.js`, `test/policy-versions.test.js`.

## The one thing a test cannot hold

"Before the first task is offered" is a promise about order between a publication
and a switch, and no test can watch a human. It is written as a gate in
`docs/LAUNCH-CHECKLIST.md` instead, and the withdrawal half of the same rule *is*
tested (`test/ops-switches.test.js`): the code cannot enable withdrawals while the
published text still says they are closed.
