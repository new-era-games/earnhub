# Moonetix: activation, after the owner approves

Nothing here has been done. No account exists, no offerwall exists, no key is
set, no traffic has been sent, and no terms have been accepted on the owner's
behalf. This is the ordered checklist for the day he says go.

## Decision already taken

**The per-event cap stays at 10,000 cents.** Their published example credits 150
(15,000 cents) and will therefore be held for review rather than paid
automatically. That is the owner's decision of 2027-01-01 and it is pinned in a
test so it cannot drift.

## Before anything

- [ ] An account on Moonetix, owned by the owner, with his own login.
- [ ] An offerwall created for `getearnhub.pages.dev` (or the custom domain once
      it exists — the placement URL is what they check).
- [ ] The owner reads and accepts their publisher terms. Not an agent.
- [ ] Their placement approved. Until then, `MOONETIX_LIVE` stays false.

## Keys and variables

| value | where it comes from | where it goes |
| --- | --- | --- |
| postback secret key | offerwall → Postback | `wrangler secret put MOONETIX_POSTBACK_KEY` (never in the repo) |
| link hash salt | offerwall → Integration | `MOONETIX_LINK_SALT` (secret) |
| App ID | offerwall page header | `MOONETIX_APP_ID` |
| currency | offerwall settings (must be USD, 100 units per USD to match Nova) | their panel, not ours |

## The postback URL to paste into their panel

```
https://<worker-host>/api/providers/moonetix/postback?user={user_id}&tx={transaction_id}&event={event_id}&status={status}&reward={reward}&payout={payout}&offer_id={offer_id}&offer_name={offer_name}&hash={hash}
```

## Order of operations

1. Set `MOONETIX_ENABLED=true` and the key. Leave `MOONETIX_LIVE=false`.
2. `GET /api/providers` must show `moonetix` as `ready`, `live: false`.
3. In their panel, use **Send a test postback**. The transaction id starts with
   `test_`, so the platform records it and moves no money. Confirm in the admin
   Providers screen that the event appears with `test-callback`.
4. Send one real conversion from a test account the owner controls. Expect
   `credited: true` and one ledger entry with reference `moonetix:<tx>`.
5. Send it again. Expect `duplicate: true`, and the balance unchanged.
6. Send a reversal (status 2, same transaction id). Expect `reversed: true` and
   the reward taken back; send it again and expect `duplicate: true`.
7. Check the admin Finance screen: the reward's revenue is `pending` until their
   settlement arrives.
8. Only now set `MOONETIX_LIVE=true`, and only after their placement is approved.

## What to watch in the first days

- `provider_events` rows with `note` in (`unknown-status`, `amount-above-cap`,
  `non-positive-reward`, `unknown-user`, `suspended-user`): each is a callback we
  did not pay, and each is worth a look.
- `activity_log` kinds `moonetix_*`: signature failures are high severity and
  mean either a wrong key or someone poking the endpoint.
- The cap: any `amount-above-cap` on a legitimate conversion is the moment to ask
  the owner whether the cap should move.

## Rolling back

Set `MOONETIX_ENABLED=false`. The endpoint answers `503` and credits nothing;
already-credited rewards stay in the ledger, which is correct — they were paid
for by a real conversion.
