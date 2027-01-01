# Privacy policy: the provider paragraph, proposed version 3

**Nothing here is published.** `src/content/policies.js` still serves privacy
version 2, effective 2026-12-30, and no user is asked to accept anything.

## What is wrong today

Section 4 is titled "Sharing with reward providers (BitLabs and Prodege)" and its
first sentence says "Our current provider is BitLabs, a platform operated by
Prodege, LLC."

Both halves are inaccurate as of today:

- **No provider is active.** Activation needs both a switch and a secret in the
  Worker. BitLabs, CPX and Moonetix have neither. Offerwall.GG has its staging
  switch on (`OFFERWALLGG_ENABLED=true` in `wrangler.toml`, for end-to-end tests)
  but no secret and no live flag, so it cannot offer a task or credit one: the
  adapter reports `not_active`. On production no switch is on at all. No traffic
  leaves the platform and no task can be earned from any provider today.
- **The platform integrates four adapters**, not one: BitLabs, CPX Research,
  Offerwall.GG and Moonetix. Naming one of them as "our current provider" tells a
  reader that their data goes to a company it does not go to, and hides the ones
  that would receive it if they were switched on.

A privacy page that names the wrong recipient of personal data is the first thing
a provider's compliance team or a regulator reads. This is a factual correction,
not a policy change of substance: the sharing behaviour described in the rest of
section 4 (a random per-account identifier plus the task identifier, never an
email, name or password) is accurate and stays.

## Proposed text, English

> **4. Sharing with reward providers**
>
> Some earning tasks come from an external reward provider. The platform is built
> to work with more than one provider, and the integration of a provider does not
> mean that provider is active: a provider is only active when it is switched on
> for this deployment, and the Offers screen shows which providers, if any, are
> active at that moment. **Today no provider is active, so no data is sent to any
> provider and no task from a provider can be completed.**
>
> When a provider is activated, this page is updated before the first task is
> offered, and it names that provider, what is sent to it, and what it reports
> back. What is sent is a random user identifier for your account together with
> the task identifier. That identifier is not your email address, your display
> name or your password, and on its own it does not identify you as a person. The
> provider reports back only whether a task was completed, rejected or reversed,
> and the amount it credits.
>
> This sharing only happens after you accept this policy. You can stop it at any
> time by not opening provider tasks, and the rest of the platform keeps working.
> Stopping it does not cancel rewards already credited for tasks you completed.

## Proposed text, Arabic

> **٤. المشاركة مع مزوّدى المكافآت**
>
> فيه مهام كسب بتيجى من مزوّد خارجى. المنصة مبنية تشتغل مع أكتر من مزوّد، وتكامل
> مزوّد مش معناه إنه مفعّل: المزوّد يبقى مفعّل بس لما يتفتح على النشرة دى، وصفحة
> العروض بتوريك مين مفعّل دلوقتى. **النهاردة مفيش أى مزوّد مفعّل، فمفيش بيانات
> بتتبعت لأى مزوّد ومفيش مهمة من مزوّد ممكن تتكسب.**
>
> لما يتفعّل مزوّد، الصفحة دى بتتحدث قبل ما أول مهمة تتعرض، وبتكتب اسم المزوّد
> والبيانات اللى بتتبعتله واللى بيرجعها. اللى بيتبعت هو معرّف مستخدم عشوائى خاص
> بحسابك مع معرّف المهمة. المعرّف ده مش بريدك ولا اسمك ولا كلمة السر، وهو لوحده مش
> بيعرّف عنك كشخص. والمزوّد بيرجع بس إن المهمة اتكملت ولا اترفضت ولا اتعكست،
> والمبلغ اللى بيتقيد.
>
> المشاركة دى بتحصل بس بعد ما تقبل السياسة. وتقدر توقفها فى أى وقت بأنك ماتفتحش
> مهام مزوّدين، وباقى المنصة بتفضل شغالة. إيقافها مش بيلغى مكافآت اتقيدت خلاص عن
> مهام خلصتها.

## The exact change, if it is approved

`src/content/policies.js`, privacy document: `version: 2` → `3`, a new
`effectiveAt`, the English section 4 heading and first paragraph replaced, and
the Arabic equivalent. Nothing else in the document changes. The release path is
the one that already exists: `scripts/policy-release.mjs`, which writes the new
version and keeps the old one readable.

## The rule this creates

Once a provider is switched on, the privacy page must name it **before** the
first task is offered. That order is the whole point of the paragraph. A launch
gate for it is in `docs/LAUNCH-CHECKLIST.md`, and the withdrawal equivalent is
already enforced by a test (`test/ops-switches.test.js`).

## Why not simply delete the provider section

Because the platform does send a per-account identifier to a provider when one is
active, and a privacy page that stays silent about a real disclosure is worse than
one that names the wrong company.
