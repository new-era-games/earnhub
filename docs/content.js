/* EarnHub content pages: About, How to earn, Withdrawals, Security, Contact.
 *
 * The same text drives two things:
 *   - the in-app pages (#/about and the rest), rendered from this file;
 *   - the static HTML pages the build writes for /about, /how-to-earn, ...
 *     and their Arabic twins under /ar/, so a visitor without JavaScript, a
 *     crawler, and a provider reviewing the site all read the real content.
 *
 * Two rules for every sentence here:
 *   - it describes something the code actually does, checked against
 *     src/services and the policies; a number is a real setting, not a hope;
 *   - it promises nothing: no earnings figure, no payout date, no partnership
 *     or endorsement that does not exist.
 *
 * The FAQ lives in src/content/faq.js and the terms and privacy documents in
 * src/content/policies.js; the build renders those into static pages too, so
 * the site has one source of truth per subject.
 */

export const CONTENT_UPDATED = '2026-12-31';

export const CONTENT_PAGES = [
  /* --------------------------------- about -------------------------------- */
  {
    key: 'about',
    path: 'about',
    nav: { en: 'About', ar: 'عن المنصة' },
    en: {
      title: 'About EarnHub',
      lede: 'EarnHub pays for work that can be checked. A reward is verified on the server and written to a ledger that cannot be edited after the fact.',
      sections: [
        {
          h: 'What EarnHub is',
          p: [
            'EarnHub is a rewards platform. You complete a task or an offer in the browser, the server checks it, and a reward is written to your account once.',
            'The earning paths are rewarded ads, paid surveys, micro-tasks, sponsored offers and referrals. A provider path is credited only when the provider itself sends a signed callback. A platform task is credited only when the server verifies the completion.',
          ],
        },
        {
          h: 'The idea: money you can trace',
          p: [
            'Most reward sites show a number that the site itself can change. EarnHub keeps no editable balance. Every Nova in an account comes from a ledger entry with a reason, a reference and a time, and the database refuses to edit or delete an entry once it is written.',
            'If the platform was not paid, the account is not credited. If a provider reverses a conversion, the reversal is recorded with the provider reference, it appears in the statement, and it can be disputed through support.',
          ],
        },
        {
          h: 'What is running today',
          p: [
            'Accounts, sign-in, the wallet and its ledger, referrals, support tickets and the operator admin panel are running.',
            'The provider integrations are built and tested but not switched on. A provider that is not active is labelled as not active, and a task that depends on it cannot be started: the platform will not invite work it cannot pay for.',
            'Withdrawals are not open. A payout route is offered only when it is live, and the withdrawal endpoint refuses a request that names any other route.',
            'The interface always shows the state a feature is really in, so this page never describes a switched-off part as working.',
          ],
        },
        {
          h: 'What EarnHub does not do',
          list: [
            'No guaranteed earnings and no promised daily or monthly amount.',
            'No investment product: there is nothing to deposit, nothing to buy, and no return promised on anything.',
            'No claimed partnership or endorsement. EarnHub is not affiliated with any provider unless that provider says so on its own site.',
            'No invented figures. A number on a screen comes from a record, not from a template.',
          ],
        },
        {
          h: 'Who runs it',
          p: [
            'EarnHub is operated by an individual publisher based in Egypt. No company registration, trade licence or registered address is claimed here, and none should be inferred from this page.',
            'Support runs through the ticket system in your account, so every request is recorded and answered in one place.',
          ],
        },
      ],
    },
    ar: {
      title: 'عن EarnHub',
      lede: 'EarnHub بيدفع مقابل شغل ممكن التحقق منه. المكافأة بتتحقق على السيرفر وبتتكتب فى سجل معاملات مش ممكن يتعدّل بعد كده.',
      sections: [
        {
          h: 'EarnHub إيه',
          p: [
            'EarnHub منصة مكافآت. بتخلّص مهمة أو عرض من المتصفح، والسيرفر بيتحقق منه، والمكافأة بتتكتب فى حسابك مرة واحدة.',
            'طرق الكسب هى إعلانات المكافأة، والاستبيانات المدفوعة، والمهام الصغيرة، والعروض المموّلة، والدعوات. مسار المزوّد بيتضاف بس لما المزوّد نفسه يبعت callback موقّع، والمهمة الداخلية بتتضاف بس لما السيرفر يتأكد من الإنجاز.',
          ],
        },
        {
          h: 'الفكرة: فلوس تقدر تتبعها',
          p: [
            'معظم مواقع المكافآت بتعرض رقم الموقع نفسه يقدر يغيّره. EarnHub مفيهاش رصيد قابل للتعديل. كل نوفا فى الحساب جايى من قيد فى سجل المعاملات ليه سبب ومرجع ووقت، والداتابيز بترفض تعديل أو حذف أى قيد بعد ما يتكتب.',
            'لو المنصة ما اتدفعتلهاش، الحساب ما بيتضافلهوش. ولو المزوّد رجع تحويل، الإرجاع بيتسجل بمرجع المزوّد وبيبان فى كشف الحساب، وتقدر تعترض عليه عن طريق الدعم.',
          ],
        },
        {
          h: 'اللى شغّال دلوقتى',
          p: [
            'الحسابات، وتسجيل الدخول، والمحفظة وسجل معاملاتها، والدعوات، وتذاكر الدعم، ولوحة الأدمن بتاعة المشغّل — كلهم شغّالين.',
            'تكاملات المزوّدين مبنية ومتجرّبة بس مش مفعّلة. المزوّد اللى مش نشط مكتوب عليه إنه مش نشط، والمهمة اللى بتعتمد عليه مش بتتفتح: المنصة مش بتدعوك لشغل مش هتقدر تدفع مقابله.',
            'السحب مش مفتوح. مسار التحويل بيظهر بس لما يبقى شغّال، وendpoint السحب بيرفض أى طلب بيسمّى مسار تانى.',
            'الواجهة بتعرض دايماً الحالة الحقيقية لكل جزء، فالصفحة دى مش بتوصف حاجة مقفولة على إنها شغّالة.',
          ],
        },
        {
          h: 'اللى EarnHub مش بتعمله',
          list: [
            'مفيش أرباح مضمونة ومفيش مبلغ يومى أو شهرى موعود بيه.',
            'مفيش منتج استثمارى: مفيش حاجة تودّعها، ومفيش حاجة تشتريها، ومفيش عائد موعود على أى حاجة.',
            'مفيش ادعاء شراكة أو تزكية. EarnHub مش تابعة لأى مزوّد إلا لو المزوّد نفسه قال كده على موقعه.',
            'مفيش أرقام مخترعة. أى رقم على الشاشة جايى من سجل، مش من قالب.',
          ],
        },
        {
          h: 'مين بيشغّلها',
          p: [
            'EarnHub بيشغّلها ناشر فردى مقيم فى مصر. مفيش سجل تجارى ولا ترخيص ولا عنوان مسجل مذكور هنا، ومحدش يفترض وجودهم من الصفحة دى.',
            'الدعم شغّال من خلال نظام التذاكر جوه حسابك، عشان كل طلب يتسجل ويتجاوب عليه فى مكان واحد.',
          ],
        },
      ],
    },
  },

  /* ----------------------------- how to earn ------------------------------ */
  {
    key: 'how-to-earn',
    path: 'how-to-earn',
    nav: { en: 'How to earn', ar: 'إزاى تكسب' },
    en: {
      title: 'How to earn',
      lede: 'The full path, from creating an account to a reward that has been verified and recorded.',
      sections: [
        {
          h: '1. Create an account',
          p: [
            'An account is free and takes a minute: an email address, a password and a display name. You must be 18 or older, and one person may hold one account.',
            'The password is stored only as a slow hash. Signing in creates a session held on the server, and changing the password revokes every existing session.',
          ],
        },
        {
          h: '2. Add your country',
          p: [
            'Some offers are limited by country, and a payout route may serve one country only. Your country decides which tasks and which withdrawal routes you see, so keep it correct.',
          ],
        },
        {
          h: '3. Open Earn',
          p: [
            'Earn lists the tasks and offers available to you, with the reward for each. A task that needs a provider which is not active says so and cannot be started.',
          ],
        },
        {
          h: '4. What happens when you finish',
          steps: [
            'You complete the task or the offer.',
            'The server verifies the completion. The claim is written once with a unique key, so a retry or a double click cannot pay twice.',
            'The reward is posted to your ledger with a reason and a reference, and the wallet shows it straight away.',
          ],
        },
        {
          h: '5. Provider offers, surveys and ads',
          p: [
            'A provider reward is credited only when the provider sends a signed callback to EarnHub. If a provider reports a conversion before confirming it, the amount is shown as pending: visible, but not spendable and not withdrawable.',
            'If the provider reverses a conversion later, the reversal is recorded as its own entry with the provider reference and appears in your statement. You can dispute it through support.',
          ],
        },
        {
          h: '6. Referrals',
          p: [
            'A referral pays 50 Nova once, when the invited account completes its first server-verified task. It pays once per invited account, a self-referral does not count, and duplicate accounts are closed rather than paid.',
          ],
        },
        {
          h: '7. From balance to withdrawal',
          p: [
            'A reward becomes withdrawable 50 days after it was earned, the minimum request is 600 Nova, and only money the platform has actually collected can be paid out. The withdrawal page sets out each rule.',
          ],
        },
        {
          h: 'What a realistic amount looks like',
          p: [
            'Rewards are small by design. A platform task pays a few Nova. A survey or an offer can pay more, but it depends on a provider that is active for your country. A referral pays once.',
            'Nothing here promises a daily or monthly figure. A site that promises a fixed amount per day is not describing how this works.',
          ],
        },
      ],
    },
    ar: {
      title: 'إزاى تكسب',
      lede: 'الطريق كامل، من إنك تعمل حساب لحد مكافأة اتحققت واتسجلت.',
      sections: [
        {
          h: '١. اعمل حساب',
          p: [
            'الحساب مجانى وبياخد دقيقة: إيميل، وكلمة سر، واسم بيظهر للناس. لازم تكون ١٨ سنة أو أكتر، والشخص الواحد ليه حساب واحد.',
            'كلمة السر بتتخزن كـhash بطيء بس. تسجيل الدخول بيعمل جلسة على السيرفر، وتغيير كلمة السر بيلغى كل الجلسات الموجودة.',
          ],
        },
        {
          h: '٢. حدّد بلدك',
          p: [
            'فيه عروض محدودة ببلد معين، ومسار السحب ممكن يخدم بلد واحدة بس. بلدك هى اللى بتحدد المهام ومسارات السحب اللى بتشوفها، فخليها صح.',
          ],
        },
        {
          h: '٣. افتح «اكسب»',
          p: [
            'صفحة «اكسب» بتعرض المهام والعروض المتاحة لك ومكافأة كل واحدة. المهمة اللى محتاجة مزوّد مش نشط مكتوب عليها كده ومش بتتفتح.',
          ],
        },
        {
          h: '٤. بيحصل إيه لما تخلّص',
          steps: [
            'بتخلّص المهمة أو العرض.',
            'السيرفر بيتحقق من الإنجاز. المطالبة بتتكتب مرة واحدة بمفتاح فريد، فإعادة المحاولة أو الضغط مرتين مستحيل تدفع مرتين.',
            'المكافأة بتتسجل فى سجل المعاملات بسبب ومرجع، والمحفظة بتعرضها على طول.',
          ],
        },
        {
          h: '٥. عروض واستبيانات وإعلانات المزوّدين',
          p: [
            'مكافأة المزوّد بتتضاف بس لما المزوّد يبعت callback موقّع لـEarnHub. لو المزوّد أبلغ عن تحويل قبل ما يأكده، المبلغ بيظهر «معلّق»: بتشوفه، بس مش قابل للصرف ولا للسحب.',
            'ولو المزوّد رجع التحويل بعدين، الإرجاع بيتسجل كقيد مستقل بمرجع المزوّد وبيبان فى كشف حسابك، وتقدر تعترض عليه عن طريق الدعم.',
          ],
        },
        {
          h: '٦. الدعوات',
          p: [
            'الدعوة بتدفع ٥٠ نوفا مرة واحدة، لما الحساب المدعو يخلّص أول مهمة متحقق منها على السيرفر. بتتدفع مرة واحدة لكل حساب مدعو، والدعوة الذاتية مش محسوبة، والحسابات المكررة بتتقفل مش بتتدفع.',
          ],
        },
        {
          h: '٧. من الرصيد للسحب',
          p: [
            'المكافأة بتبقى قابلة للسحب بعد ٥٠ يوم من كسبها، والحد الأدنى للطلب ٦٠٠ نوفا، واللى بيتدفع هو الفلوس اللى المنصة حصّلتها فعلاً بس. صفحة السحب بتشرح كل قاعدة.',
          ],
        },
        {
          h: 'المبلغ الواقعى شكله إيه',
          p: [
            'المكافآت صغيرة بطبيعتها. مهمة المنصة بتدفع كام نوفا. الاستبيان أو العرض ممكن يدفع أكتر، بس بيعتمد على مزوّد نشط لبلدك. والدعوة بتدفع مرة واحدة.',
            'مفيش هنا وعد بمبلغ يومى أو شهرى. أى موقع بيوعدك بمبلغ ثابت فى اليوم مش بيوصف الطريقة دى.',
          ],
        },
      ],
    },
  },

  /* ------------------------------ withdrawals ----------------------------- */
  {
    key: 'withdrawals',
    path: 'withdrawals',
    nav: { en: 'Withdrawals', ar: 'السحب' },
    en: {
      title: 'Withdrawals: methods and rules',
      lede: 'How a withdrawal request works, the rules that decide when money can be paid, and which routes are open.',
      sections: [
        {
          h: 'Where withdrawals stand today',
          p: [
            'No withdrawal route is live yet, so the withdrawal endpoint refuses every request and no money moves. A route appears in your wallet only when it is live, which means an unverified route is never offered as an option.',
          ],
        },
        {
          h: 'How a request works',
          steps: [
            'You request an amount from the wallet, naming a live route and the destination for it.',
            'The amount is reserved straight away. It is still your money, but it cannot be spent while the request is open.',
            'A person reviews the request. Approval records the transfer reference; a rejection returns the full amount to your available balance.',
            'Payment is made at the due date. The platform never transfers money automatically.',
          ],
        },
        {
          h: 'The rules',
          list: [
            'Minimum: 600 Nova per request (100 Nova = 1 US dollar, so that is 6 US dollars). The operator can change it, and the wallet shows the current figure before you confirm.',
            'Hold: a reward becomes withdrawable 50 days after it was earned. The wait is what lets a provider reversal be caught before the money leaves.',
            'Coverage: only money the platform has actually collected can be paid out. If a provider has not paid the platform for a conversion, that amount is not withdrawable yet, and the wallet says so instead of letting the request through.',
            'Payout schedule: the first request on an account is due 40 days after the request date, and every later one is due 10 days after its own request date. The due date is the later of that and the day the newest reward behind it has aged 50 days.',
            'Fee: 3% of the amount, shown before you confirm, taken from the amount you request rather than added to it.',
            'One open request at a time. A second request is refused until the first one is decided.',
          ],
        },
        {
          h: 'Why a route is not listed yet',
          p: [
            'A route moves through three states, and only the operator can move it. It is not offered while it is unproven, whatever else is ready.',
          ],
          list: [
            'Not offered: it appears to nobody.',
            'Configured, not tested: the fee and limits are filled in from the route provider\'s own published numbers, but it is still not offered.',
            'Available: it was proven with a real send and a real receive, a test reference is recorded, and it was switched on by hand.',
          ],
        },
        {
          h: 'What never happens',
          list: [
            'No automatic transfer, and no payout recorded without a reference from the payment route.',
            'No fee that was not shown before you confirmed.',
            'No payment to a different destination than the one recorded on the request.',
            'No promise of a date the platform cannot keep.',
          ],
        },
      ],
    },
    ar: {
      title: 'السحب: الطرق والقواعد',
      lede: 'طلب السحب بيمشى إزاى، والقواعد اللى بتحدد إمتى الفلوس تتدفع، وأنهى مسارات مفتوحة.',
      sections: [
        {
          h: 'السحب واقف فين دلوقتى',
          p: [
            'مفيش مسار سحب شغّال لحد دلوقتى، فـendpoint السحب بيرفض أى طلب ومفيش فلوس بتتحرك. المسار بيظهر فى محفظتك بس لما يبقى شغّال، يعنى مسار مااتجربش عمره ما بيتعرض كخيار.',
          ],
        },
        {
          h: 'الطلب بيمشى إزاى',
          steps: [
            'بتطلب مبلغ من المحفظة، وتحدد مسار شغّال والوجهة بتاعته.',
            'المبلغ بيتحجز على طول. هو لسه فلوسك، بس مش قابل للصرف طول ما الطلب مفتوح.',
            'شخص بيراجع الطلب. الموافقة بتسجل مرجع التحويل، والرفض بيرجّع المبلغ كامل لرصيدك المتاح.',
            'الدفع بيحصل فى تاريخ الاستحقاق. المنصة عمرها ما بتحوّل فلوس أوتوماتيك.',
          ],
        },
        {
          h: 'القواعد',
          list: [
            'الحد الأدنى: ٦٠٠ نوفا للطلب (١٠٠ نوفا = ١ دولار، يعنى ٦ دولار). المشغّل يقدر يغيّره، والمحفظة بتعرض الرقم الحالى قبل ما تأكد.',
            'الاحتفاظ: المكافأة بتبقى قابلة للسحب بعد ٥٠ يوم من كسبها. الانتظار ده هو اللى بيسمح إن إرجاع المزوّد يتلقط قبل ما الفلوس تخرج.',
            'التغطية: اللى بيتدفع هو الفلوس اللى المنصة حصّلتها فعلاً بس. لو المزوّد ما دفعش للمنصة عن تحويل، المبلغ ده مش قابل للسحب لسه، والمحفظة بتقول كده بدل ما تسيب الطلب يعدى.',
            'جدول الدفع: أول طلب على الحساب بيستحق بعد ٤٠ يوم من تاريخ الطلب، وكل طلب بعده بيستحق بعد ١٠ أيام من تاريخه. تاريخ الاستحقاق هو الأبعد بين ده وبين اليوم اللى أقدم مكافأة وراه بقيت ٥٠ يوم.',
            'الرسوم: ٣٪ من المبلغ، بتظهر قبل ما تأكد، وبتتخصم من المبلغ اللى بتطلبه مش بتتضاف عليه.',
            'طلب واحد مفتوح فى نفس الوقت. الطلب التانى بيترفض لحد ما الأول يتقرر.',
          ],
        },
        {
          h: 'ليه المسار مش ظاهر لسه',
          p: [
            'المسار بيمر بتلات حالات، والمشغّل بس هو اللى بيحرّكه. وهو مش معروض طول ما هو مش متأكد، مهما كان الباقى جاهز.',
          ],
          list: [
            'غير متاح: مش بيظهر لحد.',
            'مجهّز ولسه مااتجربش: الرسوم والحدود متعبّية من أرقام المزوّد المنشورة، بس لسه مش معروض.',
            'متاح: اتأكد بتحويل حقيقى رايح وجاى، ومرجع التجربة متسجل، واتفتح بإيد المشغّل.',
          ],
        },
        {
          h: 'اللى عمره ما بيحصل',
          list: [
            'مفيش تحويل أوتوماتيك، ومفيش دفعة بتتسجل من غير مرجع من مسار الدفع.',
            'مفيش رسوم ما اتعرضتش قبل ما تأكد.',
            'مفيش دفع لوجهة مختلفة عن اللى اتسجلت فى الطلب.',
            'مفيش وعد بتاريخ المنصة مش قادرة تلتزم بيه.',
          ],
        },
      ],
    },
  },

  /* ------------------------------- security ------------------------------- */
  {
    key: 'security',
    path: 'security',
    nav: { en: 'Security', ar: 'الأمان' },
    en: {
      title: 'Security and trust',
      lede: 'How the account, the wallet, withdrawal review and the fraud checks actually work.',
      sections: [
        {
          h: 'Your account',
          list: [
            'A password is stored only as a slow hash. Nobody, including the operator, can read it.',
            'Signing in creates a session held on the server. Changing the password revokes every existing session.',
            'Sign-in and sign-up are rate-limited per network, and repeated failures are recorded.',
            'Password recovery needs an email provider. While none is connected, the request returns a clear message instead of sending a link, and support is the route.',
          ],
        },
        {
          h: 'The money',
          list: [
            'There is no editable balance field. A balance is computed from the ledger every time it is read.',
            'The ledger is append-only: the database itself refuses an update or a delete on an entry.',
            'A claim carries a unique key, so the same completion cannot be paid twice.',
            'A daily earning cap limits how much one account can earn in a day, which is one of the things that makes farming accounts unprofitable.',
          ],
        },
        {
          h: 'Withdrawal review',
          list: [
            'A request is reviewed by a person. Approving records a transfer reference; the platform does not pay automatically.',
            'A coverage check refuses a payout the platform has not collected the revenue for.',
            'A duplicate-payout guard refuses a second payout on a request that was already paid.',
          ],
        },
        {
          h: 'Fraud checks',
          list: [
            'Sign-ups from one network in a short window are scored, and duplicate accounts are a reason to suspend an account rather than pay it.',
            'A conversion the provider takes back is recorded, so it is visible in the statement and can be disputed.',
            'Suspending an account ends its sessions immediately.',
          ],
        },
        {
          h: 'What is stored',
          list: [
            'The account: email, display name, country, password hash and session records.',
            'The money: ledger entries, withdrawal requests, and the provider events behind them.',
            'EarnHub never takes a card number from you, because it never charges you. No card data is stored, because none is collected.',
          ],
        },
        {
          h: 'What we do not claim',
          list: [
            'No third-party security audit and no certification.',
            'No insurance, and no guarantee against every kind of fraud.',
            'No claim that a provider\'s own systems are secure. A provider is a separate company with its own terms and its own data.',
          ],
        },
      ],
    },
    ar: {
      title: 'الأمان والثقة',
      lede: 'الحساب والمحفظة ومراجعة السحب وفحوصات الغش بيشتغلوا إزاى فعلاً.',
      sections: [
        {
          h: 'حسابك',
          list: [
            'كلمة السر بتتخزن كـhash بطيء بس. محدش يقدر يقراها، ولا المشغّل نفسه.',
            'تسجيل الدخول بيعمل جلسة على السيرفر. تغيير كلمة السر بيلغى كل الجلسات الموجودة.',
            'تسجيل الدخول والتسجيل الجديد محدودين بمعدل لكل شبكة، والمحاولات الفاشلة المتكررة بتتسجل.',
            'استرجاع كلمة السر محتاج مزوّد إيميل. طول ما مفيش مزوّد موصول، الطلب بيرجّع رسالة واضحة بدل ما يبعت لينك، والدعم هو الطريق.',
          ],
        },
        {
          h: 'الفلوس',
          list: [
            'مفيش خانة رصيد قابلة للتعديل. الرصيد بيتحسب من سجل المعاملات كل مرة يتقرأ فيها.',
            'سجل المعاملات بيضيف بس: الداتابيز نفسها بترفض التعديل أو الحذف على أى قيد.',
            'المطالبة ليها مفتاح فريد، فنفس الإنجاز مستحيل يتدفع مرتين.',
            'فيه سقف كسب يومى بيحدد أقصى اللى حساب واحد يقدر يكسبه فى اليوم، وده واحد من الحاجات اللى بتخلى حسابات المزارع مش مربحة.',
          ],
        },
        {
          h: 'مراجعة السحب',
          list: [
            'الطلب بيراجعه شخص. الموافقة بتسجل مرجع التحويل، والمنصة مش بتدفع أوتوماتيك.',
            'فحص التغطية بيرفض أى دفعة المنصة ما حصّلتش إيرادها.',
            'حماية من الدفع المكرر بترفض أى دفعة تانية على طلب اتدفع خلاص.',
          ],
        },
        {
          h: 'فحوصات الغش',
          list: [
            'التسجيلات من شبكة واحدة فى وقت قصير بتتقيّم، والحسابات المكررة سبب لإيقاف الحساب بدل ما يتدفعله.',
            'أى تحويل المزوّد بيرجعه بيتسجل، فبيبان فى كشف الحساب وتقدر تعترض عليه.',
            'إيقاف الحساب بينهى جلساته على طول.',
          ],
        },
        {
          h: 'اللى بيتخزن',
          list: [
            'الحساب: الإيميل، والاسم الظاهر، والبلد، والـhash بتاع كلمة السر، وسجلات الجلسات.',
            'الفلوس: قيود سجل المعاملات، وطلبات السحب، وأحداث المزوّدين اللى وراها.',
            'EarnHub عمرها ما بتاخد منك رقم كارت، لأنها عمرها ما بتخصم منك. مفيش بيانات كروت متخزنة، لأن مفيش كروت بتتجمع.',
          ],
        },
        {
          h: 'اللى مش بنقوله',
          list: [
            'مفيش تدقيق أمنى من طرف تالت ومفيش شهادة.',
            'مفيش تأمين، ومفيش ضمان ضد كل أنواع الغش.',
            'مفيش ادعاء إن أنظمة المزوّد آمنة. المزوّد شركة منفصلة ليها شروطها وبياناتها.',
          ],
        },
      ],
    },
  },

  /* -------------------------------- contact ------------------------------- */
  {
    key: 'contact',
    path: 'contact',
    nav: { en: 'Contact', ar: 'اتصل بينا' },
    en: {
      title: 'Contact and support',
      lede: 'How to reach a person, and what to include so it is answered in one round.',
      sections: [
        {
          h: 'Support tickets',
          p: [
            'Support runs through tickets inside your account: sign in, open Profile, then Support, and start a ticket. Every ticket is recorded, and the answer appears in the same thread.',
            'The categories are missing reward, rejected survey, account, withdrawal, privacy and other. Picking the right one puts the ticket in the right queue.',
          ],
        },
        {
          h: 'What to include',
          list: [
            'What you did, and the name of the task or offer.',
            'When it happened, with the date and time.',
            'The provider name and its reference or transaction id, if there is one.',
            'The amount you expected.',
            'A screenshot, if you have one.',
          ],
        },
        {
          h: 'Reward disputes',
          p: [
            'A provider reference is what makes a dispute checkable. A reversal can be disputed for 30 days, a person reviews it, and the result is recorded with its reason.',
          ],
        },
        {
          h: 'Privacy requests',
          p: [
            'Use the privacy category for a copy of your data, a correction, or a deletion request. It is tracked like any ticket and answered by the operator.',
          ],
        },
        {
          h: 'What we do not publish',
          p: [
            'EarnHub does not publish an email address or a phone number yet. Every request goes through the ticket system, so it is recorded and cannot be lost in a mailbox. A ticket needs an account, and an account is free.',
          ],
        },
        {
          h: 'Response times',
          p: [
            'No fixed response time is promised. A ticket stays open until it is resolved, and the answer is in the thread rather than in a separate message.',
          ],
        },
      ],
    },
    ar: {
      title: 'اتصل بينا والدعم',
      lede: 'توصل لشخص إزاى، وتكتب إيه عشان الطلب يتحل من أول مرة.',
      sections: [
        {
          h: 'تذاكر الدعم',
          p: [
            'الدعم شغّال بتذاكر جوه حسابك: سجّل دخول، افتح «حسابى»، بعدين «الدعم»، وابدأ تذكرة. كل تذكرة بتتسجل، والرد بيظهر فى نفس المحادثة.',
            'الفئات هى: مكافأة ناقصة، استبيان مرفوض، حساب، سحب، خصوصية، وأخرى. اختيار الفئة الصح بيحط التذكرة فى الطابور الصح.',
          ],
        },
        {
          h: 'تكتب إيه',
          list: [
            'عملت إيه، واسم المهمة أو العرض.',
            'امتى حصل، بالتاريخ والوقت.',
            'اسم المزوّد ومرجعه أو رقم العملية، لو موجود.',
            'المبلغ اللى كنت متوقعه.',
            'سكرين شوت، لو معاك.',
          ],
        },
        {
          h: 'الاعتراض على مكافأة',
          p: [
            'مرجع المزوّد هو اللى بيخلى الاعتراض قابل للفحص. تقدر تعترض على الإرجاع خلال ٣٠ يوم، وشخص بيراجعه، والنتيجة بتتسجل بسببها.',
          ],
        },
        {
          h: 'طلبات الخصوصية',
          p: [
            'استخدم فئة «خصوصية» لطلب نسخة من بياناتك، أو تصحيح، أو حذف. بتتتابع زى أى تذكرة ويرد عليها المشغّل.',
          ],
        },
        {
          h: 'اللى مش بننشره',
          p: [
            'EarnHub مش بتنشر إيميل ولا رقم تليفون لحد دلوقتى. كل طلب بيمشى من نظام التذاكر، عشان يتسجل وما يضيعش فى صندوق بريد. والتذكرة محتاجة حساب، والحساب مجانى.',
          ],
        },
        {
          h: 'وقت الرد',
          p: [
            'مفيش وقت رد ثابت موعود بيه. التذكرة بتفضل مفتوحة لحد ما تتحل، والرد بيبقى فى المحادثة نفسها مش فى رسالة منفصلة.',
          ],
        },
      ],
    },
  },
];

export const CONTENT_KEYS = CONTENT_PAGES.map((page) => page.key);

/** The page body for one language: the source both the app and the build read. */
export function contentFor(key, lang) {
  const page = CONTENT_PAGES.find((item) => item.key === key);
  if (!page) return null;
  return page[lang === 'ar' ? 'ar' : 'en'];
}
