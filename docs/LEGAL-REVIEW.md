# Preliminary legal and commercial review

**This is not legal advice and does not replace a lawyer.** It is an engineer's
read of the six published documents against what the code actually does, done to
find statements that are wrong, statements that will become wrong, and gaps that
carry commercial risk. Nothing here has been published: no policy version moved,
no effective date changed, and no user has been asked to accept anything.

The documents reviewed: Terms (v2), Privacy (v2), Anti-fraud (v1), Rewards (v1),
Referral (v1), Support and appeals (v2), all effective 2026-12-30.

## What is accurate, and unusually careful

- **Eligibility and identity**: 18+, one account per person, no transfers of
  accounts. Matches the signup code (no age field is collected, so this rests on
  the declaration at signup — see risk R4).
- **How earning works** (§4) matches the code exactly: server verification, signed
  provider callbacks only, append-only ledger, no stored balance that can drift.
- **Reversals** (§5) match: a reversal is its own ledger entry with the provider
  reference, visible in the statement, and appealable.
- **Suspension** (§8) matches: a restriction records a reason, notifies the user,
  and never confiscates legitimately earned rewards. The code cannot reverse a
  reward without a written reason.
- **Anti-fraud** (§1–§4) matches: flags are evidence, a person decides, appeals
  within 30 days, and the detection method is not exposed in the reason text.
- **No guaranteed earnings** (§11) is stated in three places and is consistent
  with the provider-dependent reality.

## Findings

### F1 — Privacy §4 names a provider that is not active (factual inaccuracy)

The page says "Our current provider is BitLabs, a platform operated by Prodege,
LLC." Today **no provider is active**: every provider is off, no traffic is sent,
and the platform also carries adapters for Offerwall.GG, CPX Research and
Moonetix. A published privacy page naming one provider as current is inaccurate
the moment another is switched on, and it names a company whose terms the owner
has not accepted for this deployment.

Proposed replacement (EN):

> Some earning tasks come from an external reward provider. The provider in use at
> any time is shown on the Offers screen and named here when it changes: today no
> provider is active, so no data is shared with any provider. When a provider is
> activated, this page is updated before the first task is offered, and the
> provider's name, what is sent to it, and what it reports back are listed here.

Proposed replacement (AR):

> بعض مهام الكسب بتيجى من مزود مكافآت خارجى. المزود المستخدم فى أى وقت بيظهر فى
> صفحة العروض وبيتسمى هنا لما يتغير: دلوقتى مفيش مزود مفعّل، فمفيش أى بيانات بتتشارك
> مع أى مزود. لما يتم تفعيل مزود، الصفحة دى بتتحدث قبل ما أول مهمة تتعرض، وبيتكتب
> هنا اسم المزود والبيانات اللى بتتبعتله واللى بيرجعه.

Commercial reason it matters: a privacy page that names the wrong recipient of
personal data is the kind of statement a regulator or a provider's compliance
team reads first.

### F2 — "Withdrawals are not open today" becomes false the day they open

Terms §6 and Rewards §5 both state, in the present tense, that withdrawals are
closed and the endpoint refuses every request. That is true today and the code
enforces it (409 on every attempt). It is also a **launch dependency**: opening
withdrawals without republishing these two documents would leave the terms
contradicting the product, and the first user to read them would be right.

Proposed shape for the sentence that replaces it (EN):

> Withdrawals are open for the methods listed on the wallet page. The minimum and
> any fee are shown before you confirm; a request reserves the amount from your
> available balance, and a rejection returns it in full. A payout is only recorded
> with a reference from the payment provider.

Order of operations when the owner decides to open: publish Terms and Rewards with
that wording first, then flip `WITHDRAWALS_ENABLED`, never the other way round.

### F3 — Retention is described more broadly than it is implemented

Privacy §5 says account and ledger records are kept while the account exists and
afterwards as long as accounting and anti-fraud rules require. True. It says
nothing about the automated housekeeping that now runs: sessions expired over a
week ago, verification and reset tokens expired or consumed over a week ago, and
notifications read over 180 days ago are deleted by the scheduled sweep. None of
that is personal data a user would expect to keep, but the page should say it:

> Sessions, one-time links and read notifications are deleted automatically after
> a short period; the ledger, your acceptances and your tickets are kept.

### F4 — A breach-notification promise with no written process

Privacy §7 promises that affected users are notified if a breach affects personal
data. The promise is right; the process behind it did not exist. An incident
runbook section has been added to `docs/RUNBOOK.md` covering what to preserve,
who decides, and how users are told.

### F5 — Governing law needs a lawyer, not an engineer

Terms §12 says the terms are "intended to be governed by the laws of the Arab
Republic of Egypt, including consumer protection and personal data rules". That is
a sensible default for an Egyptian individual publisher, and it is the one clause
in the set that a lawyer should read before launch. An engineer cannot settle
jurisdiction, consumer-rights waivers or dispute fora.

## Risks that are commercial rather than textual

| # | risk | why it matters | who can close it |
| --- | --- | --- | --- |
| R1 | A provider's own terms are stricter than ours (incentivized traffic, VPN, country lists) | a provider can withhold payment for traffic it dislikes, and the user still expects to be paid | owner, by reading each provider's terms before activation |
| R2 | The platform pays users before the provider settles | coverage is enforced in code, but a provider that never pays turns a funded reserve into a loss | owner, by funding the reserve and watching settlement |
| R3 | Referral farming across networks | same-network referrals are now flagged, not blocked, because blocking is a money rule | owner, if he wants the bonus withheld in those cases |
| R4 | Age is declared, not verified | an under-18 user can sign up | owner, if he wants verification |
| R5 | No company entity | the terms say so plainly; some providers require a registered business to approve a placement | owner |

## What is deliberately not done here

No policy text was published, no version bumped, no acceptance forced, and no
statement in this document is a legal opinion. F1, F2 and F3 are wording changes
waiting for the owner's approval; F4 is an operational gap that has been closed in
the runbook; F5 is for a lawyer.
