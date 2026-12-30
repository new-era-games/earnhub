/* EarnHub interface strings: Arabic and English.
 *
 * Every string the user can see lives here, once per language. The interface
 * picks a language at boot (stored choice, then the browser's preference),
 * sets <html lang dir>, and re-renders on change. Arabic switches the whole
 * layout to RTL: styles.css uses logical properties so nothing is mirrored by
 * hand.
 */

export const LANGS = ['en', 'ar'];

export const DICT = {
  /* ------------------------------ shell ------------------------------- */
  'app.title': { en: 'EarnHub — Global Rewards Platform', ar: 'EarnHub — منصة مكافآت عالمية' },
  'loading': { en: 'Loading…', ar: 'جارٍ التحميل…' },
  'error.title': { en: 'Something went wrong', ar: 'حصلت مشكلة' },
  'error.retry': { en: 'Try again', ar: 'جرّب تاني' },
  'preview.banner': {
    en: 'PREVIEW MODE · sample data from a tested build · no live backend, no real accounts or money',
    ar: 'وضع المعاينة · بيانات تجريبية من نسخة متختبرة · مفيش سيرفر حقيقى ولا حسابات ولا فلوس',
  },
  'admin.only.title': { en: 'Admins only', ar: 'للأدمن بس' },
  'admin.only.body': {
    en: 'The server rejects this page for non-admin accounts (403).',
    ar: 'السيرفر بيرفض الصفحة دى لأى حساب مش أدمن (403).',
  },
  'lang.switch': { en: 'العربية', ar: 'English' },
  'lang.switchLabel': { en: 'Switch to Arabic', ar: 'التحويل للإنجليزية' },

  /* ------------------------------- nav -------------------------------- */
  'nav.home': { en: 'Home', ar: 'الرئيسية' },
  'nav.earn': { en: 'Earn', ar: 'اكسب' },
  'nav.wallet': { en: 'Wallet', ar: 'المحفظة' },
  'nav.invite': { en: 'Invite', ar: 'ادعُ صاحبك' },
  'nav.profile': { en: 'Profile', ar: 'حسابى' },
  'topbar.signIn': { en: 'Sign in', ar: 'دخول' },
  'topbar.getStarted': { en: 'Get started', ar: 'ابدأ' },
  'topbar.signOut': { en: 'Sign out', ar: 'خروج' },

  /* ----------------------------- landing ------------------------------ */
  'landing.badge': { en: 'Phase 3 · financial foundation', ar: 'المرحلة 3 · الأساس المالى' },
  'landing.h1a': { en: 'Earn honestly.', ar: 'اكسب بجد.' },
  'landing.h1b': { en: 'Every cent ', ar: 'كل قرش ' },
  'landing.h1span': { en: 'ledger-verified.', ar: 'متسجل فى الـledger' },
  'landing.lede': {
    en: 'EarnHub pays for rewarded ads, paid surveys, micro-tasks, sponsored offers and referrals. Every balance is computed on the server from an append-only transaction ledger — never from what the browser claims.',
    ar: 'EarnHub بيدفع مقابل إعلانات مكافأة، استبيانات مدفوعة، مهام صغيرة، عروض مموّلة، ودعوات. كل رصيد بيتحسب على السيرفر من ledger للمعاملات مش بيتمسح ولا يتعدّل — مش من كلام المتصفح.',
  },
  'landing.cta.dashboard': { en: 'Open dashboard', ar: 'افتح لوحة الحساب' },
  'landing.cta.register': { en: 'Create free account', ar: 'اعمل حساب مجانى' },
  'landing.cta.tasks': { en: 'Browse tasks', ar: 'اتفرج على المهام' },
  'landing.cta.login': { en: 'I already have an account', ar: 'عندى حساب بالفعل' },
  'landing.f1.title': { en: 'Server-side money', ar: 'الفلوس على السيرفر' },
  'landing.f1.body': {
    en: 'Balances come from the ledger, not a browser field. Duplicate claims are rejected by a unique constraint, so a retry can never double-pay.',
    ar: 'الرصيد جايى من الـledger مش من خانة فى المتصفح. أى claim مكرر بيترفض بقيد unique، فإعادة المحاولة مستحيل تدفع مرتين.',
  },
  'landing.f2.title': { en: 'Real earning paths', ar: 'طرق كسب حقيقية' },
  'landing.f2.body': {
    en: 'Rewarded ads, surveys and offers are wired as provider integrations with signed callbacks — enabled only once a provider is connected.',
    ar: 'الإعلانات والاستبيانات والعروض متوصّلة كتكاملات مزوّدين بـcallbacks موقّعة — ومبتتفعّلش غير لما المزوّد يتوصل فعلاً.',
  },
  'landing.f3.title': { en: 'Referrals that pay out once', ar: 'دعوات بتدفع مرة واحدة' },
  'landing.f3.body': {
    en: 'A referral bonus posts only after the invited account completes a server-verified task, and only once per account.',
    ar: 'مكافأة الدعوة بتتسجل بس بعد ما الحساب المدعو يخلّص مهمة متحقق منها على السيرفر، ومرة واحدة لكل حساب.',
  },
  'landing.live.title': { en: 'What is live in this build', ar: 'إيه الشغال فعلاً فى النسخة دى' },
  'landing.row.accounts.title': { en: 'Accounts & sessions', ar: 'الحسابات والجلسات' },
  'landing.row.accounts.body': {
    en: 'scrypt password hashing, revocable server sessions, role-based access',
    ar: 'تشفير كلمات السر بـscrypt، جلسات على السيرفر ممكن تتلغى، وصلاحيات حسب الدور',
  },
  'landing.row.ledger.title': { en: 'Ledger & wallet', ar: 'الـledger والمحفظة' },
  'landing.row.ledger.body': {
    en: 'append-only entries, database-level overdraft protection',
    ar: 'قيود بتتضاف بس ومبتتعدلش، وحماية من الرصيد السالب على مستوى الداتابيز',
  },
  'landing.row.providers.title': { en: 'Rewarded ads · surveys · offers', ar: 'إعلانات مكافأة · استبيانات · عروض' },
  'landing.row.providers.body': {
    en: 'Earn from offers, surveys and rewarded ads. Every reward is recorded in your ledger the moment it is confirmed.',
    ar: 'اكسب من العروض والاستبيانات والإعلانات. كل مكافأة بتتسجل في سجلك أول ما تتأكد.',
  },
  'landing.row.withdrawals.title': { en: 'Withdrawals', ar: 'السحب' },
  'landing.row.withdrawals.body': {
    en: 'no payout provider connected — the endpoint refuses and moves no money',
    ar: 'مفيش مزوّد تحويل متوصل — الـendpoint بيرفض ومفيش فلوس بتتحرك',
  },
  'landing.noFake': {
    en: 'No fake earnings and no simulated payment confirmations exist in this build.',
    ar: 'مفيش أرباح وهمية ولا تأكيدات دفع صورية فى النسخة دى.',
  },
  'landing.footer': { en: 'EarnHub · Phase 3', ar: 'EarnHub · المرحلة 3' },

  /* ------------------------------ chips ------------------------------- */
  'chip.live': { en: 'live', ar: 'شغال' },
  'chip.notEnabled': { en: 'not enabled', ar: 'غير مفعّل' },
  'chip.notActive': { en: 'not active', ar: 'مش مفعّل' },
  'chip.ready': { en: 'ready', ar: 'جاهز' },
  'chip.completed': { en: 'completed', ar: 'خلصت' },
  'chip.provider': { en: 'provider', ar: 'مزوّد' },
  'chip.serverVerified': { en: 'server-verified', ar: 'متحقق منه على السيرفر' },
  'chip.bonusPaid': { en: 'bonus paid', ar: 'المكافأة اتدفعت' },
  'chip.pendingFirstTask': { en: 'pending first task', ar: 'مستنى أول مهمة' },

  /* ------------------------------- auth ------------------------------- */
  'login.title': { en: 'Welcome back', ar: 'أهلاً برجوعك' },
  'login.sub': { en: 'Sign in to your EarnHub account.', ar: 'ادخل على حسابك فى EarnHub.' },
  'login.submit': { en: 'Sign in', ar: 'دخول' },
  'login.newHere': { en: 'New here?', ar: 'أول مرة معانا؟' },
  'login.createLink': { en: 'Create an account', ar: 'اعمل حساب' },
  'login.preview': { en: 'Enter preview (sample account)', ar: 'دخول المعاينة (حساب تجريبى)' },
  'register.title': { en: 'Create your account', ar: 'اعمل حسابك' },
  'register.sub': {
    en: 'Free. No card needed. Earnings are ledger-backed.',
    ar: 'مجانى. من غير كارت. الأرباح مسجّلة فى الـledger.',
  },
  'register.submit': { en: 'Create account', ar: 'إنشاء الحساب' },
  'register.haveAccount': { en: 'Already registered?', ar: 'عندك حساب؟' },
  'register.signInLink': { en: 'Sign in', ar: 'دخول' },
  'register.note': {
    en: 'No money is credited at sign-up. Referral bonuses post only after the invited account completes a server-verified task.',
    ar: 'مفيش فلوس بتتضاف وقت التسجيل. مكافأة الدعوة بتتسجل بس بعد ما الحساب المدعو يخلّص مهمة متحقق منها على السيرفر.',
  },
  'field.name': { en: 'Name', ar: 'الاسم' },
  'field.email': { en: 'Email', ar: 'البريد الإلكترونى' },
  'field.password': { en: 'Password', ar: 'كلمة السر' },
  'field.passwordHint': { en: 'At least 10 characters, with a letter and a number.', ar: '10 حروف على الأقل، فيهم حرف ورقم.' },
  'field.referral': { en: 'Referral code (optional)', ar: 'كود الدعوة (اختيارى)' },

  /* ----------------------------- dashboard ---------------------------- */
  'dash.available': { en: 'Available balance', ar: 'الرصيد المتاح' },
  'dash.fromLedger': { en: 'from the ledger', ar: 'من الـledger' },
  'dash.earnedToday': { en: 'Earned today', ar: 'مكسب النهاردة' },
  'dash.dailyCap': { en: 'Daily cap', ar: 'حد اليوم' },
  'dash.capLeft': { en: '{amount} of today\'s cap left.', ar: 'فاضل {amount} من حد النهاردة.' },
  'dash.capReached': { en: 'Daily cap reached — it resets at midnight UTC.', ar: 'وصلت لحد النهاردة — بيتصفّر الساعة 12 بالليل UTC.' },
  'dash.tasks': { en: 'Tasks', ar: 'المهام' },
  'dash.availableTasks': { en: 'Available', ar: 'متاحة' },
  'dash.completed': { en: 'Completed', ar: 'خلصت' },
  'dash.referrals': { en: 'Referrals', ar: 'الدعوات' },
  'dash.invited': { en: 'Invited', ar: 'مدعوين' },
  'dash.rewarded': { en: 'Rewarded', ar: 'اتكافئوا' },
  'dash.providers': { en: 'Provider integrations', ar: 'تكاملات المزوّدين' },
  'dash.earn': { en: 'Earn now', ar: 'اكسب دلوقتى' },
  'dash.earnNote': { en: 'Offers are open. Rewards land in your available balance as soon as an offer is confirmed.', ar: 'العروض مفتوحة. المكافأة بتدخل رصيدك المتاح أول ما العرض يتأكد.' },
  'dash.providersNote': {
    en: 'Reward sources stay switched off until a real provider is connected.',
    ar: 'مصادر المكافآت بتفضل مقفولة لحد ما مزوّد حقيقى يتوصل.',
  },
  'dash.secretConfigured': { en: 'Provider secret configured', ar: 'مفتاح المزوّد متسجّل' },
  'dash.noCredentials': { en: 'No provider credentials yet', ar: 'مفيش بيانات اعتماد للمزوّد لسه' },
  'dash.withdrawals': { en: 'Withdrawals', ar: 'السحب' },
  'dash.payoutConnected': { en: 'Payout provider connected', ar: 'مزوّد التحويل متوصل' },
  'dash.noPayout': { en: 'Withdrawals open soon', ar: 'السحب هيفتح قريب' },
  'dash.recent': { en: 'Recent activity', ar: 'آخر الحركة' },
  'dash.noTx': {
    en: 'No transactions yet. Complete a task to post the first ledger entry.',
    ar: 'مفيش معاملات لسه. خلّص مهمة عشان يتسجل أول قيد فى الـledger.',
  },

  /* ------------------------------- kinds ------------------------------ */
  'kind.task_reward': { en: 'Task reward', ar: 'مكافأة مهمة' },
  'kind.offer_reward': { en: 'Offer reward', ar: 'مكافأة عرض' },
  'kind.survey_reward': { en: 'Survey reward', ar: 'مكافأة استبيان' },
  'kind.ad_reward': { en: 'Rewarded ad', ar: 'إعلان مكافأة' },
  'kind.referral_reward': { en: 'Referral bonus', ar: 'مكافأة دعوة' },
  'kind.admin_adjustment': { en: 'Admin adjustment', ar: 'تعديل من الأدمن' },
  'kind.withdrawal_hold': { en: 'Withdrawal hold', ar: 'حجز سحب' },
  'kind.withdrawal_reversal': { en: 'Withdrawal released', ar: 'تحرير السحب' },
  'kind.withdrawal_reserved': { en: 'Moved to reserved', ar: 'اتحوّل للمحجوز' },
  'kind.withdrawal_reserved_release': { en: 'Reserved released', ar: 'اتحرر المحجوز' },
  'kind.payout_paid': { en: 'Payout taken from reserved', ar: 'الدفع اتخصم من المحجوز' },
  'kind.payout_settled': { en: 'Payout settled', ar: 'الدفع اتسوّى' },
  'kind.reward_pending': { en: 'Reward pending verification', ar: 'مكافأة مستنية تأكيد' },
  'kind.reward_release': { en: 'Pending reward released', ar: 'المكافأة المعلّقة اتحررت' },
  'kind.reward_released': { en: 'Reward available', ar: 'المكافأة بقت متاحة' },
  'kind.reward_reversal': { en: 'Provider reward reversed', ar: 'مكافأة اتلغت من المزوّد' },

  /* ------------------------------- tasks ------------------------------ */
  'tasks.title': { en: 'Earn', ar: 'اكسب' },
  'tasks.openCount': { en: '{n} open', ar: '{n} متاحة' },
  'tasks.lede': {
    en: 'Every claim is verified on the server and posted to the ledger once. Retrying the same claim never pays twice.',
    ar: 'كل claim بيتحقق منه على السيرفر وبيتسجل فى الـledger مرة واحدة. إعادة نفس الـclaim مبتدفعش مرتين.',
  },
  'tasks.reward': { en: 'reward {amount}', ar: 'المكافأة {amount}' },
  'tasks.claim': { en: 'Claim', ar: 'استلم' },
  'tasks.notEnabled': { en: 'Not enabled', ar: 'غير مفعّل' },
  'tasks.providerTitle': { en: 'Provider not connected', ar: 'المزوّد مش متوصل' },
  'tasks.notice': {
    en: 'Provider tasks (ads, surveys, offers) are structure only in this build. They cannot be claimed until the matching provider credentials are configured on the server.',
    ar: 'مهام المزوّدين (إعلانات، استبيانات، عروض) هيكل بس فى النسخة دى. مش ممكن تتستلم غير لما بيانات اعتماد المزوّد تتسجّل على السيرفر.',
  },

  /* ------------------------------ offers ------------------------------ */
  'offers.title': { en: 'Offers', ar: 'العروض' },
  'offers.notConnected': { en: 'provider not connected', ar: 'المزوّد مش متوصل' },
  'offers.payout': { en: 'payout {amount}', ar: 'العائد {amount}' },
  'offers.empty': { en: 'No offers published yet.', ar: 'مفيش عروض منشورة لسه.' },

  /* ------------------------------ wallet ------------------------------ */
  'wallet.availableToWithdraw': { en: 'Available to withdraw', ar: 'متاح للسحب' },
  'wallet.ledgerNote': {
    en: 'Every balance here is the sum of ledger entries. There is no stored balance column that can drift from the transaction history.',
    ar: 'كل رصيد هنا مجموع قيود الـledger. مفيش عمود رصيد مخزّن يقدر يختلف عن سجل المعاملات.',
  },
  'wallet.pending': { en: 'Pending', ar: 'معلّق' },
  'wallet.pendingNote': { en: 'Rewards waiting for provider confirmation', ar: 'مكافآت مستنية تأكيد المزوّد' },
  'wallet.reserved': { en: 'Reserved', ar: 'محجوز' },
  'wallet.reservedNote': { en: 'Held for a withdrawal that is being reviewed', ar: 'محجوز لطلب سحب تحت المراجعة' },
  'wallet.paid': { en: 'Paid out', ar: 'مدفوع' },
  'wallet.paidNote': { en: 'Recorded payouts, with their payment reference', ar: 'مدفوعات مسجّلة بمرجع الدفع بتاعها' },
  'wallet.earnedToday': { en: 'Earned today', ar: 'مكسب النهاردة' },
  'wallet.dailyCap': { en: 'Daily cap {amount}', ar: 'حد اليوم {amount}' },
  'wallet.withdrawals': { en: 'Withdrawals', ar: 'السحب' },
  'wallet.available': { en: 'Available', ar: 'متاح' },
  'wallet.notEnabled': { en: 'Not enabled', ar: 'غير مفعّل' },
  'wallet.minimum': { en: 'Minimum {amount}', ar: 'الحد الأدنى {amount}' },
  'wallet.noPayoutNote': {
    en: 'Withdrawals are not open yet. Your balance is safe and every entry stays in your ledger.',
    ar: 'السحب لسه مقفول. رصيدك محفوظ وكل حركة مسجلة في سجلك.',
  },
  'wallet.requestBtn': { en: 'Request withdrawal', ar: 'طلب سحب' },
  'wm.title': { en: 'Withdrawal methods', ar: 'طرق السحب' },
  'wm.lede': {
    en: 'Only the methods that serve your country are shown. A method is selectable only after a real transfer has been tested and the owner switched it on.',
    ar: 'بنعرض الطرق اللى تخدم بلدك بس. الطريقة مش قابلة للاختيار غير بعد ما تتحرب بتحويل حقيقى ويتم تفعيلها.',
  },
  'wm.none': {
    en: 'No withdrawal method is available for your country yet.',
    ar: 'مفيش طريقة سحب متاحة لبلدك لحد دلوقتى.',
  },
  'wm.state.live': { en: 'Available', ar: 'متاحة' },
  'wm.state.untested': { en: 'Configured, not tested yet', ar: 'مجهّزة، لسه مااتجربتش' },
  'wm.fee': { en: 'Fee', ar: 'الرسوم' },
  'wm.feeNone': { en: 'No fee', ar: 'بدون رسوم' },
  'wm.min': { en: 'Minimum', ar: 'الحد الأدنى' },
  'wm.eta': { en: 'Expected time', ar: 'الوقت المتوقع' },
  'wm.etaValue': { en: '{min}–{max} days after approval', ar: '{min}–{max} يوم بعد الموافقة' },
  'wm.etaInstant': { en: 'Same day after approval', ar: 'نفس اليوم بعد الموافقة' },
  'wm.network': { en: 'Network', ar: 'الشبكة' },
  'wm.address': { en: 'Destination address', ar: 'عنوان الاستلام' },
  'wm.select': { en: 'Choose this method', ar: 'اختار الطريقة دى' },
  'wm.notSelectable': { en: 'Not selectable yet', ar: 'مش قابلة للاختيار لسه' },
  'wm.routeUnconfirmed': { en: 'Route not confirmed by the provider yet', ar: 'المسار لسه محتاج تأكيد من المزوّد' },
  'wd.title': { en: 'Request a withdrawal', ar: 'طلب سحب' },
  'wd.amount': { en: 'Amount in USD', ar: 'المبلغ بالدولار' },
  'wd.amountHint': { en: 'The minimum is shown below. Fees are deducted from the amount.', ar: 'الحد الأدنى مكتوب تحت. الرسوم بتتخصم من المبلغ.' },
  'wd.method': { en: 'Withdrawal method', ar: 'طريقة السحب' },
  'wd.network': { en: 'Network', ar: 'الشبكة' },
  'wd.networkHint': { en: 'Pick the network first: the address format depends on it.', ar: 'اختار الشبكة الأول: شكل العنوان بيعتمد عليها.' },
  'wd.address': { en: 'Receiving address', ar: 'عنوان الاستلام' },
  'wd.addressHint': { en: 'Paste your {network} address.', ar: 'الصق عنوان {network} بتاعك.' },
  'wd.net': { en: 'Net amount you receive', ar: 'الصافى اللى هيوصلك' },
  'wd.gross': { en: 'Amount you withdraw', ar: 'المبلغ اللى بتسحبه' },
  'admin.finance.collected': { en: 'Collected money', ar: 'فلوس محصّلة فعلاً' },
  'admin.finance.collectedNote': { en: 'Settlements recorded, plus nothing else. Expected revenue is not collected.', ar: 'تسويات مسجلة وبس. الإيراد المتوقع مش محصّل.' },
  'admin.finance.reserve': { en: 'Owner reserve', ar: 'احتياطى المالك' },
  'admin.finance.reserveNote': { en: 'Money the owner actually put in to cover payouts.', ar: 'فلوس المالك اللى اتحطت فعلاً لتغطية المدفوعات.' },
  'admin.finance.shortfall': { en: 'Coverage shortfall', ar: 'نقص التغطية' },
  'admin.finance.funded': { en: 'Every balance is covered', ar: 'كل الأرصدة مغطاة' },
  'admin.finance.notFunded': { en: 'Some balances are not covered yet', ar: 'فيه أرصدة لسه مش مغطاة' },
  'admin.finance.fees': { en: 'Platform fees earned', ar: 'رسوم المنصة المحصّلة' },
  'admin.finance.feesNote': { en: 'Sum of the fee on every paid withdrawal.', ar: 'مجموع الرسوم على كل سحب مدفوع.' },
  'admin.finance.reserveTitle': { en: 'Record a reserve movement', ar: 'تسجيل حركة احتياطى' },
  'admin.finance.reserveLede': { en: 'Only money that actually moved. A reason and a reference are required.', ar: 'فلوس اتحركت فعلاً بس. السبب والمرجع مطلوبين.' },
  'admin.finance.settlementTitle': { en: 'Record a provider settlement', ar: 'تسجيل تسوية من مزوّد' },
  'admin.finance.settlementLede': { en: 'This is the only thing that turns expected revenue into collected money.', ar: 'ده الحاجة الوحيدة اللى بتحوّل الإيراد المتوقع لفلوس محصّلة.' },
  'admin.finance.amount': { en: 'Amount (USD)', ar: 'المبلغ (دولار)' },
  'admin.finance.direction': { en: 'Direction', ar: 'الاتجاه' },
  'admin.finance.in': { en: 'Money in', ar: 'فلوس داخلة' },
  'admin.finance.out': { en: 'Money out', ar: 'فلوس خارجة' },
  'admin.finance.reason': { en: 'Reason', ar: 'السبب' },
  'admin.finance.reference': { en: 'Transfer reference', ar: 'مرجع التحويل' },
  'admin.finance.provider': { en: 'Provider', ar: 'المزوّد' },
  'admin.finance.source': { en: 'Transfer source', ar: 'مصدر التحويل' },
  'admin.finance.note': { en: 'Note', ar: 'ملاحظة' },
  'admin.finance.saveReserve': { en: 'Save movement', ar: 'حفظ الحركة' },
  'admin.finance.saveSettlement': { en: 'Save settlement', ar: 'حفظ التسوية' },
  'admin.finance.reserveSaved': { en: 'Reserve movement recorded', ar: 'حركة الاحتياطى اتسجلت' },
  'admin.finance.settlementSaved': { en: 'Settlement recorded', ar: 'التسوية اتسجلت' },
  'admin.finance.recent': { en: 'Recent movements and settlements', ar: 'آخر الحركات والتسويات' },
  'admin.ov.users': { en: 'Users', ar: 'المستخدمين' },
  'admin.ov.activeUsers': { en: '{n} active', ar: '{n} نشط' },
  'admin.ov.suspended': { en: '{n} suspended', ar: '{n} موقوف' },
  'admin.ov.newUsers': { en: 'New users today', ar: 'مستخدمين جدد النهاردة' },
  'admin.ov.newRange': { en: 'Week {week} · Month {month}', ar: 'الأسبوع {week} · الشهر {month}' },
  'admin.ov.withdrawable': { en: 'Withdrawable', ar: 'متاح للسحب' },
  'admin.ov.pending': { en: 'Pending {amount}', ar: 'معلّق {amount}' },
  'admin.ov.earned': { en: 'Earned', ar: 'مكتسب' },
  'admin.ov.confirmedRevenue': { en: 'Confirmed revenue {amount}', ar: 'إيراد مؤكد {amount}' },
  'admin.ov.paid': { en: 'Paid out', ar: 'مدفوع' },
  'admin.ov.fees': { en: 'Platform fees {amount}', ar: 'رسوم المنصة {amount}' },
  'admin.ov.pendingWithdrawals': { en: 'Pending withdrawals', ar: 'طلبات سحب معلّقة' },
  'admin.ov.position': { en: 'Coverage position', ar: 'موقف التغطية' },
  'admin.ov.funded': { en: 'Fully funded', ar: 'مغطّى بالكامل' },
  'admin.ov.shortfall': { en: 'Shortfall {amount}', ar: 'نقص تغطية {amount}' },
  'admin.ov.liabilities': { en: 'Liabilities', ar: 'التزامات' },
  'admin.ov.reserve': { en: 'Reserve', ar: 'احتياطي' },
  'admin.ov.collected': { en: 'Collected', ar: 'محصّل' },
  'admin.ov.positionNote': {
    en: 'Liabilities are what users can still withdraw. Collected and the reserve are real money; expected provider revenue is never counted as collected.',
    ar: 'الالتزامات هي اللي المستخدمين لسه يقدروا يسحبوه. المحصّل والاحتياطي فلوس حقيقية؛ الإيراد المتوقع من المزوّدين ما بيتحسبش محصّل.',
  },
  'admin.ov.charts': { en: 'Trends', ar: 'الاتجاهات' },
  'admin.ov.earnedChart': { en: 'Rewards earned', ar: 'مكافآت مكتسبة' },
  'admin.ov.usersChart': { en: 'New users', ar: 'مستخدمين جدد' },
  'admin.ov.paidChart': { en: 'Paid out', ar: 'مدفوع' },
  'admin.chart.empty': { en: 'Nothing recorded in this range yet.', ar: 'مفيش أي حاجة متسجلة في الفترة دي لسه.' },
  'admin.range.daily': { en: 'Daily', ar: 'يومي' },
  'admin.range.weekly': { en: 'Weekly', ar: 'أسبوعي' },
  'admin.range.monthly': { en: 'Monthly', ar: 'شهري' },
  'admin.range.yearly': { en: 'Yearly', ar: 'سنوي' },
  'admin.nav.roles': { en: 'Roles', ar: 'الأدوار' },
  'admin.roles.title': { en: 'Admin roles', ar: 'أدوار الأدمن' },
  'admin.roles.note': {
    en: 'Each role is a fixed set of permissions the server checks on every request. Changing a role is written to the audit log.',
    ar: 'كل دور مجموعة صلاحيات ثابتة السيرفر بيتحقق منها في كل طلب. تغيير الدور بيتسجل في سجل التعديلات.',
  },
  'admin.roles.role': { en: 'Role', ar: 'الدور' },
  'admin.roles.since': { en: 'Added', ar: 'تاريخ الإضافة' },
  'admin.roles.saved': { en: 'Role updated', ar: 'الدور اتحدّث' },
  'wd.platformFee': { en: 'EarnHub fee ({percent}%)', ar: 'رسوم EarnHub ({percent}%)' },
  'wd.providerFee': { en: 'Provider transfer fee', ar: 'رسوم التحويل عند المزوّد' },
  'wd.fxNote': {
    en: 'EGP is an estimate at {rate} EGP per USD (source: {source}), last updated {date}.',
    ar: 'الجنيه تقديرى بسعر {rate} جنيه للدولار (المصدر: {source})، آخر تحديث {date}.',
  },
  'wd.fxManual': { en: 'set by an admin', ar: 'محدد من الأدمن' },
  'wd.fxAuto': { en: 'automatic', ar: 'تلقائى' },
  'wd.fxStale': { en: 'the rate could not be refreshed, so this is the last known one', ar: 'السعر مااتحدّثش، وده آخر سعر معروف' },
  'wd.fxNone': { en: 'No EGP rate has been set, so no estimate is shown.', ar: 'مفيش سعر صرف متسجل، فمفيش تقدير بالجنيه.' },
  'wd.pickNetworkFirst': { en: 'Choose the network before entering the address.', ar: 'اختار الشبكة قبل ما تدخل العنوان.' },
  'wd.pickMethod': { en: 'Choose a withdrawal method.', ar: 'اختار طريقة السحب.' },
  'wd.confirmFirst': { en: 'Confirm the network before sending the request.', ar: 'أكّد الشبكة قبل ما تبعت الطلب.' },
  'wd.warningEvm': {
    en: 'You chose {network}. The same 0x address can be an ERC20 or a BEP20 address. Sending on the wrong network cannot be recovered.',
    ar: 'اخترت {network}. نفس العنوان اللى بيبدأ بـ0x ممكن يكون ERC20 أو BEP20. التحويل على الشبكة الغلط مش بيرجع.',
  },
  'wd.warningOne': {
    en: 'You chose {network}. Send only on {network}: an address from another network will be refused.',
    ar: 'اخترت {network}. التحويل على {network} بس: أى عنوان من شبكة تانية هيترفض.',
  },
  'wd.confirm': { en: 'I confirm the network is {network}', ar: 'بأكد إن الشبكة هى {network}' },
  'wd.confirmGeneric': { en: 'I confirm the details above are correct', ar: 'بأكد إن البيانات اللى فوق صح' },
  'wd.submit': { en: 'Send the request', ar: 'ابعت الطلب' },
  'wd.noneLive': { en: 'No method is available yet', ar: 'مفيش طريقة متاحة لسه' },
  'wd.noneLiveNote': {
    en: 'Every method is configured but not tested yet, so none can be requested. Each one switches on after a real transfer is verified.',
    ar: 'كل الطرق مجهّزة بس لسه مااتجربتش، فمفيش واحدة ممكن تتطلب. كل طريقة بتتفعّل بعد ما تتحرب بتحويل حقيقى.',
  },
  'wd.notLive': {
    en: 'This method is configured but not available yet: it cannot be requested until it is tested with a real transfer and switched on.',
    ar: 'الطريقة دى مجهّزة بس مش متاحة لسه: مش ممكن تطلبها غير بعد ما تتحرب بتحويل حقيقى وتتفعّل.',
  },
  'wd.manualNote': {
    en: 'Requests are reviewed and paid by hand, with a transfer reference recorded for every payout.',
    ar: 'الطلبات بتراجع وبتتدفع بإيد، وكل دفعة بيتسجل لها مرجع تحويل.',
  },
  'wd.created': { en: 'Withdrawal request created for {amount}', ar: 'طلب السحب اتعمل بمبلغ {amount}' },
  'wm.countryMissing': {
    en: 'Add your country in your profile so we can show the methods that work there.',
    ar: 'حدّد بلدك في البروفايل عشان نعرض الطرق اللى تشتغل هناك.',
  },
  'wallet.history': { en: 'Transaction history', ar: 'سجل المعاملات' },
  'wallet.noEntries': { en: 'No ledger entries yet.', ar: 'مفيش قيود فى الـledger لسه.' },

  /* ----------------------------- referrals ---------------------------- */
  'ref.title': { en: 'Invite friends', ar: 'ادعُ أصحابك' },
  'ref.lede': {
    en: 'Share your code. The bonus posts to your ledger after your friend completes their first server-verified task.',
    ar: 'شارك الكود بتاعك. المكافأة بتتسجل فى الـledger بعد ما صاحبك يخلّص أول مهمة متحقق منها على السيرفر.',
  },
  'ref.copy': { en: 'Copy', ar: 'نسخ' },
  'ref.invited': { en: 'Invited', ar: 'مدعوين' },
  'ref.rewarded': { en: 'Rewarded', ar: 'اتكافئوا' },
  'ref.yourInvites': { en: 'Your invites', ar: 'دعواتك' },
  'ref.joined': { en: 'joined {date}', ar: 'انضم {date}' },
  'ref.empty': { en: 'No invites yet. Share your code to get started.', ar: 'مفيش دعوات لسه. شارك الكود عشان تبدأ.' },

  /* ------------------------------ profile ----------------------------- */
  'profile.title': { en: 'Profile', ar: 'حسابى' },
  'field.displayName': { en: 'Display name', ar: 'الاسم الظاهر' },
  'field.country': { en: 'Country', ar: 'البلد' },
  'field.countryHint': {
    en: 'Required before the "add your country" task can be claimed.',
    ar: 'مطلوب قبل ما تقدر تستلم مهمة «ضيف بلدك».',
  },
  'field.countryPlaceholder': { en: 'e.g. Egypt', ar: 'مثال: مصر' },
  'profile.save': { en: 'Save profile', ar: 'احفظ البيانات' },
  'profile.changePassword': { en: 'Change password', ar: 'تغيير كلمة السر' },
  'field.currentPassword': { en: 'Current password', ar: 'كلمة السر الحالية' },
  'field.newPassword': { en: 'New password', ar: 'كلمة السر الجديدة' },
  'profile.updatePassword': { en: 'Update password', ar: 'حدّث كلمة السر' },
  'profile.passwordNote': { en: 'Changing the password revokes every existing session.', ar: 'تغيير كلمة السر بيلغى كل الجلسات المفتوحة.' },
  'profile.admin': { en: 'Admin', ar: 'الأدمن' },
  'profile.adminNote': { en: 'Server-side role check on every admin endpoint.', ar: 'فحص الدور على السيرفر فى كل endpoint أدمن.' },
  'profile.openAdmin': { en: 'Open admin dashboard', ar: 'افتح لوحة الأدمن' },
  'profile.session': { en: 'Session', ar: 'الجلسة' },
  'profile.signedInAs': { en: 'Signed in as {email} · {mode}', ar: 'داخل بحساب {email} · {mode}' },
  'profile.previewSession': { en: 'preview session', ar: 'جلسة معاينة' },
  'profile.liveSession': { en: 'live session', ar: 'جلسة حقيقية' },

  /* ------------------------------- admin ------------------------------ */
  'admin.title': { en: 'Admin', ar: 'الأدمن' },
  'admin.role': { en: 'role: admin', ar: 'الدور: أدمن' },
  'admin.users': { en: 'Users', ar: 'المستخدمين' },
  'admin.suspended': { en: '{n} suspended', ar: '{n} موقوفين' },
  'admin.ledgerEntries': { en: 'Ledger entries', ar: 'قيود الـledger' },
  'admin.credited': { en: '{amount} credited', ar: '{amount} اتضافت' },
  'admin.fraud': { en: 'Fraud flags', ar: 'إنذارات احتيال' },
  'admin.completions': { en: '{n} completions', ar: '{n} إنجاز' },
  'admin.adjust': { en: 'Adjust a balance', ar: 'تعديل رصيد' },
  'admin.adjustNote': { en: 'Writes an audited ledger entry. The reason is stored with it.', ar: 'بيكتب قيد فى الـledger مع تسجيل فى الأوديت. السبب بيتخزن معاه.' },
  'field.userId': { en: 'User ID', ar: 'كود المستخدم' },
  'field.amount': { en: 'Amount in cents (negative to debit)', ar: 'المبلغ بالسنت (سالب للخصم)' },
  'field.amountPlaceholder': { en: 'e.g. 250', ar: 'مثال: 250' },
  'field.reason': { en: 'Reason', ar: 'السبب' },
  'field.reasonPlaceholder': { en: 'Support goodwill credit', ar: 'تعويض من الدعم' },
  'admin.postAdjustment': { en: 'Post adjustment', ar: 'نفّذ التعديل' },
  'th.user': { en: 'User', ar: 'المستخدم' },
  'th.role': { en: 'Role', ar: 'الدور' },
  'th.status': { en: 'Status', ar: 'الحالة' },
  'th.balance': { en: 'Balance', ar: 'الرصيد' },
  'th.risk': { en: 'Risk', ar: 'الخطورة' },
  'th.when': { en: 'When', ar: 'الوقت' },
  'th.admin': { en: 'Admin', ar: 'الأدمن' },
  'th.action': { en: 'Action', ar: 'الإجراء' },
  'th.target': { en: 'Target', ar: 'الهدف' },
  'admin.suspend': { en: 'Suspend', ar: 'إيقاف' },
  'admin.activate': { en: 'Activate', ar: 'تنشيط' },
  'admin.withdrawals': { en: 'Withdrawals', ar: 'السحب' },
  'admin.enabled': { en: 'enabled', ar: 'مفعّل' },
  'admin.approve': { en: 'Approve', ar: 'موافقة' },
  'admin.reject': { en: 'Reject', ar: 'رفض' },
  'admin.noWithdrawals': {
    en: 'No withdrawal requests. Withdrawals are disabled until a payout provider is connected.',
    ar: 'مفيش طلبات سحب. السحب مقفول لحد ما مزوّد تحويل يتوصل.',
  },
  'admin.audit': { en: 'Audit log', ar: 'سجل الأوديت' },
  'admin.noAudit': { en: 'No admin actions yet.', ar: 'مفيش إجراءات أدمن لسه.' },
  'admin.activity': { en: 'Activity & provider events', ar: 'النشاط وأحداث المزوّدين' },
  'admin.noActivity': { en: 'No activity recorded.', ar: 'مفيش نشاط متسجل.' },

  /* -------------------- notifications / faq / support ------------------ */
  'nav.notifications': { en: 'Notifications', ar: 'الإشعارات' },
  'nav.faq': { en: 'FAQ', ar: 'أسئلة شائعة' },
  'nav.support': { en: 'Support', ar: 'الدعم' },
  'nav.settings': { en: 'Settings', ar: 'الإعدادات' },
  'notif.title': { en: 'Notifications', ar: 'الإشعارات' },
  'notif.empty': { en: 'Nothing yet. Rewards, withdrawal decisions and support replies show up here.', ar: 'مفيش حاجة لسه. المكافآت وقرارات السحب وردود الدعم بتظهر هنا.' },
  'notif.markAll': { en: 'Mark all read', ar: 'علّم الكل كمقروء' },
  'notif.unread': { en: '{n} new', ar: '{n} جديد' },
  'notif.allRead': { en: 'All notifications marked read', ar: 'كل الإشعارات اتعلّمت كمقروءة' },

  'faq.title': { en: 'Frequently asked questions', ar: 'أسئلة شائعة' },
  'faq.subtitle': {
    en: 'Answers describe what the platform actually does today. Nothing here promises an amount or a date.',
    ar: 'الإجابات بتوصف اللى المنصة بتعمله فعلاً النهاردة. مفيش حاجة هنا بتوعد بمبلغ أو بتاريخ.',
  },

  'support.title': { en: 'Support', ar: 'الدعم' },
  'support.subtitle': {
    en: 'Open a ticket and keep the reference number. Every ticket has a thread you can follow.',
    ar: 'افتح تذكرة واحتفظ بالرقم المرجعى. كل تذكرة فيها محادثة تقدر تتابعها.',
  },
  'support.new': { en: 'New ticket', ar: 'تذكرة جديدة' },
  'support.subject': { en: 'Subject', ar: 'الموضوع' },
  'support.category': { en: 'Category', ar: 'الفئة' },
  'support.message': { en: 'What happened?', ar: 'إيه اللى حصل؟' },
  'support.submit': { en: 'Send ticket', ar: 'ابعت التذكرة' },
  'support.empty': { en: 'No tickets yet.', ar: 'مفيش تذاكر لسه.' },
  'support.reference': { en: 'Reference {ref}', ar: 'المرجع {ref}' },
  'support.reply': { en: 'Write a reply', ar: 'اكتب رد' },
  'support.sendReply': { en: 'Send reply', ar: 'ابعت الرد' },
  'support.created': { en: 'Ticket {ref} created', ar: 'التذكرة {ref} اتعملت' },
  'support.sent': { en: 'Message sent', ar: 'الرسالة اتبعتت' },
  'support.status.open': { en: 'open', ar: 'مفتوحة' },
  'support.status.awaiting_user': { en: 'waiting for you', ar: 'مستنية ردك' },
  'support.status.resolved': { en: 'resolved', ar: 'اتحلّت' },
  'support.status.closed': { en: 'closed', ar: 'مقفولة' },
  'support.cat.missing_reward': { en: 'Missing reward', ar: 'مكافأة ناقصة' },
  'support.cat.rejected_survey': { en: 'Rejected survey', ar: 'استبيان مرفوض' },
  'support.cat.account': { en: 'Account access', ar: 'حسابى' },
  'support.cat.withdrawal': { en: 'Withdrawal', ar: 'سحب' },
  'support.cat.privacy': { en: 'Privacy request', ar: 'طلب خصوصية' },
  'support.cat.other': { en: 'Something else', ar: 'حاجة تانية' },

  'settings.title': { en: 'Settings', ar: 'الإعدادات' },
  'settings.language': { en: 'Interface language', ar: 'لغة الواجهة' },
  'settings.emailNotifications': { en: 'Account emails', ar: 'إيميلات الحساب' },
  'settings.emailHint': {
    en: 'Security and reward notices about your own account.',
    ar: 'تنبيهات الأمان والمكافآت الخاصة بحسابك.',
  },
  'settings.marketing': { en: 'Marketing messages', ar: 'رسائل تسويقية' },
  'settings.marketingHint': {
    en: 'Optional and separate from account emails. Off until you turn it on.',
    ar: 'اختيارى ومنفصل عن إيميلات الحساب. مقفول لحد ما تفتحه.',
  },
  'settings.save': { en: 'Save settings', ar: 'احفظ الإعدادات' },
  'settings.saved': { en: 'Settings saved', ar: 'الإعدادات اتحفظت' },
  'profile.help': { en: 'Help & settings', ar: 'المساعدة والإعدادات' },

  /* ----------------------------- policies ----------------------------- */
  'nav.policies': { en: 'Terms & policies', ar: 'الشروط والسياسات' },
  'policies.title': { en: 'Terms and policies', ar: 'الشروط والسياسات' },
  'policies.subtitle': {
    en: 'These documents describe what EarnHub actually does. Each has a version number, and both languages share it.',
    ar: 'المستندات دى بتوصف اللى EarnHub بيعمله فعلاً. كل واحد ليه رقم نسخة، والنسختين عربى وإنجليزى ليهم نفس الرقم.',
  },
  'policies.version': { en: 'Version {v}', ar: 'نسخة {v}' },
  'policies.effective': { en: 'Effective {date}', ar: 'سارية من {date}' },
  'policies.read': { en: 'Read', ar: 'اقرأ' },
  'policies.back': { en: 'All documents', ar: 'كل المستندات' },
  'policies.acceptRequired': { en: 'You need to accept the updated documents to keep earning.', ar: 'محتاج تقبل المستندات المحدّثة عشان تكمّل كسب.' },
  'policies.accept': { en: 'I accept', ar: 'أوافق' },
  'policies.accepted': { en: 'Accepted. Thank you.', ar: 'تم القبول. شكراً.' },
  'policies.signupConsent': {
    en: 'I have read and accept the Terms of Service and the Privacy Policy.',
    ar: 'قرأت ووافقت على شروط الخدمة وسياسة الخصوصية.',
  },
  'policies.signupConsentRequired': {
    en: 'You must accept the terms and the privacy policy to create an account.',
    ar: 'لازم تقبل الشروط وسياسة الخصوصية عشان تعمل حساب.',
  },
  'admin.nav.policies': { en: 'Policies', ar: 'السياسات' },
  'admin.policies.versions': { en: 'Published versions', ar: 'النسخ المنشورة' },
  'admin.policies.review': { en: 'Needs owner or lawyer', ar: 'محتاج المالك أو محامى' },
  'admin.policies.acceptances': { en: 'Acceptance records', ar: 'سجلات القبول' },

  /* --------------------------- admin panels --------------------------- */
  'admin.nav.overview': { en: 'Overview', ar: 'نظرة عامة' },
  'admin.nav.users': { en: 'Users', ar: 'المستخدمين' },
  'admin.nav.rewards': { en: 'Rewards', ar: 'المكافآت' },
  'admin.nav.withdrawals': { en: 'Withdrawals', ar: 'السحب' },
  'admin.nav.support': { en: 'Support', ar: 'الدعم' },
  'admin.nav.finance': { en: 'Finance', ar: 'المالية' },
  'admin.nav.fraud': { en: 'Fraud alerts', ar: 'إنذارات الاحتيال' },
  'admin.nav.providers': { en: 'Providers', ar: 'المزوّدين' },
  'admin.nav.audit': { en: 'Audit log', ar: 'سجل التدقيق' },
  'admin.finance.liabilities': { en: 'User liabilities', ar: 'التزامات المستخدمين' },
  'admin.finance.available': { en: 'Available to users', ar: 'متاح للمستخدمين' },
  'admin.finance.pending': { en: 'Pending rewards', ar: 'مكافآت معلّقة' },
  'admin.finance.reserved': { en: 'Reserved for withdrawals', ar: 'محجوز للسحب' },
  'admin.finance.paid': { en: 'Paid out', ar: 'مدفوع' },
  'admin.finance.revenue': { en: 'Confirmed provider revenue', ar: 'إيراد المزوّدين المؤكد' },
  'admin.finance.revenuePending': { en: 'Pending revenue', ar: 'إيراد معلّق' },
  'admin.finance.rewards': { en: 'Rewards issued', ar: 'مكافآت صادرة' },
  'admin.finance.margin': { en: 'Gross margin', ar: 'الهامش الإجمالي' },
  'admin.finance.noMargin': { en: 'Not computable yet', ar: 'مش متاح حسابه لسه' },
  'admin.finance.basis': { en: 'Basis: {basis}', ar: 'الأساس: {basis}' },
  'admin.rewards.title': { en: 'Recent ledger entries', ar: 'آخر قيود الـledger' },
  'admin.rewards.reverse': { en: 'Reverse', ar: 'عكس' },
  'admin.rewards.reason': { en: 'Reason (required, at least 8 characters)', ar: 'السبب (مطلوب، 8 حروف على الأقل)' },
  'admin.rewards.reversed': { en: 'Reward reversed and the user was notified', ar: 'المكافأة اتعكست وتم إشعار المستخدم' },
  'admin.fraud.severity': { en: 'Severity', ar: 'الخطورة' },
  'admin.fraud.all': { en: 'All', ar: 'الكل' },
  'admin.fraud.empty': { en: 'No alerts recorded.', ar: 'مفيش إنذارات مسجلة.' },
  'admin.providers.title': { en: 'Provider monitoring', ar: 'مراقبة المزوّدين' },
  'admin.providers.confirmed': { en: 'Confirmed revenue', ar: 'الإيراد المؤكد' },
  'admin.providers.credited': { en: 'Credited to users', ar: 'المضاف للمستخدمين' },
  'admin.providers.margin': { en: 'Difference', ar: 'الفرق' },
  'admin.providers.discrepancies': { en: 'Discrepancies', ar: 'الفروقات' },
  'admin.providers.none': { en: 'None', ar: 'مفيش' },
  'admin.providers.creditedNoRevenue': { en: 'Credited without recorded revenue', ar: 'مضاف بدون إيراد مسجّل' },
  'admin.providers.revenueNoCredit': { en: 'Revenue without a user credit', ar: 'إيراد بدون إضافة لمستخدم' },
  'admin.providers.events': { en: 'Recent provider events', ar: 'آخر أحداث المزوّدين' },
  'admin.support.title': { en: 'Support tickets', ar: 'تذاكر الدعم' },
  'admin.support.reply': { en: 'Reply', ar: 'رد' },
  'admin.support.empty': { en: 'No tickets.', ar: 'مفيش تذاكر.' },
  'admin.support.resolve': { en: 'Mark resolved', ar: 'اتحلّت' },

  /* ------------------------------ toasts ------------------------------ */
  'toast.previewReadOnly': {
    en: 'Preview mode is read-only. Start the API server to use this action.',
    ar: 'وضع المعاينة للقراءة بس. شغّل الـAPI عشان تستخدم الإجراء ده.',
  },
  'toast.codeCopied': { en: 'Referral code copied', ar: 'كود الدعوة اتنسخ' },
  'toast.previewSession': { en: 'Preview session: sample account, no real money', ar: 'جلسة معاينة: حساب تجريبى، مفيش فلوس حقيقية' },
  'toast.signedIn': { en: 'Signed in', ar: 'تم الدخول' },
  'toast.accountCreated': { en: 'Account created', ar: 'الحساب اتعمل' },
  'toast.claimed': { en: '+{amount} posted to your ledger', ar: '+{amount} اتسجلت فى الـledger' },
  'toast.profileSaved': { en: 'Profile saved', ar: 'البيانات اتحفظت' },
  'toast.passwordChanged': { en: 'Password changed. Please sign in again', ar: 'كلمة السر اتغيرت. ادخل تانى.' },
  'toast.adjustPosted': { en: 'Adjustment posted · balance {amount}', ar: 'التعديل اتنفّذ · الرصيد {amount}' },
  'toast.suspended': { en: 'Account suspended', ar: 'الحساب اتوقف' },
  'toast.activated': { en: 'Account activated', ar: 'الحساب اتفعّل' },
  'toast.decision': { en: 'Decision recorded. No payout was executed.', ar: 'القرار اتسجل. مفيش تحويل اتنفّذ.' },
  'toast.apiOffline': { en: 'API offline: the EarnHub server is not reachable from this page.', ar: 'الـAPI مش شغال: سيرفر EarnHub مش قابل للوصول من الصفحة دى.' },
  'api.network': { en: 'Cannot reach the EarnHub API', ar: 'مش قادر أوصل لـAPI بتاع EarnHub' },
  'api.failed': { en: 'Request failed ({status})', ar: 'الطلب فشل ({status})' },
};

const STORAGE_KEY = 'earnhub.lang';

export function normalizeLang(value) {
  const v = String(value || '').toLowerCase();
  return v.startsWith('ar') ? 'ar' : 'en';
}

export function storedLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? normalizeLang(saved) : null;
  } catch {
    return null;
  }
}

export function pickLang(navLang, saved) {
  return normalizeLang(saved || navLang || 'en');
}

export function dirOf(lang) {
  return normalizeLang(lang) === 'ar' ? 'rtl' : 'ltr';
}

export function localeOf(lang) {
  // Latin digits in both languages: money and dates must stay unambiguous.
  return normalizeLang(lang) === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US';
}

export function translate(lang, key, vars) {
  const entry = DICT[key];
  const l = normalizeLang(lang);
  const text = entry ? (entry[l] ?? entry.en) : key;
  if (!vars) return text;
  return String(text).replace(/\{(\w+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
  ));
}
