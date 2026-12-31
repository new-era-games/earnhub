import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderEmail, verificationEmail, passwordResetEmail, ticketReplyEmail, ticketOpenedEmail,
  passwordChangedEmail, pickLang, langFromHeader, escapeHtml, EMAIL_KINDS,
} from '../src/services/email-templates.js';

describe('email templates: both languages, same facts', () => {
  it('every kind renders in English and Arabic with a subject, text and html', () => {
    for (const kind of EMAIL_KINDS) {
      for (const lang of ['en', 'ar']) {
        const mail = renderEmail(kind, { lang, link: 'https://getearnhub.pages.dev/#/x' });
        assert.ok(mail.subject.length > 5, `${kind}/${lang} needs a subject`);
        assert.ok(mail.text.includes('https://getearnhub.pages.dev/#/x'), `${kind}/${lang} text carries the link`);
        assert.ok(mail.html.includes('https://getearnhub.pages.dev/#/x'), `${kind}/${lang} html carries the link`);
        assert.equal(mail.lang, lang);
        assert.match(mail.html, new RegExp(`dir="${lang === 'ar' ? 'rtl' : 'ltr'}"`));
      }
    }
  });

  it('Arabic and English subjects differ, so the reader gets their own language', () => {
    for (const kind of EMAIL_KINDS) {
      const en = renderEmail(kind, { lang: 'en', link: 'https://x' });
      const ar = renderEmail(kind, { lang: 'ar', link: 'https://x' });
      assert.notEqual(en.subject, ar.subject, kind);
      assert.match(ar.subject, /[\u0600-\u06FF]/, `${kind} Arabic subject must be Arabic`);
    }
  });

  it('the verification mail says how long the link lives, in the same language', () => {
    const en = verificationEmail({ lang: 'en', link: 'https://x/#/verify-email?token=t', ttlHours: 24 });
    const ar = verificationEmail({ lang: 'ar', link: 'https://x/#/verify-email?token=t', ttlHours: 24 });
    assert.match(en.text, /valid for 24 hours/);
    assert.match(ar.text, /24/);
    assert.match(ar.text, /ساعة/);
  });

  it('the reset mail says how long the link lives, in the same language', () => {
    const en = passwordResetEmail({ lang: 'en', link: 'https://x', ttlMinutes: 30 });
    const ar = passwordResetEmail({ lang: 'ar', link: 'https://x', ttlMinutes: 30 });
    assert.match(en.text, /30 minutes/);
    assert.match(ar.text, /30/);
    assert.match(ar.text, /دقيقة/);
  });

  it('a ticket reply carries the reference and the reply, escaped', () => {
    const mail = ticketReplyEmail({
      lang: 'en', link: 'https://x/#/support/1', reference: 'EH-1', reply: '<script>alert(1)</script> & more',
    });
    assert.match(mail.text, /EH-1/);
    assert.ok(!mail.html.includes('<script>'), 'html must not carry raw script');
    assert.match(mail.html, /&lt;script&gt;/);
    assert.match(mail.html, /&amp; more/);
  });

  it('the ticket-opened and password-changed mails never promise money', () => {
    const opened = ticketOpenedEmail({ lang: 'ar', link: 'https://x', reference: 'EH-2', subject: 'سحب' });
    const changed = passwordChangedEmail({ lang: 'en', link: 'https://x' });
    for (const mail of [opened, changed]) {
      assert.doesNotMatch(mail.text, /approved|paid|rewarded|تمت الموافقة/i);
    }
    assert.match(changed.text, /signed out/);
  });

  it('an unknown kind throws instead of sending a blank message', () => {
    assert.throws(() => renderEmail('nope', {}), /Unknown email kind/);
  });

  it('picks the language from a value or an Accept-Language header', () => {
    assert.equal(pickLang('ar'), 'ar');
    assert.equal(pickLang('ar-EG'), 'ar');
    assert.equal(pickLang('en-GB'), 'en');
    assert.equal(pickLang(undefined), 'en');
    assert.equal(langFromHeader('ar-EG,ar;q=0.9,en;q=0.8'), 'ar');
    assert.equal(langFromHeader('en-US,en;q=0.9'), 'en');
    assert.equal(langFromHeader(''), 'en');
    assert.equal(langFromHeader(undefined), 'en');
  });

  it('escapes the five characters that matter in HTML', () => {
    assert.equal(escapeHtml(`<&>"'`), '&lt;&amp;&gt;&quot;&#39;');
  });
});
