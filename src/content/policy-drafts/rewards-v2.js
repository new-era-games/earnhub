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


const EN_SECTION_5 = {
  h: '5. Withdrawal minimums and fees',
  p: [
    'Withdrawals are closed for users today. The manual withdrawal system has been built and tested on our staging environment; it is not open to accounts on the live service.',
    'When it opens, every request is reviewed by a person and the transfer is sent by hand. The minimum is 600 Nova, the fee is 3% of the requested amount, and rewards become withdrawable after a 50-day holding period. All of these are shown before you confirm, and fees are never deducted silently.',
    'No payout provider is connected to send withdrawals automatically, and nothing on this page should be read as one working.',
  ],
};

const AR_SECTION_5 = {
  h: '5. حد السحب والرسوم',
  p: [
    'السحب مقفول للمستخدمين حاليًا. نظام السحب اليدوي اتبنى واتجرب على بيئة الاختبار (staging) بتاعتنا؛ ومش مفتوح للحسابات على الخدمة الحية.',
    'لما يفتح، كل طلب بيتراجع من شخص والتحويل بيتبعت بالإيد. الحد الأدنى 600 Nova، والرسوم 3% من مبلغ الطلب، والمكافآت بتبقى قابلة للسحب بعد فترة احتفاظ 50 يوم. كل ده بيظهر قبل ما تأكد، والرسوم عمرها ما بتتخصم فى الخفاء.',
    'مفيش مزوّد دفع متوصل عشان يبعت السحب أوتوماتيك، ومفيش حاجة في الصفحة دي تتحق إن واحد شغال.',
  ],
};

const EN_SECTION_6 = {
  h: '6. Provider conditions',
  p: [
    'Each provider has its own rules about eligible countries, allowed traffic and payment timing. A provider can refuse a completion that the platform cannot override.',
    'A provider shown as "not active" cannot be earned from at all. Integrating a provider does not activate it: an inactive provider shows no offers and can credit nothing until the platform turns it on.',
  ],
};

const AR_SECTION_6 = {
  h: '6. شروط المزوّدين',
  p: [
    'كل مزوّد عنده قواعده فى البلاد المؤهلة ونوع الترافيك وتوقيت الدفع. والمزوّد يقدر يرفض إنجاز والمنصة مش قادرة تلغى قراره.',
    'المزوّد المكتوب عليه "مش مفعّل" مش ممكن تكسب منه خالص. وربط مزوّد مش معناه تفعيله: المزوّد غير المفعّل مش بيعرض عروض ومش بيقدر يضيف أى مكافأة لحد ما المنصة تفتحه.',
  ],
};

function withSections(doc, lang, replacements) {
  const body = doc[lang];
  const sections = body.sections.map((s) => {
    const hit = Object.keys(replacements).find((prefix) => s.h.startsWith(prefix));
    return hit ? replacements[hit] : s;
  });
  return { title: body.title, summary: body.summary, sections };
}

const CURRENT = POLICY_DOCS.find((d) => d.key === 'rewards');
if (!CURRENT) throw new Error('The rewards policy is missing from POLICY_DOCS');

export const REWARDS_V2 = {
  key: 'rewards',
  version: 2,
  effectiveAt: null, // set to the approval date when it is published
  en: withSections(CURRENT, 'en', { '4.': EN_SECTION, '5.': EN_SECTION_5, '6.': EN_SECTION_6 }),
  ar: withSections(CURRENT, 'ar', { '4.': AR_SECTION, '5.': AR_SECTION_5, '6.': AR_SECTION_6 }),
  change: {
    sections: ['4. Currency and amounts', '5. Withdrawal minimums and fees', '6. Provider conditions'],
    from: 'Amounts shown in USD; withdrawals described as closed because no payout provider is connected.',
    to: 'Nova at 100 Nova = 1 USD with storage unchanged; the manual withdrawal system is built and tested on staging and stays closed to users; an integration does not activate a provider.',
  },
};

export function renderDraftBody(doc, lang) {
  const body = doc[lang];
  return body.sections.map((s) => `${s.h}\n${s.p.join('\n')}`).join('\n\n');
}
