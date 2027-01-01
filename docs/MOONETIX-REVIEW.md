# Moonetix adapter: a second read of their published spec

Sources read again on 2026-12-31 and 2027-01-01:
`https://docs.moonetix.com/postbacks`, `https://docs.moonetix.com/` (quick start),
`https://moonetix.com/academy/traffic-quality/postback-security`,
`https://docs.moonetix.com/offerwall-link`, `https://moonetix.com/tools/postback-hash-checker`.

## Point by point

| their rule | what the adapter does | test |
| --- | --- | --- |
| `hash = HMAC-SHA256(tx:userId:reward:status, key)`, lowercase hex | same order, same separator, `hmacHex` | their published vector `example_key/tx_123/user_123/150/1` → `475d8e85…251fd` |
| values hashed exactly as they arrive, never reformatted | the raw strings are hashed; `moonetixToCents` runs only after the signature passes | `150` and `150.00` produce different digests |
| constant-time comparison | `safeEqualHex` | wrong signature test |
| status 1 credits, 2 reverses | `moonetixStatus`; anything else is ignored | unknown status test |
| a reversal carries the credit's transaction id | idempotency keyed on `(tx, status)` | reversal + retry tests |
| a reversal applies only to a transaction that was credited | `moonetix:tx:credited` must exist first | reversal-before-credit test |
| amounts are never negative; the status decides add or take back | a negative reward is refused as malformed; a reversal debits the credited amount | negative and zero tests |
| repeats must answer 2xx and move nothing | duplicate events return 200 `duplicate: true` | duplicate and retry tests |
| `test_` transaction ids are their dashboard tests | recorded, never credited | safe-mode test |
| `payout`, `event`, `offer_id` are unsigned | used for logs and revenue reporting only; never for the credited amount | code review + test |
| their IPs, and an IP check is a second layer | optional allowlist, off by default, `187.124.177.111` and `2a02:4780:79:782c::1` | allowlist test |
| answer 2xx within 6 seconds, they retry 5 times over 7 hours | the handler does one signature check and at most two writes | load test p95 |
| their link hash: `HMAC-SHA256(user_id, link salt)` | `moonetixLinkHash` / `moonetixWallUrl`, salt server-side only | their vector `user_123` + `example_salt` → `2d8a4aba…6ee` |

## What changed after the second read

Their contract says a repeat or anything they send that we cannot act on should
be **acknowledged**, because a 4xx makes their queue retry five times over seven
hours. Four answers used to be 4xx and are now `200` with `ignored: true`, an
audit row and an operator flag, and still no money:

| case | before | now |
| --- | --- | --- |
| unknown status | 400 | 200 `UNKNOWN_STATUS`, flagged |
| zero reward on a credit | 400 | 200 `NON_POSITIVE_REWARD`, flagged |
| reward above the platform cap | 400 | 200 `AMOUNT_ABOVE_CAP`, flagged for a person |
| unknown or suspended user | 404 / 403 | 200 `UNKNOWN_USER` / `SUSPENDED_USER`, flagged |

A missing field or a malformed amount is still a 400: that is a broken payload,
not an event to skip.

## One finding that matters before activation

Their own worked example credits **150** — in their default currency that is
150 USD, i.e. **15000 cents**, while this platform's per-event cap is
**10000 cents** (`MOONETIX_MAX_CENTS`). With the adapter as it stands, a
legitimate large conversion would be held for review rather than paid. That is
the safe default, and it is the owner's decision whether to raise the cap, and to
what, before the placement goes live. It is pinned in a test so it cannot change
by accident.

## Safe integration mode

There is no live integration and there will not be one from here. What exists:

- their published postback vector, driven through the real HTTP route, in a
  deployment with the provider off → `503`, zero ledger entries;
- the same example with the provider on → acknowledged, nothing credited;
- a `test_` transaction with a real user → `200 test: true`, and the wallet still
  reads zero on both balances.

## Still needed from the owner

An account, an offerwall, its postback secret key, the link hash salt, the App
ID, acceptance of their publisher terms, and `MOONETIX_ENABLED` / `MOONETIX_LIVE`.
The adapter cannot be switched on from this repository.
