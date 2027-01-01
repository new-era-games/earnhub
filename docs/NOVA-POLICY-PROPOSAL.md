# Nova in the policies: proposed wording, not applied

The platform shows every amount in **Nova**, at **100 Nova = 1 USD**, while the
ledger stores integer cents. One sentence in a published policy still describes
the old display ("shown in USD"), and it is the only place in the six policy
documents that mentions a currency unit.

Nothing here has been published. The policy version is unchanged, no effective
date moved, and no user has been asked to accept anything.

## Where the conflict is

`src/content/policies.js`, document `rewards`, version 1, section 4
"Currency and amounts", first paragraph:

> Amounts are stored in integer cents and shown in USD. Where a provider reports
> a different local currency, the platform records the provider figure alongside
> the credit.

The second half is still true. The first half is not: the interface shows Nova.

## Proposed replacement, English

> Every amount in your wallet is shown in **Nova**, where **100 Nova = 1 USD**.
> Nova is the unit the interface uses to display your balance; it is not a
> separate currency and it is not a promise of any exchange rate beyond that
> fixed ratio. Internally the platform records amounts as whole numbers of
> cents, so no dollar balance is stored and no stored figure is converted when
> the display unit changes. Where a provider reports a different local currency,
> the platform records the provider figure alongside the credit.

## Proposed replacement, Arabic

> كل مبلغ فى محفظتك معروض بالـ**نوفا**، و**100 نوفا = 1 دولار**. النوفا هى وحدة
> العرض اللى الواجهة بتستخدمها لرصيدك؛ ماهياش عملة منفصلة، ومفيش وعد بسعر صرف
> غير النسبة الثابتة دى. داخليًا المنصة بتسجل المبالغ كأعداد صحيحة من السنتات،
> فمفيش رصيد بالدولار متخزن، ومفيش رقم متخزن بيتحول لما وحدة العرض تتغير. ولو
> المزود بلّغ بعملة محلية مختلفة، المنصة بتسجل رقم المزود جنب القيد.

The same two paragraphs go into section 4 as `p[0]`; `p[1]` ("The platform does
not apply a hidden exchange rate…") stays exactly as it is.

## Why the wording is shaped this way

- It states the ratio and the unit without claiming Nova is money.
- It separates *display* from *storage*, which is the fact a reader needs: the
  stored value does not change when the label does.
- It keeps the existing promise that the platform applies no hidden rate.
- It says nothing about payouts, fees or minimums, so it changes no money rule.

## What applying it costs

A policy edit is not cosmetic. `src/services/policies.js` publishes each
document by `(key, version)` and records each user's acceptance per version, so:

1. `version` on the `rewards` document must go from `1` to `2` and
   `effectiveAt` must be set to the day it is published.
2. Every user who accepted version 1 is asked to accept version 2 before they
   continue earning (the acceptance prompt is the existing mechanism, not a new
   one).
3. Version 1 stays readable and the acceptance history stays intact.

That is the reason it is not applied here: it forces every existing user through
a re-acceptance, which is the owner's call, not an engineering one.

## The exact patch, if it is approved

```
src/content/policies.js, rewards document:
  version: 1  ->  2
  effectiveAt: '2026-12-30'  ->  <the approval date>
  section '4. Currency and amounts', p[0]  ->  the paragraph above (EN and AR)
```

Then `npm test`, merge, deploy, and confirm `GET /api/policies/rewards` returns
version 2 with both languages, and that a user who accepted version 1 is asked
once, not repeatedly.

## If it is not approved

Nothing breaks: the sentence keeps describing an older display, and the
interface keeps showing Nova. The mismatch is a wording debt, not a defect in
how money is stored or paid.
