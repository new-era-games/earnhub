# Withdrawal wording that will still be true after withdrawals open

**Nothing here is published.** Terms v2 and Rewards v1, both effective
2026-12-30, still carry the current wording.

## The problem

Two published paragraphs describe withdrawals in the present tense:

| document | section | the sentence |
| --- | --- | --- |
| Terms v2 | 6. Withdrawals | "Withdrawals are not open today. No payout provider is connected, so the withdrawal endpoint refuses every request and no money moves." |
| Rewards v1 | 5. Withdrawal minimum and fees | "Withdrawals are closed today: no payout provider is connected and the endpoint refuses every request." |

Both are true right now and are enforced by code: `WITHDRAWALS_ENABLED=false`,
and `POST /api/withdrawals` answers 409 `WITHDRAWALS_DISABLED` before it looks at
the amount. They become false the moment the switch is flipped, and a user who
reads them afterwards is right and we are wrong.

The FAQ entry "When can I withdraw?" is already written the durable way ("open
when a payout provider is connected and the owner has verified liquidity") and
needs no change. The wallet screen shows its closed note from the live switch, not
from a hardcoded claim, so it flips with the deployment.

## Proposed wording, English

Terms 6, first paragraph:

> Withdrawals are closed on this deployment. While they are closed, the
> withdrawal endpoint refuses every request and no money moves. Withdrawals open
> only after an official announcement on this page and on the wallet page; until
> that announcement appears, any claim that withdrawals are open is not true.

Terms 6, second paragraph (unchanged in substance, made independent of timing):

> Whether withdrawals are open or closed, the minimum amount and any fee are shown
> on the wallet page before you confirm. A request reserves the amount from your
> available balance; a rejection returns it in full.

Rewards 5, first paragraph:

> Withdrawals are closed on this deployment, and the withdrawal endpoint refuses
> every request until they are opened by an official announcement on the wallet
> page. Nothing you earn is lost while they are closed: it stays in your ledger.

## Proposed wording, Arabic

الشروط، البند ٦، الفقرة الأولى:

> السحب مقفول على النشرة الحالية. ولحد ما يتفتح، الـendpoint بيرفض كل طلب ومفيش
> فلوس بتتحرك. السحب بيتفتح بس بعد إعلان رسمى فى الصفحة دى وفى صفحة المحفظة، وأى
> كلام قبل الإعلان ده إن السحب فتح مش صحيح.

الشروط، البند ٦، الفقرة الثانية:

> سواء السحب مفتوح أو مقفول، الحد الأدنى وأى رسوم بيظهروا فى صفحة المحفظة قبل ما
> تأكد. والطلب بيحجز المبلغ من رصيدك المتاح، والرفض بيرجّعه بالكامل.

المكافآت، البند ٥، الفقرة الأولى:

> السحب مقفول على النشرة الحالية، والـendpoint بيرفض كل طلب لحد ما يتفتح بإعلان
> رسمى فى صفحة المحفظة. واللى بتكسبه مش بيضيع وهو مقفول: بيفضل مسجل فى سجلك.

## Why this shape

- It describes the state of *this deployment*, not a date. A date we miss is a
  broken promise; a state is either true or not.
- It never names a payout method, because which of the six routes goes live first
  is not decided.
- It keeps the two promises that must survive either state: the minimum and fee
  are shown before confirming, and a rejection returns the money in full.

## The order that must not be reversed

1. Owner approves the wording.
2. `scripts/policy-release.mjs` publishes Terms v3 and Rewards v2.
3. Only then `WITHDRAWALS_ENABLED=true`.

`test/ops-switches.test.js` holds the other direction: it fails if the default
switch ever becomes `true` while the published text still says withdrawals are
closed. So the code cannot quietly get ahead of the policy.
