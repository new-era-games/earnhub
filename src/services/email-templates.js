// Every email the platform can send, in both languages, as a subject, a plain
// text body and a small HTML body.
//
// These are pure functions: no config, no network, no database. That is what
// lets the whole email path be tested without a live provider — a test renders
// the same message the real send would, and a transport that records instead of
// sending proves the wiring end to end.
//
// Rules the templates keep:
//   - the link is the only call to action, and it is built by the caller;
//   - nothing in the text promises a reward, a payout or an approval;
//   - every value that comes from a user is escaped before it goes into HTML;
//   - both languages carry the same facts, so a reader never gets a shorter
//     message because they read Arabic.

export const EMAIL_LANGS = ['en', 'ar'];

/** The language to write in: anything Arabic counts as Arabic, everything else English. */
export function pickLang(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return raw.startsWith('ar') ? 'ar' : 'en';
}

/** Accept-Language, in preference order, ignoring quality weights we cannot use. */
export function langFromHeader(header) {
  const raw = String(header ?? '').trim();
  if (!raw) return 'en';
  const first = raw.split(',')[0]?.split(';')[0]?.trim() ?? '';
  return pickLang(first);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const BRAND = { en: 'EarnHub', ar: 'EarnHub' };

function layout({ lang, title, lines, ctaLabel, ctaUrl, footnote }) {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const align = lang === 'ar' ? 'right' : 'left';
  const paragraphs = lines
    .map((line) => `<p style="margin:0 0 14px;line-height:1.6">${escapeHtml(line)}</p>`)
    .join('');
  const button = ctaUrl
    ? `<p style="margin:22px 0"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px">${escapeHtml(ctaLabel)}</a></p>
       <p style="margin:0 0 14px;font-size:13px;color:#555;word-break:break-all">${escapeHtml(ctaUrl)}</p>`
    : '';
  const foot = footnote
    ? `<p style="margin:18px 0 0;font-size:12px;color:#666">${escapeHtml(footnote)}</p>`
    : '';
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:24px;background:#f5f5f5;font-family:system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;color:#111">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:26px;text-align:${align}">
<p style="margin:0 0 18px;font-weight:600">${escapeHtml(BRAND[lang])}</p>
<h1 style="margin:0 0 18px;font-size:20px;line-height:1.35">${escapeHtml(title)}</h1>
${paragraphs}${button}${foot}
</div></body></html>`;
}

const COPY = {
  verify: {
    en: {
      subject: 'Confirm your EarnHub email',
      title: 'Confirm your email',
      lines: [
        'Open the link below to confirm this address on your EarnHub account.',
        'If you did not create an account, ignore this message: nothing changes without the link.',
      ],
      cta: 'Confirm my email',
    },
    ar: {
      subject: 'تأكيد إيميلك على EarnHub',
      title: 'أكّد إيميلك',
      lines: [
        'افتح اللينك اللي تحت عشان تأكّد الإيميل على حسابك فى EarnHub.',
        'لو ماعملتش حساب، اتجاهل الرسالة دى: مفيش أى حاجة بتتغير من غير اللينك.',
      ],
      cta: 'تأكيد الإيميل',
    },
  },
  reset: {
    en: {
      subject: 'Reset your EarnHub password',
      title: 'Reset your password',
      lines: [
        'Open the link below to choose a new password. Every other signed-in device will be signed out.',
        'If you did not ask for this, ignore this message. Your password stays as it is.',
      ],
      cta: 'Choose a new password',
    },
    ar: {
      subject: 'تغيير باسورد EarnHub',
      title: 'غيّر الباسورد',
      lines: [
        'افتح اللينك اللي تحت عشان تختار باسورد جديد. كل الأجهزة التانية اللي داخلة هتخرج.',
        'لو مش إنت اللي طلبت ده، اتجاهل الرسالة. الباسورد بيفضل زى ما هو.',
      ],
      cta: 'اختيار باسورد جديد',
    },
  },
  admin_alert: {
    en: {
      subject: 'EarnHub admin: something needs your attention',
      title: 'Something needs your attention',
      lines: [
        'A change on EarnHub needs a person to look at it.',
        'Open the admin panel to review it. This message is a notification only: nothing was decided by it.',
      ],
      cta: 'Open the admin panel',
    },
    ar: {
      subject: 'لوحة أدمن EarnHub: فيه حاجة محتاجة انتباهك',
      title: 'فيه حاجة محتاجة انتباهك',
      lines: [
        'فيه تغيير على EarnHub محتاج حد يبص عليه.',
        'افتح لوحة الأدمن للمراجعة. الرسالة دى إشعار بس: مفيش أى قرار اتخد بيها.',
      ],
      cta: 'فتح لوحة الأدمن',
    },
  },
  ticket_reply: {
    en: {
      subject: 'Support replied to your EarnHub ticket',
      title: 'Support replied to your ticket',
      lines: ['A member of the EarnHub team answered your ticket.', 'The reply is below.'],
      cta: 'Open the ticket',
    },
    ar: {
      subject: 'السبورت ردّ على تذكرتك فى EarnHub',
      title: 'السبورت ردّ على تذكرتك',
      lines: ['حد من فريق EarnHub ردّ على تذكرتك.', 'الرد تحت.'],
      cta: 'افتح التذكرة',
    },
  },
  ticket_opened: {
    en: {
      subject: 'We received your EarnHub ticket',
      title: 'We received your ticket',
      lines: ['Your message reached the EarnHub team.', 'You can follow the ticket from the link below.'],
      cta: 'Open the ticket',
    },
    ar: {
      subject: 'استلمنا تذكرتك فى EarnHub',
      title: 'استلمنا تذكرتك',
      lines: ['رسالتك وصلت لفريق EarnHub.', 'تقدر تتابع التذكرة من اللينك اللي تحت.'],
      cta: 'افتح التذكرة',
    },
  },
  password_changed: {
    en: {
      subject: 'Your EarnHub password changed',
      title: 'Your password changed',
      lines: [
        'The password on your EarnHub account was just changed, and every session was signed out.',
        'If this was not you, reset the password again from the sign-in screen and contact support.',
      ],
      cta: 'Open EarnHub',
    },
    ar: {
      subject: 'الباسورد بتاع EarnHub اتغير',
      title: 'الباسورد اتغير',
      lines: [
        'الباسورد بتاع حسابك فى EarnHub اتغيّر دلوقتى، وكل الجلسات اتقفلت.',
        'لو ده مش إنت، غيّر الباسورد تانى من شاشة الدخول وكلّم السبورت.',
      ],
      cta: 'افتح EarnHub',
    },
  },
};

export const EMAIL_KINDS = Object.keys(COPY);

/**
 * Render one email. Returns the subject, the plain-text body and the HTML body
 * for the requested language; unknown kinds throw rather than send a blank mail.
 */
export function renderEmail(kind, { lang = 'en', link = null, details = [], footnote = null } = {}) {
  const copy = COPY[kind];
  if (!copy) throw new Error(`Unknown email kind: ${kind}`);
  const l = pickLang(lang);
  const c = copy[l];
  const lines = [...c.lines, ...details.map((d) => String(d))];

  const textParts = [c.title, '', ...lines];
  if (link) textParts.push('', `${c.cta}: ${link}`);
  if (footnote) textParts.push('', String(footnote));
  textParts.push('', BRAND[l]);

  return {
    kind,
    lang: l,
    subject: c.subject,
    text: textParts.join('\n'),
    html: layout({ lang: l, title: c.title, lines, ctaLabel: c.cta, ctaUrl: link, footnote }),
  };
}

/** The verification email, with the lifetime spelled out in the reader's language. */
export function verificationEmail({ lang, link, ttlHours }) {
  const l = pickLang(lang);
  const footnote = l === 'ar'
    ? `اللينك صالح لمدة ${ttlHours} ساعة.`
    : `The link is valid for ${ttlHours} hours.`;
  return renderEmail('verify', { lang: l, link, footnote });
}

export function passwordResetEmail({ lang, link, ttlMinutes }) {
  const l = pickLang(lang);
  const footnote = l === 'ar'
    ? `اللينك صالح لمدة ${ttlMinutes} دقيقة.`
    : `The link is valid for ${ttlMinutes} minutes.`;
  return renderEmail('reset', { lang: l, link, footnote });
}

export function ticketReplyEmail({ lang, link, reference, reply }) {
  const l = pickLang(lang);
  const details = [
    l === 'ar' ? `رقم التذكرة: ${reference}` : `Ticket: ${reference}`,
    l === 'ar' ? `الرد: ${reply}` : `Reply: ${reply}`,
  ];
  return renderEmail('ticket_reply', { lang: l, link, details });
}

export function ticketOpenedEmail({ lang, link, reference, subject }) {
  const l = pickLang(lang);
  const details = [
    l === 'ar' ? `رقم التذكرة: ${reference}` : `Ticket: ${reference}`,
    l === 'ar' ? `الموضوع: ${subject}` : `Subject: ${subject}`,
  ];
  return renderEmail('ticket_opened', { lang: l, link, details });
}

export function passwordChangedEmail({ lang, link }) {
  return renderEmail('password_changed', { lang: pickLang(lang), link });
}
