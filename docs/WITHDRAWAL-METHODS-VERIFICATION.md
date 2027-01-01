# The six payout methods: what each needs before it can be switched on

The platform ships six methods, all in state `disabled` or `untested`, and none
of them has ever carried a real transfer. A method cannot reach `live` without a
recorded test reference: `last_test_reference` and `last_tested_at` are required
by the state machine, so the interface can never show a route as available
before someone actually sent money through it.

Nothing in this document has been executed. It is the checklist and the test
script for the day the owner decides to open withdrawals.

## The states, and what they mean

| state | meaning | who moves it |
| --- | --- | --- |
| `disabled` | not offered to anyone | admin, with a reason |
| `untested` | configured (fee, minimum, limits set from the provider's own numbers) but never proven with a real transfer | admin |
| `live` | proven with a real send and a real receive, then switched on by hand | admin |

A method with no configured fee or limit cannot even reach `untested`, so an
unset fee can never be read as "free".

## Per method

### 1. `eg_vodafone_cash` — Vodafone Cash (EGP, Egypt)

- **Destination:** an Egyptian mobile number, 11 digits starting `010`, `011`,
  `012` or `015`. Validated on the way in.
- **Before `untested`:** fee and minimum in EGP from Vodafone Cash's own
  published wallet-transfer tariff; the maximum per transfer; the daily cap of
  the sending wallet.
- **Test that must be recorded:** send the minimum to a second wallet the owner
  controls, from the platform's own wallet. Evidence: the transfer reference, the
  amount received, the fee actually charged, the timestamp.
- **Risks:** the fee is charged to the sender or the receiver depending on the
  wallet tier; a wrong assumption here underpays the user. Confirm with one real
  transfer, not with the tariff page alone.

### 2. `eg_instapay` — InstaPay to a wallet or a phone (EGP, Egypt)

- **Destination:** an InstaPay address (IPA) or an Egyptian mobile number,
  depending on the route the owner's bank exposes.
- **Before `untested`:** the fee, the minimum, the per-transaction limit, and
  which of the two destination forms the owner's account can actually send to.
- **Test that must be recorded:** one transfer of the minimum to the owner's own
  InstaPay address. Evidence: the InstaPay reference, the amount, the fee.
- **Risks:** InstaPay limits are per bank, not per platform; the limit that
  matters is the one on the sending account.

### 3. `eg_instapay_bank` — InstaPay to a local bank account (EGP, Egypt)

- **Destination:** an IBAN or an account number plus the bank name.
- **Status today:** blocked in the database with the reason "Waiting for InstaPay
  to confirm that the bank-transfer route is supported". That block is deliberate:
  it is not a configuration gap.
- **Before `untested`:** InstaPay's written confirmation that the route exists for
  the owner's account type, plus the fee and the limit.
- **Test that must be recorded:** the minimum to the owner's own bank account,
  with the bank statement line as evidence.
- **Risks:** a bank-transfer route that silently fails leaves a user waiting for
  money that was never sent; that is why it stays blocked until confirmed.

### 4. `usdt_bybit` — USDT via Bybit (crypto, global)

- **Destination:** a TRC20 or ERC20 address, validated against the network's
  shape. A mismatch between the chosen network and the address shape is refused
  before anything is created.
- **Before `untested`:** the network fee Bybit charges for each network, the
  minimum withdrawal, and the confirmations required.
- **Test that must be recorded:** the minimum on each network to an address the
  owner controls. Evidence: the transaction hash and the amount received.
- **Risks:** a TRC20 address sent on ERC20 is unrecoverable. The network is part
  of the destination, not a hint.

### 5. `usdt_faucetpay` — USDT via FaucetPay (crypto, global)

- **Destination:** a FaucetPay account (email or username), validated.
- **Before `untested`:** FaucetPay's minimum, its fee, and whether it pays USDT on
  TRC20 only.
- **Test that must be recorded:** the minimum to the owner's FaucetPay account,
  with the internal transaction id as evidence.
- **Risks:** FaucetPay is a custodial wallet; the user's balance there is a
  promise by FaucetPay, not by this platform.

### 6. `usdt_binance` — USDT via Binance (crypto, global)

- **Destination:** a TRC20, ERC20 or BEP20 address, validated per network.
- **Before `untested`:** the per-network fee, the minimum, and the memo/tag rule
  (USDT needs no memo, but the address must be the right network).
- **Test that must be recorded:** the minimum on one network to an address the
  owner controls. Evidence: the transaction hash.
- **Risks:** same as Bybit: the network is part of the address.

## The order that must be followed

1. Fill fee, minimum, maximum, ETA and instructions from the provider's own
   published numbers. Never from memory and never from a guess.
2. Move the method to `untested` (the API refuses without those fields).
3. Send one real transfer of the minimum, to an account the owner controls.
4. Record the reference with the test (`last_test_reference`), which is what the
   state machine requires before `live`.
5. Move it to `live` only after the money arrived and the fee matched.
6. Only then consider opening withdrawals globally.

## What is automated today

- Address shape validation per network, including the TRC20/ERC20/BEP20 refusal.
- The state machine: no `live` without a test reference, no `untested` without a
  fee and a minimum.
- The refusal of every withdrawal while the global switch is off (409).
- The fee and minimum shown before a user confirms.

## What needs a human with money

Steps 3 and 5 above, for each of the six methods. That is six real transfers of
the minimum, and it is the owner's money and the owner's decision.

## A safe test protocol for each of the six routes

Rules for every one of them, before anything else:

- **No real transfer happens in a test.** Each protocol below ends at the point
  where money would leave, and records the reference the provider *would* receive.
- The platform never pays by itself: an admin approves, and a payout is recorded
  with a provider reference. A test uses a reference that is visibly a test.
- The minimum amount is the test amount, so a mistake costs the least.
- After each test, `scripts/audit-ledger.mjs` must show the account's balance
  unchanged apart from the intended entries.

| # | method | beneficiary check | fee and limits to confirm | failure states to force | proof of payment |
| --- | --- | --- | --- | --- | --- |
| 1 | `eg_vodafone_cash` (mobile wallet, EGP) | a phone number in the Egyptian format; the wallet name must match the account holder | fee 0.1% min 0.50 max 20 EGP; 70,000 EGP per transfer, 120,000/day, 400,000/month (source: instapay.eg, to be confirmed for wallets) | wrong-length number, a number that is not registered, a wallet at its daily limit | the provider's SMS reference plus a screenshot of the transfer, stored against the withdrawal id |
| 2 | `eg_instapay` (instant payment, EGP) | an InstaPay address (IPA) or a linked phone; the receiving name must match | same fee and limits as above | an IPA that does not exist, a bank that is down, a transfer that stays pending past the stated ETA | the InstaPay reference from the bank statement |
| 3 | `eg_instapay_bank` (bank transfer, EGP) | IBAN plus the account holder's name; the name must match the account | same fee and limits; **blocked in the panel** until InstaPay confirms the route | an IBAN that fails its checksum, a closed account, a name mismatch | the bank's own transfer receipt |
| 4 | `usdt_bybit` (USDT, any country) | a wallet address plus the network the user explicitly confirmed (TRC20 or ERC20) | network fee paid by us; confirm Bybit's minimum withdrawal and its own fee | a wrong-network address, a dust amount under the exchange minimum, a frozen account | the exchange's transaction hash |
| 5 | `usdt_faucetpay` (USDT, any country) | a FaucetPay username or email | FaucetPay's minimum and fee; confirm the receiving currency | a username that does not exist, a currency mismatch | the FaucetPay transaction id |
| 6 | `usdt_binance` (USDT, any country) | an address plus the network (TRC20, ERC20 or BEP20) | Binance's minimum and fee per network | a BEP20 address sent as ERC20 (the guard must refuse before sending), a memo-required network | the exchange's transaction hash |

### The safe sequence per method

1. Admin moves the method to `configured` with its fee, minimum and expected time.
2. Admin records a **test transfer reference** and moves it to `tested`. The panel
   refuses `live` without that reference (`test/activation-guards.test.js`).
3. One test withdrawal at the minimum amount, to the owner's own destination,
   approved by the admin, and a payout recorded with a reference that starts
   `TEST-`.
4. Check the ledger: the hold, the reserved move, the payout record, the fee line.
5. Reverse the test in the ledger with a written reason, so the owner's balance is
   where it started.
6. Only then move that one method to `live`, and only that one.

### What is verified today, without a transfer

- The state machine refuses `live` without a recorded test reference.
- A payout is refused when the platform reserve does not cover it (`NOT_FUNDED`).
- A crypto payout is refused when the network being paid does not match the one
  the user confirmed.
- The fee is a setting, shown before confirmation, and never deducted silently.
- Withdrawals stay closed on this deployment regardless of a method's state.

Everything else in the table above needs the owner's own accounts and one real
minimum transfer per route. That is the item in the launch checklist, and it is
the last thing between "ready" and "open".
