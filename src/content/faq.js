// Frequently asked questions, answered from what the platform actually does.
// Every answer describes a real code path; nothing promises earnings, a payout
// date, or availability the platform cannot guarantee.
export const FAQ = [
  {
    id: 'how-earning-works',
    q: { en: 'How does earning work?', ar: 'إزاى الكسب بيشتغل؟' },
    a: {
      en: 'Tasks you complete are checked on the server. A reward is written to your ledger once, and only after the check passes. Provider rewards (ads, surveys, offers) are only credited when the provider itself sends a signed callback.',
      ar: 'المهام اللى بتخلصها بتتحقق على السيرفر. المكافأة بتتكتب فى الـledger مرة واحدة، وبعد ما التحقق ينجح. مكافآت المزوّدين (إعلانات، استبيانات، عروض) مبتتضافش غير لما المزوّد نفسه يبعت callback موقّع.',
    },
  },
  {
    id: 'pending-rewards',
    q: { en: 'What does "pending" mean?', ar: 'معنى «معلّق» إيه؟' },
    a: {
      en: 'A pending reward is money the provider has reported but not confirmed. It is held in a separate bucket: you can see it, but it is not spendable and cannot be withdrawn until the provider confirms it.',
      ar: 'المكافأة المعلّقة هى فلوس المزوّد أبلغ عنها بس لسه ما أكدهاش. بتتحجز فى bucket منفصل: بتشوفها، بس مش قابلة للصرف ولا للسحب لحد ما المزوّد يأكدها.',
    },
  },
  {
    id: 'reversed-rewards',
    q: { en: 'Why was a reward reversed?', ar: 'ليه مكافأة اتلغت؟' },
    a: {
      en: 'Providers can reconcile a reward later, for example when a survey is rejected or an offer is charged back. The reversal is its own ledger entry with the provider reference, and it shows in your transaction history.',
      ar: 'المزوّدين ممكن يعملوا reconciliation لمكافأة بعد كده، مثلاً استبيان اترفض أو عرض اترجع. الإلغاء بيتسجل كقيد مستقل فى الـledger بمرجع المزوّد، وبيبان فى سجل معاملاتك.',
    },
  },
  {
    id: 'withdrawals',
    q: { en: 'When can I withdraw?', ar: 'أقدر أسحب إمتى؟' },
    a: {
      en: 'Withdrawals open when a payout provider is connected and the owner has verified liquidity. Until then the endpoint refuses the request and no money moves. The minimum and any fee are shown on the wallet page before you request.',
      ar: 'السحب بيفتح لما مزوّد تحويل يتوصل ويتأكد إن فيه سيولة. لحد ساعتها الـendpoint بيرفض الطلب ومفيش فلوس بتتحرك. الحد الأدنى وأى رسوم بيظهروا فى صفحة المحفظة قبل ما تطلب.',
    },
  },
  {
    id: 'referrals',
    q: { en: 'How do referral bonuses work?', ar: 'مكافآت الدعوة بتشتغل إزاى؟' },
    a: {
      en: 'A referral bonus posts once your invited friend completes their first server-verified task. It pays once per account, and self-referrals or duplicate accounts are not eligible.',
      ar: 'مكافأة الدعوة بتتسجل لما صاحبك المدعو يخلّص أول مهمة متحقق منها على السيرفر. بتتدفع مرة واحدة لكل حساب، والدعوة الذاتية والحسابات المكررة مش مؤهلة.',
    },
  },
  {
    id: 'missing-reward',
    q: { en: 'A reward is missing. What do I do?', ar: 'مكافأة ناقصة. أعمل إيه؟' },
    a: {
      en: 'Open a support ticket with the category "missing reward" and include the offer or survey name and when it happened. You get a reference number you can quote in follow-ups.',
      ar: 'افتح تذكرة دعم بفئة «مكافأة ناقصة» واكتب اسم العرض أو الاستبيان ووقت الحصول عليه. هتاخد رقم مرجعى تقدر تستخدمه فى المتابعة.',
    },
  },
  {
    id: 'providers-off',
    q: { en: 'Why do providers show "not active"?', ar: 'ليه المزوّدين مكتوب عليهم «مش مفعّل»؟' },
    a: {
      en: 'A provider is only active after the owner completes the provider agreement and turns it on. Until then its tasks cannot be claimed and nothing is credited from it.',
      ar: 'المزوّد بيتفعّل بس بعد ما المالك يكمّل الاتفاق معاه ويفعّله. لحد ساعتها مهامه مش قابلة للاستلام ومفيش أى مكافأة بتتضاف منه.',
    },
  },
  {
    id: 'account-security',
    q: { en: 'How is my account protected?', ar: 'حسابى محمى إزاى؟' },
    a: {
      en: 'Passwords are hashed with scrypt, sessions are server-side and revocable, and every money movement is written to an append-only ledger that the database itself refuses to edit or delete.',
      ar: 'كلمات السر متشفرة بـscrypt، والجلسات على السيرفر وممكن تتلغى، وكل حركة فلوس بتتكتب فى ledger ملحق فقط والداتابيز نفسها بترفض تعديله أو حذفه.',
    },
  },
];

export function faqFor(lang) {
  const l = lang === 'ar' ? 'ar' : 'en';
  return FAQ.map((item) => ({ id: item.id, question: item.q[l], answer: item.a[l] }));
}
