import { POLICY_DOCS } from '../policies.js';

// The prepared, unpublished next version of the rewards policy.
//
// Only one paragraph changes: section 4 "Currency and amounts" said amounts are
// "shown in USD", which stopped being true when the interface moved to Nova. The
// replacement states the unit, the fixed ratio, and — the part a reader actually
// needs — that storage and display are separate, so nothing stored is converted.
//
// Nothing imports this into the published set: POLICY_DOCS stays at version 1
// until the owner approves, and `scripts/policy-release.mjs` is what would
// publish this draft as version 2.

const EN_SECTION = {
  h: '4. Currency and amounts',
  p: [
    'Every amount in your wallet is shown in Nova, where 100 Nova = 1 USD. Nova is the unit the interface uses to display your balance; it is not a separate currency and it is not a promise of any exchange rate beyond that fixed ratio. Internally the platform records amounts as whole numbers of cents, so no dollar balance is stored and no stored figure is converted when the display unit changes. Where a provider reports a different local currency, the platform records the provider figure alongside the credit.',
    'The platform does not apply a hidden exchange rate: what is credited is what the provider reported.',
  ],
};

const AR_SECTION = {
  h: '4. العملة والمبالغ',
  p: [
    'كل مبلغ فى محفظتك معروض بالـنوفا، و100 نوفا = 1 دولار. النوفا هى وحدة العرض اللى الواجهة بتستخدمها لرصيدك؛ ماهياش عملة منفصلة، ومفيش وعد بسعر صرف غير النسبة الثابتة دى. داخليًا المنصة بتسجل المبالغ كأعداد صحيحة من السنتات، فمفيش رصيد بالدولار متخزن، ومفيش رقم متخزن بيتحول لما وحدة العرض تتغير. ولو المزود بلّغ بعملة محلية مختلفة، المنصة بتسجل رقم المزود جنب القيد.',
    'المنصة مابتطبّقش سعر صرف مستخبى: اللى بيتقيد هو اللى المزود بلّغ بيه.',
  ],
};

function withSection(doc, lang, section) {
  const body = doc[lang];
  const sections = body.sections.map((s) => (s.h.startsWith('4.') ? section : s));
  return { title: body.title, summary: body.summary, sections };
}

const CURRENT = POLICY_DOCS.find((d) => d.key === 'rewards');
if (!CURRENT) throw new Error('The rewards policy is missing from POLICY_DOCS');

export const REWARDS_V2 = {
  key: 'rewards',
  version: 2,
  effectiveAt: null, // set to the approval date when it is published
  en: withSection(CURRENT, 'en', EN_SECTION),
  ar: withSection(CURRENT, 'ar', AR_SECTION),
  change: {
    section: '4. Currency and amounts',
    from: 'Amounts are stored in integer cents and shown in USD.',
    to: 'Nova is the display unit at 100 Nova = 1 USD; storage stays integer cents and nothing stored is converted.',
  },
};

export function renderDraftBody(doc, lang) {
  const body = doc[lang];
  return body.sections.map((s) => `${s.h}\n${s.p.join('\n')}`).join('\n\n');
}
