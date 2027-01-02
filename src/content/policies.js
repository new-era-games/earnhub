// Terms and policies. Every statement here describes something the code
// actually does today. Where a fact is unknown (company registration, address,
// licence) the text carries a visible placeholder instead of an invention.
// Items that need a lawyer are listed in POLICY_REVIEW_ITEMS.

export const POLICY_DOCS = [
  {
    key: 'terms',
    version: 3,
    effectiveAt: '2027-01-02',
    en: {
      title: 'Terms of Service',
      summary: 'Who can use EarnHub, what the account rules are, and how earning, rewards and withdrawals work.',
      sections: [
        {
          h: '1. Who this agreement is between',
          p: [
            'EarnHub is operated by an individual publisher based in Egypt. No company registration, trade licence or registered address is claimed here, and none should be inferred from this page. The operator can be reached through the support page.',
            'By creating an account you agree to these terms and to the Privacy Policy. If you do not agree, do not create an account.',
          ],
        },
        {
          h: '2. Eligibility',
          p: [
            'You must be at least 18 years old, or the age of majority where you live, and legally able to enter this agreement.',
            'One person may hold one account. Accounts must not be created for, or transferred to, another person.',
            'Some reward providers have their own country restrictions. A provider may refuse a task even when your account is in good standing; that decision belongs to the provider.',
          ],
        },
        {
          h: '3. Your account and its security',
          p: [
            'You are responsible for keeping your password private and for activity under your account.',
            'Passwords are stored only as a slow hash. Sessions are held on the server and can be revoked; changing your password revokes every existing session.',
            'Tell support immediately if you believe someone else has access to your account.',
          ],
        },
        {
          h: '4. How earning works',
          p: [
            'A task is verified on the server before anything is credited. A claim that has already been paid is never paid a second time.',
            'Rewards from providers (offers and surveys) are credited only when the provider itself sends a signed callback. A provider that is not active cannot be earned from, and the interface labels it as not active.',
            'Balances are computed from an append-only ledger. No stored balance field can drift from the transaction history, and the database refuses to edit or delete a ledger entry.',
          ],
        },
        {
          h: '5. Pending, approved and reversed rewards',
          p: [
            'A reward reported by a provider but not yet confirmed is held in a pending bucket. It is visible but not spendable and cannot be withdrawn.',
            'When the provider confirms, the pending amount moves to your available balance. When the provider reverses it, the reversal is recorded as its own ledger entry with the provider reference, and your transaction history shows it.',
            'A reversal is never applied silently: it carries a reference and appears in your statement. You can open a support ticket to dispute any reversal, and a person reviews it.',
          ],
        },
        {
          h: '6. Withdrawals',
          p: [
            'Withdrawals are not open today. Until they open, the withdrawal endpoint refuses every request and no money moves.',
          'Withdrawals open only after an official announcement on this page and on the wallet page. Anything said before that announcement that withdrawals are open is not correct.',
            'When withdrawals open, every request is reviewed by a person and the transfer is sent by hand. The minimum amount and the fee are shown on the wallet page before you request. A request reserves the amount from your available balance, and a rejection returns it in full.',
            'A payout is recorded with its transfer reference and proof of payment. Recording a payout is bookkeeping, not a promise that money has left the bank.',
          ],
        },
        {
          h: '7. Referrals',
          p: [
            'A referral bonus posts once, after the invited account completes its first server-verified task.',
            'Self-referrals, duplicate accounts and accounts created to farm referrals are not eligible.',
          ],
        },
        {
          h: '8. Suspension and termination',
          p: [
            'An account can be restricted when there is evidence of fraud, duplicate accounts, automated abuse or an attempt to manipulate a provider callback.',
            'Every restriction records a reason, notifies you, and can be appealed through support. A restriction never confiscates a reward that was earned legitimately: a reward can only be reversed with a documented reason that you can read in your account.',
            'You may stop using EarnHub at any time. Deleting your account is available through support, subject to records we must keep by law.',
          ],
        },
        {
          h: '9. Complaints and disputes',
          p: [
            'Complaints go through the support page. Each ticket gets a reference number and a thread you can follow.',
            'If a complaint is not resolved to your satisfaction, you may escalate it; the escalation path is listed in the Support Policy. Nothing here removes a right you have under the law of your country.',
          ],
        },
        {
          h: '10. Changes to these terms',
          p: [
            'Every version is published with a version number and an effective date, in English and Arabic, and both languages share the same version number.',
            'A material change requires you to accept the new version before you continue earning. Your acceptance is recorded with the version, the time and the technical details of the request.',
            'Previous versions stay available and your acceptance history is preserved.',
          ],
        },
        {
          h: '11. No guarantee of earnings',
          p: [
            'EarnHub does not promise any amount of earnings, any number of available tasks, or a payout date. What you can earn depends on tasks you actually complete and on providers confirming them.',
            'The platform shows what has actually been recorded, and nothing more.',
          ],
        },
        {
          h: '12. Governing law',
          p: [
            'These terms are intended to be governed by the laws of the Arab Republic of Egypt, including consumer protection and personal data rules.',
          ],
        },
      ],
    },
    ar: {
      title: 'شروط الخدمة',
      summary: 'مين يقدر يستخدم EarnHub، وقواعد الحساب، وإزاى الكسب والمكافآت والسحب بيشتغلوا.',
      sections: [
        {
          h: '1. مين طرف الاتفاقية',
          p: [
            'EarnHub بيشغّله ناشر فردى مقيم فى مصر. الصفحة دى مش بتدّعى وجود شركة مسجلة ولا سجل تجارى ولا عنوان مسجل، ومينفعش تستنتج حاجة زى كده منها. تقدر توصل للمشغّل من صفحة الدعم.',
            'لما تعمل حساب، أنت موافق على الشروط دى وعلى سياسة الخصوصية. لو مش موافق، متعملش حساب.',
          ],
        },
        {
          h: '2. الأهلية',
          p: [
            'لازم يكون عندك 18 سنة على الأقل أو سن الرشد فى بلدك، وقادر قانوناً على إبرام الاتفاقية دى.',
            'الشخص الواحد ليه حساب واحد. ممنوع تعمل حساب لشخص تانى أو تنقل حسابك لحد.',
            'فيه مزوّدين عندهم قيود على بلاد معينة. المزوّد ممكن يرفض مهمة حتى لو حسابك سليم، والقرار ده بتاعه.',
          ],
        },
        {
          h: '3. حسابك وأمانه',
          p: [
            'أنت مسؤول عن الحفاظ على كلمة السر وعن أى نشاط على حسابك.',
            'كلمات السر بتتخزن كـhash بطيء بس. الجلسات على السيرفر وممكن تتلغى، وتغيير كلمة السر بيلغى كل الجلسات الموجودة.',
            'كلّم الدعم فوراً لو شاكك إن حد تانى بيوصل لحسابك.',
          ],
        },
        {
          h: '4. الكسب بيشتغل إزاى',
          p: [
            'المهمة بتتحقق على السيرفر قبل أى إضافة. أى claim اتدفع قبل كده مش بيتدفع تانى.',
            'مكافآت المزوّدين (عروض واستبيانات) مبتتضافش غير لما المزوّد نفسه يبعت callback موقّع. المزوّد غير المفعّل مش ممكن تكسب منه، والواجهة بتقول عليه "مش مفعّل".',
            'الأرصدة بتتحسب من سجل معاملات بيضيف بس. مفيش عمود رصيد مخزّن يقدر يختلف عن السجل، والداتابيز بترفض تعديل أو حذف أى قيد.',
          ],
        },
        {
          h: '5. المكافأة المعلّقة والمؤكدة والملغية',
          p: [
            'المكافأة اللى المزوّد أبلغ عنها وما أكدهاش بتتحجز فى bucket "معلّق": بتشوفها بس مش قابلة للصرف ولا للسحب.',
            'لما المزوّد يأكد، المبلغ بيتحوّل لرصيدك المتاح. ولما يلغيها، الإلغاء بيتسجل كقيد مستقل بمرجع المزوّد، وبيبان فى سجل معاملاتك.',
            'الإلغاء مش بيحصل فى الخفاء: ليه مرجع وبيظهر فى كشف حسابك. وتقدر تفتح تذكرة دعم للاعتراض، وفيه شخص بيراجعها.',
          ],
        },
        {
          h: '6. السحب',
          p: [
            'السحب مش مفتوح النهاردة. ولحد ما يفتح، الـendpoint بيرفض كل طلب ومفيش فلوس بتتحرك.',
            'السحب بيتفتح بس بعد إعلان رسمى فى الصفحة دى وفى صفحة المحفظة. وأى كلام قبل الإعلان ده إن السحب فتح مش صحيح.',
            'لما السحب يفتح، كل طلب بيتراجع من شخص والتحويل بيتبعت بالإيد. الحد الأدنى والرسوم بيظهروا فى صفحة المحفظة قبل ما تطلب. والطلب بيحجز المبلغ من رصيدك المتاح، ولو اترفض بيرجع لك بالكامل.',
            'الدفعة بتتسجل برقم عملية التحويل وإثبات الدفع. وتسجيل الدفعة محاسبة، مش وعد إن الفلوس خرجت من البنك.',
          ],
        },
        {
          h: '7. الدعوات',
          p: [
            'مكافأة الدعوة بتتسجل مرة واحدة، بعد ما الحساب المدعو يخلّص أول مهمة متحقق منها على السيرفر.',
            'الدعوة الذاتية والحسابات المكررة والحسابات اللى بتتعمل لجمع الدعوات مش مؤهلة.',
          ],
        },
        {
          h: '8. الإيقاف والإنهاء',
          p: [
            'الحساب ممكن يتقيّد لما يبقى فيه دليل على احتيال أو حسابات مكررة أو استخدام آلى أو محاولة التلاعب فى callback مزوّد.',
            'كل تقييد بيتسجل بسببه، وبيوصلك إشعار، وتقدر تعترض عليه من الدعم. والتقييد عمره ما بيصادر مكافأة مكتسبة بشكل شرعى: المكافأة متتعكش غير بسبب موثّق تقدر تقراه فى حسابك.',
            'تقدر تبطّل استخدام EarnHub فى أى وقت. حذف الحساب متاح من الدعم، مع مراعاة السجلات اللى القانون بيلزمنا نحتفظ بيها.',
          ],
        },
        {
          h: '9. الشكاوى والخلافات',
          p: [
            'الشكاوى بتمر من صفحة الدعم. كل تذكرة بتاخد رقم مرجعى ومحادثة تقدر تتابعها.',
            'لو الشكوى ما اتحلّتش بشكل يرضيك، تقدر تصعّدها؛ مسار التصعيد مذكور فى سياسة الدعم. مفيش حاجة هنا بتسلبك حقك تحت قانون بلدك.',
          ],
        },
        {
          h: '10. تغيير الشروط',
          p: [
            'كل نسخة بتتنشر برقم نسخة وتاريخ سريان، بالعربى والإنجليزى، والنسختين ليهم نفس رقم النسخة.',
            'التغيير الجوهرى بيتطلب منك تقبل النسخة الجديدة قبل ما تكمّل كسب. والموافقة بتتسجل بالنسخة والوقت والبيانات التقنية للطلب.',
            'النسخ القديمة بتفضل متاحة وسجل موافقاتك محفوظ.',
          ],
        },
        {
          h: '11. مفيش ضمان للأرباح',
          p: [
            'EarnHub مش بيوعد بأى مبلغ أرباح ولا بعدد مهام متاحة ولا بتاريخ دفع. اللى تقدر تكسبه بيعتمد على مهام بتخلّصها فعلاً وعلى تأكيد المزوّدين ليها.',
            'المنصة بتعرض اللى اتسجل فعلاً، ومش أكتر.',
          ],
        },
        {
          h: '12. القانون الحاكم',
          p: [
            'الشروط دى المقصود إنها تخضع لقوانين جمهورية مصر العربية، بما فيها حماية المستهلك وحماية البيانات الشخصية.',
          ],
        },
      ],
    },
  },
  {
    key: 'privacy',
    version: 3,
    effectiveAt: '2027-01-02',
    en: {
      title: 'Privacy Policy',
      summary: 'What data EarnHub collects, why, who it is shared with, how long it is kept, and how to exercise your rights.',
      sections: [
        { h: '1. Controller', p: ['The data controller is the EarnHub operator: an individual publisher based in Egypt. Privacy requests go through the support page with the category Privacy request and receive a reference number.'] },
        { h: '2. What we collect', p: [
          'Account data: email address, display name, country, password hash, role and account status.',
          'Session data: a server-side session record and a CSRF token. The session cookie is HttpOnly and cannot be read by page scripts.',
          'Earning data: task completions, provider callbacks, ledger entries, referral links.',
          'Support data: the messages you send to support and the replies.',
          'Technical data: IP address and user agent, recorded on security-relevant actions (login, policy acceptance, admin actions) and in fraud flags.',
        ] },
        { h: '3. Why we process it', p: [
          'To run your account, verify tasks, credit rewards and keep an accurate financial record.',
          'To prevent fraud, duplicate accounts and abuse of provider callbacks.',
          'To answer support requests and to meet legal obligations.',
          'Marketing messages are optional, off by default, and separate from account emails. Turning them off never blocks your account.',
        ] },
        { h: '4. Sharing with our reward provider (Moonetix)', p: [
          'Some earning tasks come from an external reward provider. Our reward provider is Moonetix. The offers, surveys and games on the Offers screen are Moonetix\'s own catalogue, and opening one takes you to Moonetix\'s page.',
          'Moonetix receives nothing unless it is active for this deployment. While it is not active, the Offers screen says so, no task can be completed and no data is sent. If we add another provider, this page is updated before it is activated.',
          'When you open a task from Moonetix, we send Moonetix an identifier for your account and the identifier of the task. That identifier is not your email address, your display name or your password, and on its own it does not identify you as a person. Moonetix reports the result back to us through a signed server callback: the identifier we sent, whether the task was completed, rejected or reversed, and the amount it will pay for it. We use the identifier only to match that completion to your account and to credit the reward in the ledger. We do not use it for advertising, profiling or resale.',
          'We do not share your email address, display name, password or support messages with the provider unless a specific integration requires it and this page says so.',
          'This sharing only happens after you accept this policy. You can stop it at any time by not opening provider tasks, and the rest of the platform keeps working. Stopping it does not cancel rewards already credited for tasks you completed.',
          'What the provider does with the data it collects on its own pages is governed by its own privacy policy, not by this one.',
        ] },
        { h: '5. Retention', p: [
          'Account and ledger records are kept while the account exists and afterwards as long as accounting and anti-fraud rules require.',
          'Support tickets are kept to resolve the issue and to show a decision was fair.',
          'Policy acceptances are kept permanently: they are the record that you agreed to a specific version.',
        ] },
        { h: '6. Your rights', p: [
          'You can ask for a copy of your data, correction of wrong data, deletion of your account, or an explanation of a decision that affected your rewards.',
          'Requests go through support with the category Privacy request and receive a reference number. The platform answers privacy requests through that ticket.',
        ] },
        { h: '7. Security and incidents', p: [
          'Passwords are hashed with scrypt, sessions are server-side and revocable, and every money movement is an append-only ledger entry.',
          'Provider callbacks are rejected unless their signature verifies. Secrets are held as Worker secrets, never in the repository.',
          'If a breach affects personal data, affected users are notified and the incident is documented.',
        ] },
        { h: '8. Cookies', p: [
          'EarnHub sets one session cookie (HttpOnly, Secure, SameSite=Lax) and one readable CSRF cookie. The interface stores your language choice in browser storage; nothing else is stored there.',
          'There is no advertising tracker on this site.',
        ] },
      ],
    },
    ar: {
      title: 'سياسة الخصوصية',
      summary: 'إيه البيانات اللى بنجمعها وليه، ومين بنشاركها معاه، وقد إيه بنحتفظ بيها، وإزاى تمارس حقوقك.',
      sections: [
        { h: '1. المتحكم فى البيانات', p: ['المتحكم فى البيانات هو مشغّل EarnHub: ناشر فردى مقيم فى مصر. طلبات الخصوصية بتمر من صفحة الدعم بفئة «طلب خصوصية» وبتاخد رقم مرجعى.'] },
        { h: '2. بنجمع إيه', p: [
          'بيانات الحساب: البريد الإلكترونى، الاسم الظاهر، البلد، hash كلمة السر، الدور وحالة الحساب.',
          'بيانات الجلسة: سجل جلسة على السيرفر وتوكن CSRF. كوكى الجلسة HttpOnly ومش مقروء من سكربتات الصفحة.',
          'بيانات الكسب: إنجاز المهام، callbacks المزوّدين، قيود سجل المعاملات، روابط الدعوة.',
          'بيانات الدعم: الرسائل اللى بتبعتها للدعم والردود.',
          'بيانات تقنية: عنوان IP والـuser agent، بتتسجل فى الإجراءات الأمنية (الدخول، قبول السياسات، إجراءات الأدمن) وفى إنذارات الاحتيال.',
        ] },
        { h: '3. بنعالجها ليه', p: [
          'لتشغيل حسابك والتحقق من المهام وإضافة المكافآت والاحتفاظ بسجل مالى دقيق.',
          'لمنع الاحتيال والحسابات المكررة والتلاعب فى callbacks المزوّدين.',
          'للرد على طلبات الدعم والوفاء بالالتزامات القانونية.',
          'الرسائل التسويقية اختيارية ومقفولة افتراضياً ومنفصلة عن إيميلات الحساب. وقفلها عمره ما بيمنع حسابك.',
        ] },
        { h: '4. المشاركة مع مزوّد المكافآت (Moonetix)', p: [
          'فيه مهام كسب بتيجى من مزوّد خارجى. مزوّد المكافآت بتاعنا هو Moonetix. العروض والاستبيانات والألعاب اللى فى صفحة العروض كتالوج Moonetix نفسه، ولما تفتح واحدة بتتحول لصفحة Moonetix.',
          'Moonetix مابيوصلهوش حاجة غير لما يكون مفعّل على النشرة دى. وطول ما هو مش مفعّل، صفحة العروض بتقول كده، ومفيش مهمة ممكن تتكمل ومفيش بيانات بتتبعت. ولو ضفنا مزوّد تانى، الصفحة دى بتتحدث قبل ما يتفعّل.',
          'لما تفتح مهمة من Moonetix، بنبعت لـMoonetix معرّف خاص بحسابك ومعرّف المهمة. المعرّف ده مش بريدك ولا اسمك الظاهر ولا كلمة السر، وهو لوحده مش بيعرّف عنك كشخص. وMoonetix بيرجّع لنا النتيجة من خلال callback موقّع من السيرفر: المعرّف اللى بعتناه، وهل المهمة اتكملت ولا اترفضت ولا اتعكست، والمبلغ اللى هيدفعه عنها. بنستخدم المعرّف بس لمطابقة الإنجاز بحسابك ولإضافة المكافأة فى سجل المعاملات. مش بنستخدمه للإعلانات ولا للتحليل ولا للبيع.',
          'مبنشاركش بريدك ولا اسمك ولا كلمة السر ولا رسايل الدعم مع المزوّد غير لو تكامل معيّن بيطلب كده والصفحة دى بتقول كده.',
          'المشاركة دى بتحصل بس بعد ما توافق على السياسة دى. تقدر توقفها فى أى وقت بمجرد إنك متفتحش مهام مزوّدين، وباقى المنصة بتفضل شغالة. إيقافها مش بيلغى مكافآت اتضافت خلاص عن مهام خلّصتها.',
          'اللى المزوّد بيعمله بالبيانات اللى بيجمعها على صفحاته بتحكمه سياسة الخصوصية بتاعته، مش السياسة دى.',
        ] },
        { h: '5. مدة الاحتفاظ', p: [
          'سجلات الحساب وسجل المعاملات بتتحفظ طول ما الحساب موجود وبعده بالقدر اللى بتطلبه قواعد المحاسبة ومكافحة الاحتيال.',
          'تذاكر الدعم بتتحفظ لحل المشكلة وإثبات إن القرار كان عادل.',
          'موافقات السياسات بتتحفظ دايماً: هى السجل إنك وافقت على نسخة محددة.',
        ] },
        { h: '6. حقوقك', p: [
          'تقدر تطلب نسخة من بياناتك، أو تصحيح بيانات غلط، أو حذف حسابك، أو تفسير لقرار أثر على مكافآتك.',
          'الطلبات بتمر من الدعم بفئة «طلب خصوصية» وبتاخد رقم مرجعى. المنصة بترد على طلبات الخصوصية من خلال التذكرة دى.',
        ] },
        { h: '7. الأمان والحوادث', p: [
          'كلمات السر متشفرة بـscrypt، والجلسات على السيرفر وممكن تتلغى، وكل حركة فلوس قيد فى سجل معاملات بيضيف بس.',
          'callbacks المزوّدين بتترفض إلا لو التوقيع صحيح. الأسرار متخزنة كـWorker secrets ومش فى الريبو.',
          'لو حصل اختراق بيأثر على بيانات شخصية، المستخدمين المتأثرين بيتبلّغوا والحادثة بتتوثق.',
        ] },
        { h: '8. الكوكيز', p: [
          'EarnHub بيحط كوكى جلسة واحد (HttpOnly, Secure, SameSite=Lax) وكوكى CSRF مقروء. الواجهة بتخزن اختيار اللغة فى متصفحك؛ ومفيش حاجة تانية بتتخزن هناك.',
          'مفيش أداة تتبع إعلانى على الموقع.',
        ] },
      ],
    },
  },
  {
    key: 'anti_fraud',
    version: 1,
    effectiveAt: '2026-12-30',
    en: {
      title: 'Anti-Fraud Policy',
      summary: 'What counts as abuse, how it is investigated, what happens when it is confirmed, and how to appeal.',
      sections: [
        { h: '1. Prohibited behaviour', p: [
          'More than one account per person, or accounts created to farm rewards or referrals.',
          'Fake identity data, or using another person\'s identity.',
          'Automation: bots, scripts, emulators or macros that complete tasks or trigger callbacks.',
          'Fake survey or offer completions, or answering a survey dishonestly to qualify.',
          'Attempting to forge, replay or manipulate a provider callback or its signature.',
          'Exploiting a bug instead of reporting it.',
          'Using a VPN, proxy or emulator where the provider forbids it. Provider rules apply on top of these.',
        ] },
        { h: '2. How investigations work', p: [
          'Signals are recorded automatically: invalid signatures, repeated failed logins, duplicate signups from one address, unusual callback patterns.',
          'A flag is evidence to look at, not a verdict. A person reviews the account and the ledger before any restriction.',
          'You are told what rule was applied and which decision was made. Where telling you the exact detection method would help abuse, the reason is described in plain terms without exposing the detection rule.',
        ] },
        { h: '3. Consequences', p: [
          'Possible outcomes: a warning, removal of a reward that was not earned, a temporary restriction, or closure of the account.',
          'A reward is only reversed with a written reason recorded against it, visible in your transaction history.',
          'Legitimate earnings are not confiscated. If a balance came from verified work, a fraud finding does not erase it.',
        ] },
        { h: '4. Appeals', p: [
          'Every restriction can be appealed through the support page within 30 days of the decision.',
          'The appeal is answered by a person, with a reference number, and the outcome is recorded.',
          'If the appeal succeeds, the restriction is lifted and any wrongly reversed reward is restored by a new ledger entry.',
        ] },
      ],
    },
    ar: {
      title: 'سياسة مكافحة الاحتيال',
      summary: 'إيه اللى يعتبر إساءة، وإزاى بنحقّق، وبيحصل إيه لما يتأكد، وإزاى تعترض.',
      sections: [
        { h: '1. سلوك ممنوع', p: [
          'أكتر من حساب للشخص الواحد، أو حسابات بتتعمل لجمع المكافآت أو الدعوات.',
          'بيانات هوية مزيفة، أو استخدام هوية شخص تانى.',
          'الأتمتة: بوتات أو سكربتات أو محاكيات أو ماكرو بتنفّذ مهام أو بتولّد callbacks.',
          'إنجاز استبيان أو عرض بشكل مزيف، أو الرد على استبيان بشكل غير صادق عشان تتأهل.',
          'محاولة تزوير أو إعادة استخدام أو التلاعب فى callback مزوّد أو توقيعه.',
          'استغلال ثغرة بدل الإبلاغ عنها.',
          'استخدام VPN أو بروكسى أو محاكى فى مكان المزوّد بيمنعه. قواعد المزوّد بتنطبق فوق القواعد دى.',
        ] },
        { h: '2. التحقيق بيحصل إزاى', p: [
          'الإشارات بتتسجل آلياً: توقيعات غلط، محاولات دخول فاشلة متكررة، تسجيلات مكررة من نفس العنوان، أنماط callbacks غريبة.',
          'الإنذار دليل للنظر، مش حكم. وفيه شخص بيراجع الحساب وسجل المعاملات قبل أى تقييد.',
          'بيتقالك القاعدة اللى اتطبقت والقرار اللى اتاخد. ولما يكون كشف طريقة الاكتشاف نفسها بيساعد فى الإساءة، السبب بيتوصف بكلام واضح من غير كشف قاعدة الاكتشاف.',
        ] },
        { h: '3. النتائج', p: [
          'النتائج المحتملة: تحذير، أو إزالة مكافأة ما اتكسبتش، أو تقييد مؤقت، أو إغلاق الحساب.',
          'المكافأة متتعكش غير بسبب مكتوب مسجل عليها وبيبان فى سجل معاملاتك.',
          'الأرباح الشرعية مش بتتصادر. لو الرصيد جايى من شغل متحقق منه، نتيجة تحقيق الاحتيال مش بتمحيه.',
        ] },
        { h: '4. الاعتراضات', p: [
          'كل تقييد ممكن تعترض عليه من صفحة الدعم خلال 30 يوم من القرار.',
          'الاعتراض بيرد عليه شخص، برقم مرجعى، والنتيجة بتتسجل.',
          'لو الاعتراض نجح، التقييد بيتشال وأى مكافأة اتعكست غلط بترجع بقيد جديد فى سجل المعاملات.',
        ] },
      ],
    },
  },
  {
    key: 'rewards',
    version: 2,
    effectiveAt: '2027-01-02',
    en: {
      title: 'Rewards Policy',
      summary: 'How rewards are earned, verified, held, approved, reversed, and what the platform will not promise.',
      sections: [
        { h: '1. How you earn', p: [
          'Onboarding tasks are checked on the server. Provider tasks (offers and surveys) pay only when the provider confirms with a signed callback.',
          'No task is credited from what the browser says. A claim is verified, then written to the ledger once.',
        ] },
        { h: '2. Verification periods', p: [
          'Provider rewards can arrive as pending first. Pending money is not spendable and is not included in your available balance.',
          'A provider may confirm within minutes or hold a reward for days. The platform does not invent a date it cannot guarantee.',
        ] },
        { h: '3. Rejected and reversed rewards', p: [
          'A provider can reject a completion, for example when a survey is screened out or an offer is charged back. A reversal is recorded as its own ledger entry with the provider reference.',
          'A reward can also be reversed by an administrator, but only with a written reason that appears in your transaction history, and only when the reward was not legitimately earned.',
        ] },
        { h: '4. Currency and amounts', p: [
          'Every amount in your wallet is shown in Nova, where 100 Nova = 1 USD. Nova is the unit the interface uses to display your balance; it is not a separate currency and it is not a promise of any exchange rate beyond that fixed ratio. Internally the platform records amounts as whole numbers of cents, so no dollar balance is stored and no stored figure is converted when the display unit changes.',
          'A provider can report a reward in its own unit. The platform converts that figure at the rate configured for that provider, credits the converted amount, and keeps the provider\'s own figure with the record of the credit. The amount shown in your transaction history is the credited amount.',
        ] },
        { h: '5. Withdrawal minimums and fees', p: [
          'Withdrawals are not open today. Until they open, the withdrawal endpoint refuses every request and no money moves.',
          'Withdrawals open only after an official announcement on this page and on the wallet page. Anything said before that announcement that withdrawals are open is not correct.',
          'When they open, every request is reviewed by a person and the transfer is sent by hand. The minimum is 600 Nova, the fee is 3% of the requested amount, and rewards become withdrawable after a 50-day holding period. All of these are shown before you confirm, and fees are never deducted silently.',
        ] },
        { h: '6. Provider conditions', p: [
          'Each provider has its own rules about eligible countries, allowed traffic and payment timing. A provider can refuse a completion that the platform cannot override.',
          'A provider shown as "not active" cannot be earned from at all. Integrating a provider does not activate it: an inactive provider shows no offers and can credit nothing until the platform turns it on.',
        ] },
        { h: '7. No guaranteed earnings', p: [
          'There is no guaranteed income, no guaranteed task availability and no promised payout date.',
          'What appears in your wallet is what has been recorded, nothing more.',
        ] },
      ],
    },
    ar: {
      title: 'سياسة المكافآت',
      summary: 'إزاى المكافأة بتتكسب وبتتحقق وبتتحجز وبتتأكد وبتتعكس، واللى المنصة مش بتوعد بيه.',
      sections: [
        { h: '1. بتكسب إزاى', p: [
          'مهام البداية بتتحقق على السيرفر. مهام المزوّدين (عروض واستبيانات) بتدفع بس لما المزوّد يأكد بـcallback موقّع.',
          'مفيش مهمة بتتضاف من كلام المتصفح. المطالبة بتتحقق، وبعدها بتتكتب فى سجل المعاملات مرة واحدة.',
        ] },
        { h: '2. مدة التحقق', p: [
          'مكافأة المزوّد ممكن تيجى "معلّقة" الأول. الفلوس المعلّقة مش قابلة للصرف ومش داخلة فى رصيدك المتاح.',
          'المزوّد ممكن يأكد فى دقايق أو يحجز المكافأة أيام. المنصة مبتخترعش تاريخ مش قادرة تضمنه.',
        ] },
        { h: '3. المكافآت المرفوضة والملغية', p: [
          'المزوّد ممكن يرفض إنجاز، مثلاً استبيان screenout أو عرض اترجع. الإلغاء بيتسجل كقيد مستقل بمرجع المزوّد.',
          'المكافأة ممكن كمان تتعكس من الأدمن، بس بسبب مكتوب بيظهر فى سجل معاملاتك، وبس لما تكون المكافأة ما اتكسبتش بشكل شرعى.',
        ] },
        { h: '4. العملة والمبالغ', p: [
          'كل مبلغ فى محفظتك معروض بالنوفا، و100 نوفا = 1 دولار. النوفا هى وحدة العرض اللى الواجهة بتستخدمها لرصيدك؛ ماهياش عملة منفصلة، ومفيش وعد بسعر صرف غير النسبة الثابتة دى. داخليًا المنصة بتسجل المبالغ كأعداد صحيحة من السنتات، فمفيش رصيد بالدولار متخزن، ومفيش رقم متخزن بيتحول لما وحدة العرض تتغير.',
          'المزوّد ممكن يبلّغ عن المكافأة بوحدته هو. المنصة بتحوّل الرقم ده بسعر الصرف المظبوط على المزوّد، وبتقيد المبلغ بعد التحويل، وبتسجل رقم المزوّد نفسه مع قيد المكافأة. والمبلغ اللى بيظهر فى سجل معاملاتك هو المبلغ اللى اتقيد.',
        ] },
        { h: '5. حد السحب والرسوم', p: [
          'السحب مش مفتوح النهاردة. ولحد ما يفتح، الـendpoint بيرفض كل طلب ومفيش فلوس بتتحرك.',
          'السحب بيتفتح بس بعد إعلان رسمى فى الصفحة دى وفى صفحة المحفظة. وأى كلام قبل الإعلان ده إن السحب فتح مش صحيح.',
          'لما يفتح، كل طلب بيتراجع من شخص والتحويل بيتبعت بالإيد. الحد الأدنى 600 Nova، والرسوم 3% من مبلغ الطلب، والمكافآت بتبقى قابلة للسحب بعد فترة احتفاظ 50 يوم. كل ده بيظهر قبل ما تأكد، والرسوم عمرها ما بتتخصم فى الخفاء.',
        ] },
        { h: '6. شروط المزوّدين', p: [
          'كل مزوّد عنده قواعده فى البلاد المؤهلة ونوع الترافيك وتوقيت الدفع. والمزوّد يقدر يرفض إنجاز والمنصة مش قادرة تلغى قراره.',
          'المزوّد المكتوب عليه "مش مفعّل" مش ممكن تكسب منه خالص. وربط مزوّد مش معناه تفعيله: المزوّد غير المفعّل مش بيعرض عروض ومش بيقدر يضيف أى مكافأة لحد ما المنصة تفتحه.',
        ] },
        { h: '7. مفيش أرباح مضمونة', p: [
          'مفيش دخل مضمون ولا ضمان لتوفر المهام ولا تاريخ دفع موعود بيه.',
          'اللى بيظهر فى محفظتك هو اللى اتسجل فعلاً، ومش أكتر.',
        ] },
      ],
    },
  },
  {
    key: 'withdrawals',
    version: 1,
    effectiveAt: '2027-01-01',
    en: {
      title: 'Withdrawal Policy',
      summary: 'How a withdrawal works on EarnHub: manual review, the fee and minimum, the holding period, and what is not promised.',
      sections: [
        { h: '1. Withdrawals are manual', p: [
          'Withdrawals on EarnHub are manual. You submit a request, the platform team reviews it, and then sends the transfer from its own account.',
          'There is no automatic payout and no guaranteed date. The expected arrival time is shown before you confirm, per method, and it is an estimate rather than a promise: one to two days for InstaPay and Vodafone Cash, and one to three days for InstaPay to a bank account and for USDT on Binance, Bybit and FaucetPay.',
        ] },
        { h: '2. Beneficiary details are yours', p: [
          'You choose the method and enter the beneficiary details yourself. Those details are your responsibility: the transfer goes to exactly what you typed.',
          'A request cannot be changed after it is settled. If the details are wrong, contact support before the transfer is recorded.',
        ] },
        { h: '3. Minimum and fee', p: [
          'The minimum withdrawal is 600 Nova. The fee is 3% of the requested amount, and the net is shown before you confirm.',
          'Fees are never deducted silently: the gross amount, the fee and the net appear on the request.',
        ] },
        { h: '4. When a reward becomes withdrawable', p: [
          'Rewards become eligible for withdrawal after the applicable holding period of 50 days, subject to the eligibility rules displayed in your account.',
          'The amount is held from your balance at request time, and if a request is rejected the full amount returns to you once.',
        ] },
        { h: '5. Status and proof', p: [
          'Once the transfer has been completed and verified by the platform team, we record its transaction reference and proof of payment, update your request status, and notify you.',
          'You can see the status of every request in your account, and you are notified when it changes.',
        ] },
        { h: '6. Currency display', p: [
          'The Egyptian pound figure is a display estimate only, calculated at the exchange rate recorded when you made the request. The rate used is stored with the request, so a later change to the rate does not change what you were shown.',
        ] },
      ],
    },
    ar: {
      title: 'سياسة السحب',
      summary: 'إزاى السحب بيتم على EarnHub: مراجعة يدوية، الرسوم والحد الأدنى، فترة الاحتفاظ، واللى المنصة مش بتوعد بيه.',
      sections: [
        { h: '1. السحب يدوى', p: [
          'السحب على EarnHub بيتم يدويًا. إنت بتقدّم طلب، وفريق المنصة بيراجع الطلب وبعدين بينفّذ التحويل من حسابه.',
          'مفيش دفع آلي، ومفيش موعد مضمون. مدة الوصول المتوقعة بتظهر لك قبل التأكيد لكل وسيلة، وهي تقدير مش وعد: من يوم إلى يومين لـInstaPay وVodafone Cash، ومن يوم لتلات أيام لـInstaPay على حساب بنكى ولـUSDT على Binance وBybit وFaucetPay.',
        ] },
        { h: '2. بيانات المستفيد مسئوليتك', p: [
          'بتختار وسيلة السحب وتدخل بيانات المستفيد بنفسك. البيانات دي مسئوليتك: التحويل بيتم لنفس البيانات اللي كتبتها.',
          'الطلب مينفعش يتغير بعد تسويته. لو البيانات غلط، كلّم الدعم قبل ما التحويل يتسجل.',
        ] },
        { h: '3. الحد الأدنى والرسوم', p: [
          'الحد الأدنى للسحب 600 Nova. الرسوم 3% من مبلغ الطلب، والصافي بيظهر لك قبل ما تأكد.',
          'الرسوم مبتتخصمش في السر: المبلغ الإجمالي والرسوم والصافي بيظهروا على الطلب.',
        ] },
        { h: '4. إمتى المكافأة تبقى قابلة للسحب', p: [
          'تستحق المكافآت للسحب بعد مرور فترة الاحتفاظ المحددة، وهي 50 يومًا، وفقًا لقواعد الاستحقاق المعروضة في حسابك.',
          'المبلغ بيتحجز من رصيدك لحظة الطلب، ولو الطلب اترفض بيرجع لك بالكامل مرة واحدة.',
        ] },
        { h: '5. الحالة والإثبات', p: [
          'بعد تنفيذ التحويل وتأكيده من فريق المنصة، بنسجل رقم العملية وإثبات التحويل، وبتتحدث حالة الطلب وبيوصلك إشعار.',
          'تقدر تشوف حالة كل طلب في حسابك، وبيوصلك إشعار لما تتغير.',
        ] },
        { h: '6. عرض العملة', p: [
          'تقدير الجنيه المصري عرض تقديري بس، محسوب بسعر الصرف المسجل لحظة الطلب. السعر المستخدم بيتخزن مع الطلب، فتغيّر السعر بعد كده مش بيغيّر اللي اتفرض عليك.',
        ] },
      ],
    },
  },
  {
    key: 'referral',
    version: 1,
    effectiveAt: '2026-12-30',
    en: {
      title: 'Referral Policy',
      summary: 'What makes a referral valid, when the bonus posts, and what disqualifies one.',
      sections: [
        { h: '1. A valid referral', p: ['A referral is valid when a new person registers with your code and then completes their first server-verified task.'] },
        { h: '2. When the bonus posts', p: ['The bonus posts once, after that first verified task. It never posts at sign-up, because a sign-up alone proves nothing.'] },
        { h: '3. What disqualifies a referral', p: [
          'Self-referral, the same person controlling both accounts, or accounts created mainly to generate referral bonuses.',
          'Fake identity data on either side, or automated sign-ups.',
        ] },
        { h: '4. Fraud checks and cancellations', p: ['Referrals are checked with the same signals as the rest of the platform. A referral bonus can be reversed only with a written reason that appears in your transaction history.'] },
        { h: '5. Appeals', p: ['You can appeal a cancelled referral through support within 30 days. A person reviews it and records the outcome.'] },
      ],
    },
    ar: {
      title: 'سياسة الدعوات',
      summary: 'إيه اللى يخلى الدعوة صحيحة، وإمتى المكافأة بتتسجل، وإيه اللى بيلغيها.',
      sections: [
        { h: '1. الدعوة الصحيحة', p: ['الدعوة صحيحة لما شخص جديد يسجل بكودك وبعدها يخلّص أول مهمة متحقق منها على السيرفر.'] },
        { h: '2. المكافأة بتتسجل إمتى', p: ['المكافأة بتتسجل مرة واحدة، بعد أول مهمة متحقق منها. وعمرها ما بتتسجل وقت التسجيل، لأن التسجيل لوحده مش دليل على حاجة.'] },
        { h: '3. اللى بيلغى الدعوة', p: [
          'الدعوة الذاتية، أو نفس الشخص بيتحكم فى الحسابين، أو حسابات بتتعمل أساساً لجمع مكافآت الدعوات.',
          'بيانات هوية مزيفة من أى طرف، أو تسجيلات آلية.',
        ] },
        { h: '4. فحص الاحتيال والإلغاء', p: ['الدعوات بتتفحص بنفس إشارات باقى المنصة. ومكافأة الدعوة متتعكش غير بسبب مكتوب بيظهر فى سجل معاملاتك.'] },
        { h: '5. الاعتراض', p: ['تقدر تعترض على دعوة ملغية من الدعم خلال 30 يوم. وشخص بيراجعها ويسجل النتيجة.'] },
      ],
    },
  },
  {
    key: 'support_appeals',
    version: 2,
    effectiveAt: '2026-12-30',
    en: {
      title: 'Support and Appeals Policy',
      summary: 'How to raise a problem, what to include, and how a decision is reviewed.',
      sections: [
        { h: '1. Raising a ticket', p: [
          'Open a ticket from the support page and choose the closest category: missing reward, rejected survey, account access, withdrawal, privacy request, or something else.',
          'Every ticket gets a reference number such as EH-ABC123 and a thread you can follow in your account.',
        ] },
        { h: '2. What helps', p: ['The offer or survey name, the approximate time, the amount you expected, and any reference the provider showed you. Do not send your password.'] },
        { h: '3. Response times', p: ['EarnHub does not promise a fixed response time. Replies appear inside the ticket, and the ticket stays open until it is resolved.'] },
        { h: '4. Decisions and appeals', p: [
          'A decision that affects your rewards or account is recorded with a reason and a reference.',
          'You can appeal within 30 days. The appeal is reviewed by a person, and the outcome is recorded with its reason.',
        ] },
        { h: '5. Privacy requests', p: ['Use the "Privacy request" category. The request is tracked like any other ticket and answered by the owner.'] },
      ],
    },
    ar: {
      title: 'سياسة الدعم والاعتراضات',
      summary: 'إزاى ترفع مشكلة، وإيه اللى تسجله، وإزاى القرار بيتراجع.',
      sections: [
        { h: '1. فتح تذكرة', p: [
          'افتح تذكرة من صفحة الدعم واختار أقرب فئة: مكافأة ناقصة، استبيان مرفوض، الوصول للحساب، سحب، طلب خصوصية، أو حاجة تانية.',
          'كل تذكرة بتاخد رقم مرجعى زى EH-ABC123 ومحادثة تقدر تتابعها من حسابك.',
        ] },
        { h: '2. اللى بيساعد', p: ['اسم العرض أو الاستبيان، الوقت التقريبى، المبلغ اللى كنت متوقعه، وأى مرجع المزوّد عرضه عليك. متبعتش كلمة السر.'] },
        { h: '3. مدة الرد', p: ['EarnHub مش بيوعد بمدة رد ثابتة. الردود بتظهر جوه التذكرة، والتذكرة بتفضل مفتوحة لحد ما تتحل.'] },
        { h: '4. القرارات والاعتراضات', p: [
          'أى قرار بيأثر على مكافآتك أو حسابك بيتسجل بسببه ومرجعه.',
          'تقدر تعترض خلال 30 يوم. الاعتراض بيراجعه شخص، والنتيجة بتتسجل بسببها.',
        ] },
        { h: '5. طلبات الخصوصية', p: ['استخدم فئة "طلب خصوصية". الطلب بيتتابع زى أى تذكرة ويرد عليه المالك.'] },
      ],
    },
  },
];

export const POLICY_KEYS = POLICY_DOCS.map((d) => d.key);
export const REQUIRED_AT_SIGNUP = ['terms', 'privacy'];

/**
 * The documents a user must hold a current acceptance of.
 *
 * The default stays exactly as it is: terms and privacy. A deployment may add
 * documents (for example `rewards`, when a wording change in it is material) by
 * setting POLICIES_EXTRA_REQUIRED. That is a deliberate switch rather than an
 * edit, because adding a document here makes every existing user accept it
 * before they can continue.
 */
export function requiredPolicies(extra = []) {
  const list = Array.isArray(extra) ? extra : String(extra || '').split(',');
  const wanted = list.map((k) => String(k).trim()).filter((k) => POLICY_KEYS.includes(k));
  return [...new Set([...REQUIRED_AT_SIGNUP, ...wanted])];
}

export function docFor(key, lang) {
  const doc = POLICY_DOCS.find((d) => d.key === key);
  if (!doc) return null;
  const l = lang === 'ar' ? 'ar' : 'en';
  return { key: doc.key, version: doc.version, effectiveAt: doc.effectiveAt, ...doc[l] };
}

// Facts the owner (or a lawyer) must supply before launch. The published text
// keeps the matching placeholder so nothing looks decided that is not.
export const POLICY_REVIEW_ITEMS = [
  { docKey: 'terms', note: 'Registered company name, registration number and address (placeholders in section 1).' },
  { docKey: 'terms', note: 'Governing law, jurisdiction and dispute forum confirmed by a lawyer (section 12).' },
  { docKey: 'privacy', note: 'Legal entity, address and privacy contact (section 1).' },
  { docKey: 'privacy', note: 'Statutory response deadline and exemptions under Egyptian Personal Data Protection Law No. 151 of 2020 (section 6).' },
  { docKey: 'privacy', note: 'Breach notification duty and deadline under Egyptian law (section 7).' },
  { docKey: 'support_appeals', note: 'Published support response targets (section 3).' },
  { docKey: 'terms', note: 'Consumer protection references (Egyptian Consumer Protection Law No. 181 of 2018) reviewed by a lawyer.' },
];
