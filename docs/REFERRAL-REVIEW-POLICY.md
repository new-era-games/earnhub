# Referrals from one network: signal, review, and what never happens

The question this answers: two accounts that sign up from the same address refer
each other. That is the shape of a farm, and it is also the shape of two brothers
on one home connection. The platform must not treat the second as the first.

## What the code does today

`maybeRewardReferrer` in `src/services/tasks.js`:

1. Checks the invited account actually earned something server-verified. No
   earning event, no bonus.
2. If the referrer's signup address equals the invited account's signup address,
   writes an `activity_log` row: kind `referral_same_network`, severity `high`,
   with both user ids and the address.
3. **Then pays the bonus anyway.** The signal is evidence for a person, not a
   verdict. Nothing is deducted, withheld or reversed by the signal.
4. Writes `referral_reward_posted` (severity `info`) when the credit lands, so the
   queue shows both the suspicion and what actually happened.

Both halves are tested: `test/referrals.test.js` proves a same-network pair is
flagged **and** paid, and `test/redteam.test.js` proves a farm of accounts from one
network cannot collect more than one bonus per invited account.

## What a person does with the signal

1. Open Fraud alerts in the admin panel. Filter on `referral_same_network`.
2. Read the pair: signup times, addresses, whether the invited account earned
   through a provider callback or only through the free starter task, and whether
   either account has other high-severity signals.
3. Choose one of four outcomes, and write the reason:
   - **No action.** Shared household or shared mobile network. Close the signal
     with a note. The bonus stays.
   - **Watch.** Leave the bonus, note the pair, and let later signals decide.
   - **Ask for proof.** A support ticket to the referrer asking for a human
     explanation. The bonus is not touched while this is open.
   - **Restrict the account.** Only with a written reason and only for evidence
     beyond the shared address, such as identical device fingerprints, impossible
     timing, or a provider's own rejection naming the account. This is a money
     decision, so it is the owner's, and it is appealable under the anti-fraud
     policy within 30 days.
4. Every outcome is an audit-log entry. There is no silent restriction.

## What never happens

- No automatic block, ban or bonus reversal for a shared network. Ever.
- No silent deduction: a reversed bonus is its own ledger entry with a reason the
  user can read and appeal.
- No punishment invented by an engineer. A new penalty rule is a policy change and
  a money rule; both are the owner's.

## Why the signal is still worth having

A farm of fifty accounts on one home router will produce fifty of these signals in
a day, and a household of two produces one. The queue's job is to make the
difference visible to a human before it becomes an expensive pattern, not to
decide it in SQL.
