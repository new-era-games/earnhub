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

## 5. Moonetix: the exact setup, when the offerwall exists

The adapter and its tests are in the repository and ship disabled. Nothing
below has been done: there is no Moonetix account, no offerwall, no key and no
traffic.

**Postback URL** (set in the offerwall's Postback section). Moonetix sends a
`GET` with the macros filled in, so the parameter names below are ours to choose
and the adapter reads them:

```
https://<worker-host>/api/providers/moonetix/postback?user={user_id}&tx={transaction_id}&event={event_id}&status={status}&reward={reward}&payout={payout}&offer_id={offer_id}&offer_name={offer_name}&hash={hash}
```

**Signature.** HMAC-SHA256, lowercase hex, over the values exactly as they
arrive, in this order, joined with colons:

```
hash = HMAC-SHA256(transaction_id + ":" + user_id + ":" + reward + ":" + status, postback secret key)
```

The reward must never be reformatted before hashing: `150` and `150.00` produce
different digests. `payout`, `event`, `offer_id` and the rest are outside the
digest and are used for reporting only.

The published check vector is pinned in `test/moonetix.test.js`:
key `example_key`, tx `tx_123`, user `user_123`, reward `150`, status `1` →
`475d8e85d0ef5cec0edf67e83335859733e04b9d32e6308d21b1b9fdba1251fd`.

**Statuses.** `1` credits, `2` reverses the transaction with the same id. A
reversal is applied only to a transaction this platform credited, and takes back
the amount that was credited, not the amount in the callback. Amounts are never
negative.

**Test postbacks** carry a `transaction_id` starting with `test_` and
`offer_id` 0. The handler records them and never moves money.

**Worker secrets and variables**, none of them set today:

| name | meaning |
| --- | --- |
| `MOONETIX_ENABLED` | the integration may accept signed callbacks |
| `MOONETIX_POSTBACK_KEY` | the postback secret key (Worker secret, never in the repo) |
| `MOONETIX_LIVE` | the owner has approved real traffic |
| `MOONETIX_APP_ID` | the offerwall's App ID, used to build the wall link |
| `MOONETIX_LINK_SALT` | the link hash salt, a different secret from the postback key |
| `MOONETIX_ENFORCE_IP_ALLOWLIST` | also refuse callbacks from other addresses |
| `MOONETIX_IP_ALLOWLIST` | defaults to the two published addresses: `187.124.177.111`, `2a02:4780:79:782c::1` |

**The wall link** is built on the server, because the salt must never reach a
browser: `moonetixWallUrl({ appId, userId, salt })` returns
`https://wall.moonetix.com/<appId>?user_id=<id>&hash=<HMAC-SHA256(user_id, salt)>`.
Its own published vector (`user_123` with `example_salt`) is pinned in the same
test file.

**What still needs the owner:** an account, an offerwall, a postback key, the
decision to accept Moonetix's publisher terms, and the live flag. None of that
can be done from here.
