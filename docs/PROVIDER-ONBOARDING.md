# Adding a reward provider

This is the checklist for switching on a new offer partner. It exists because
the platform's promise is that a reward is only ever credited by a signed
callback from a provider that actually paid for it. Nothing here is a money
rule: fees, minimums, the hold period and the payout schedule are the owner's
decisions and are not touched by a provider integration.

## 1. What a provider needs to be

A provider is one module in `src/providers/` plus one entry in
`src/providers/registry.js`. The module owns the provider's signature scheme and
the mapping from its payload to an internal event; everything else is shared.

The shared contract (`src/providers/contract.js`) is what the platform relies on:

- a **signature check** that runs before any field is trusted, with a constant
  time comparison and no secret in the error path;
- an **idempotency key** derived from the provider's own transaction id, so a
  redelivered callback is a no-op rather than a second credit;
- a **reversal** path that takes back exactly the amount that was credited, as
  its own ledger entry carrying the provider reference;
- a **user resolution** that refuses an unknown user *after* the signature check,
  so a bad signature never reveals whether an account exists.

## 2. The three switches

A provider cannot credit anything until all three are true, and each is checked
in `providerConditions` and shown in the admin Providers screen:

| switch | meaning |
| --- | --- |
| `*_ENABLED` | the integration is wired and allowed to accept callbacks |
| `*_SECRET` | the shared secret is set on the deployment (never in the repo) |
| `*_LIVE` | the owner has approved real traffic to this provider |

`canCredit` is false unless all three hold. That is why an integration can be
"configured" and still move no money.

## 3. Order of work

1. Read the provider's published postback documentation and copy the field names
   and the signature algorithm into the module. Do not guess a scheme.
2. Write the tests first: a valid callback, a wrong signature, a missing
   signature, a duplicate transaction, a reversal, a redelivered reversal, an
   unknown user, and a test-mode callback that must not credit.
3. Deploy the module to staging with `*_ENABLED=true` and `*_LIVE=false` and send
   a signed callback from a test account. The postback log in the admin panel
   must show it as accepted, with the reason.
4. Send the same callback twice: the second must be recorded as a duplicate and
   must not move the balance.
5. Send a reversal and check the ledger entry carries the provider reference.
6. Only then does the owner set `*_LIVE=true`, and only after the provider's own
   account is approved and its terms accepted by the owner, not by an agent.

## 4. What must never happen

- No provider is enabled to make a screen look complete.
- No traffic is sent to a provider whose placement is not live.
- No reward is credited from a payload the platform did not sign or verify.
- No secret is written to the repository, a log, a report or a chat.
