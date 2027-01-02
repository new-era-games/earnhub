// Frequently asked questions, answered from what the platform actually does.
// Every answer describes a real code path; nothing promises earnings, a payout
// date, or availability the platform cannot guarantee.
export const FAQ = [
  {
    id: 'how-earning-works',
    q: { en: 'How does earning work?', ar: 'إزاى الكسب بيشتغل؟' },
    a: {
      en: 'Tasks you complete are checked on the server. A reward is written to your ledger once, and only after the check passes. Provider rewards (offers and surveys) are only credited when the provider itself sends a signed callback.',
      ar: 'المهام اللى بتخلصها بتتحقق على السيرفر. المكافأة بتتكتب فى سجل المعاملات مرة واحدة، وبعد ما التحقق ينجح. مكافآت المزوّدين (عروض واستبيانات) مبتتضافش غير لما المزوّد نفسه يبعت callback موقّع.',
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
      ar: 'المزوّدين ممكن يعملوا reconciliation لمكافأة بعد كده، مثلاً استبيان اترفض أو عرض اترجع. الإلغاء بيتسجل كقيد مستقل فى السجل بمرجع المزوّد، وبيبان فى سجل معاملاتك.',
    },
  },
  {
    id: 'withdrawals',
    q: { en: 'When can I withdraw?', ar: 'أقدر أسحب إمتى؟' },
    a: {
      en: 'Withdrawals are not open today. Until they open, the endpoint refuses every request and no money moves. When they open, every request is reviewed by a person and the transfer is sent by hand, and the minimum and the fee are shown on the wallet page before you request.',
      ar: 'السحب مش مفتوح النهاردة. ولحد ما يفتح، الـendpoint بيرفض كل طلب ومفيش فلوس بتتحرك. ولما يفتح، كل طلب بيتراجع من شخص والتحويل بيتبعت بالإيد، والحد الأدنى والرسوم بيظهروا فى صفحة المحفظة قبل ما تطلب.',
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
      ar: 'كلمات السر متشفرة بـscrypt، والجلسات على السيرفر وممكن تتلغى، وكل حركة فلوس بتتكتب فى سجل معاملات بيضيف بس والداتابيز نفسها بترفض تعديله أو حذفه.',
    },
  },
  {
    id: 'who-can-join',
    q: { en: 'Who can open an account?', ar: 'مين يقدر يفتح حساب؟' },
    a: {
      en: 'Anyone aged 18 or over who can enter the agreement. One person holds one account: a second account for the same person is closed, not paid.',
      ar: 'أى حد عنده ١٨ سنة أو أكتر ويقدر يوافق على الشروط. الشخص ليه حساب واحد: الحساب التانى لنفس الشخص بيتقفل مش بيتدفعله.',
    },
  },
  {
    id: 'second-account',
    q: { en: 'Can I open a second account?', ar: 'أقدر أفتح حساب تانى؟' },
    a: {
      en: 'No. Sign-ups from one network in a short window are scored, duplicate accounts are suspended rather than paid, and a referral bonus is void if the invited account is a duplicate.',
      ar: 'لأ. التسجيلات من شبكة واحدة فى وقت قصير بتتقيّم، والحسابات المكررة بتتوقف مش بتتدفع، ومكافأة الدعوة بتلغى لو الحساب المدعو مكرر.',
    },
  },
  {
    id: 'reward-size',
    q: { en: 'Why are the rewards so small?', ar: 'ليه المكافآت صغيرة كده؟' },
    a: {
      en: 'A reward comes out of what an advertiser or a provider actually paid for that completion, minus the platform share. Most completions are worth a few Nova, so most rewards are small. A site quoting dollars per click is not describing this business.',
      ar: 'المكافأة بتطلع من اللى المعلن أو المزوّد دفعه فعلاً عن الإنجاز، بعد نصيب المنصة. معظم الإنجازات بتساوى كام نوفا، فمعظم المكافآت صغيرة. أى موقع بيقول دولارات على الضغطة مش بيوصف الشغلانة دى.',
    },
  },
  {
    id: 'daily-cap',
    q: { en: 'Is there a daily earning limit?', ar: 'فيه حد أقصى للكسب اليومى؟' },
    a: {
      en: 'Yes. An account can earn up to a daily cap, set on the server. A completion that would cross the cap is refused before it is credited, and the limit resets the next day.',
      ar: 'أيوه. الحساب بيقدر يكسب لحد سقف يومى متحدد على السيرفر. أى إنجاز هيعدّى السقف بيترفض قبل ما يتضاف، والسقف بيترجع من أول اليوم اللى بعده.',
    },
  },
  {
    id: 'hold-period',
    q: { en: 'Why is there a hold before a reward can be withdrawn?', ar: 'ليه فيه فترة احتفاظ قبل ما المكافأة تتسحب؟' },
    a: {
      en: 'A reward becomes withdrawable 50 days after it was earned. Providers can reverse a conversion weeks later, and the hold is what lets that reversal land before money leaves. The wallet shows the withdrawable amount, not only the balance.',
      ar: 'المكافأة بتبقى قابلة للسحب بعد ٥٠ يوم من كسبها. المزوّدين ممكن يرجّعوا تحويل بعد أسابيع، والاحتفاظ هو اللى بيسمح بالإرجاع ده قبل ما فلوس تخرج. المحفظة بتعرض المبلغ القابل للسحب، مش الرصيد بس.',
    },
  },
  {
    id: 'minimum-amount',
    q: { en: 'Why is there a minimum withdrawal?', ar: 'ليه فيه حد أدنى للسحب؟' },
    a: {
      en: 'The current minimum is 600 Nova per request (100 Nova = 1 US dollar). A transfer costs the platform money on every hop, so a very small payout would be eaten by its own fees. The operator can change the minimum, and the wallet always shows the live figure.',
      ar: 'الحد الأدنى الحالى ٦٠٠ نوفا للطلب (١٠٠ نوفا = ١ دولار). التحويل بيكلّف المنصة فى كل خطوة، فالدفعة الصغيرة جداً بتتاكل فى رسومها. المشغّل يقدر يغيّر الحد الأدنى، والمحفظة بتعرض الرقم الحالى دايماً.',
    },
  },
  {
    id: 'fees',
    q: { en: 'Are there fees?', ar: 'فيه رسوم؟' },
    a: {
      en: 'A withdrawal carries a fee of 3% of the amount, shown before you confirm, and it is taken from the amount you request. Earning a reward costs nothing, and there is nothing to buy to use the platform.',
      ar: 'السحب عليه رسوم ٣٪ من المبلغ، بتظهر قبل ما تأكد، وبتتخصم من المبلغ اللى بتطلبه. كسب المكافأة مفيهوش رسوم، ومفيش حاجة تشتريها عشان تستخدم المنصة.',
    },
  },
  {
    id: 'what-data',
    q: { en: 'What data does EarnHub keep about me?', ar: 'EarnHub بتحتفظ بإيه عنى؟' },
    a: {
      en: 'Your email, display name, country, a password hash, session records, your ledger entries, your withdrawal requests and the provider events behind them. The Privacy Policy lists each one and how to request a copy or a deletion.',
      ar: 'إيميلك، واسمك الظاهر، وبلدك، والـhash بتاع كلمة السر، وسجلات الجلسات، وقيود سجل المعاملات، وطلبات السحب، وأحداث المزوّدين اللى وراها. سياسة الخصوصية بتعدّد كل واحد وإزاى تطلب نسخة أو حذف.',
    },
  },
  {
    id: 'close-account',
    q: { en: 'Can I close my account?', ar: 'أقدر أقفل حسابى؟' },
    a: {
      en: 'Yes, through a support ticket. The account is closed and its sessions end, but the ledger entries stay: the ledger is the financial record and the database refuses to delete an entry. Ask for the account to be suspended if you want it to stop immediately.',
      ar: 'أيوه، عن طريق تذكرة دعم. الحساب بيتقفل وجلساته بتنتهى، بس قيود سجل المعاملات بتفضل: هو السجل المالى والداتابيز بترفض حذف أى قيد. لو عايزه يقف على طول اطلب إيقاف الحساب.',
    },
  },
  {
    id: 'password-recovery',
    q: { en: 'I forgot my password. What now?', ar: 'نسيت كلمة السر. أعمل إيه؟' },
    a: {
      en: 'Open “Forgot your password?” on the sign-in screen and enter your email: a reset link is sent to it and it works once, for a limited time. A password is never sent to you in plain text, and every reset ends the sessions that were open.',
      ar: 'افتح “نسيت كلمة السر؟” من شاشة الدخول واكتب إيميلك: بيوصلك لينك لإعادة التعيين، وبيشتغل مرة واحدة ولمدة محدودة. وكلمة السر عمرها ما بتتبعت لك نص صريح، وأى إعادة تعيين بتنهى الجلسات المفتوحة.',
    },
  },
  {
    id: 'support-time',
    q: { en: 'How long does support take?', ar: 'الدعم بياخد وقت قد إيه؟' },
    a: {
      en: 'No fixed response time is promised. A ticket stays open until it is resolved, and the answer is in the thread so you can follow it. A ticket that names the provider reference is answered faster than one that does not.',
      ar: 'مفيش وقت رد ثابت موعود بيه. التذكرة بتفضل مفتوحة لحد ما تتحل، والرد بيبقى فى المحادثة عشان تتابعه. التذكرة اللى فيها مرجع المزوّد بتتجاب أسرع من اللى مفيهاش.',
    },
  },
];

export function faqFor(lang) {
  const l = lang === 'ar' ? 'ar' : 'en';
  return FAQ.map((item) => ({ id: item.id, question: item.q[l], answer: item.a[l] }));
}
