import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

/**
 * The email path end to end, without a live provider.
 *
 * The transport is the only thing that changes between these tests and
 * production: `resend` with a captured fetch proves what would go out the
 * moment a key exists, and `none` proves nothing is pretended.
 */
describe('email plumbing', () => {
  const realFetch = globalThis.fetch;
  let sent = [];

  after(() => { globalThis.fetch = realFetch; });

  function captureFetch() {
    sent = [];
    globalThis.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      sent.push({ url, body, auth: opts.headers.authorization });
      return { ok: true, json: async () => ({ id: `msg_${sent.length}` }) };
    };
  }

  const tokenFrom = (text, path) => {
    const match = String(text).match(new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`));
    return match ? match[1] : null;
  };

  describe('with a provider key configured', () => {
    let ctx;
    let user;
    let token;
    let admin;

    before(async () => {
      captureFetch();
      ctx = await makeApp({
        EMAIL_TRANSPORT: 'resend',
        EMAIL_API_KEY: 'k_test_key',
        EMAIL_FROM: 'no-reply@earnhub.test',
        CLIENT_ORIGIN: 'https://getearnhub.pages.dev',
      });
      const reg = await ctx.register('mail-user@test.local');
      user = reg.body.user;
      token = reg.body.token;
      admin = await ctx.makeAdmin('admin-mail@test.local');
    });


    it('a password change sends the password-changed mail in the reader\'s language', async () => {
      const reg = await ctx.register('pw-change@test.local');
      const res = await ctx.request('/api/me/password', {
        method: 'POST', token: reg.body.token,
        body: { currentPassword: 'TestPassword123', newPassword: 'TestPassword456' },
        headers: { 'accept-language': 'ar-EG,ar;q=0.9' },
      });
      assert.equal(res.status, 200);
      const mail = sent.at(-1);
      assert.equal(mail.url, 'https://api.resend.com/emails');
      assert.match(mail.body.subject, /[\u0600-\u06FF]/, 'the subject is Arabic');
      assert.equal(mail.body.to[0], 'pw-change@test.local');
    });
    it('sends the verification mail in Arabic when the reader is Arabic', async () => {
      const res = await ctx.request('/api/auth/verify-email/request', {
        method: 'POST', token, headers: { 'accept-language': 'ar-EG,ar;q=0.9' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.sent, true);
      const mail = sent.at(-1);
      assert.equal(mail.url, 'https://api.resend.com/emails');
      assert.equal(mail.auth, 'Bearer k_test_key');
      assert.equal(mail.body.from, 'no-reply@earnhub.test');
      assert.deepEqual(mail.body.to, ['mail-user@test.local']);
      assert.match(mail.body.subject, /[\u0600-\u06FF]/);
      assert.ok(mail.body.html && mail.body.html.includes('dir="rtl"'));
      assert.ok(mail.body.text.includes('verify-email?token='));
    });

    it('the link in that mail verifies the account', async () => {
      const verifyToken = tokenFrom(sent.at(-1).body.text, 'verify-email');
      assert.ok(verifyToken, 'the mail must carry a verification token');
      const confirm = await ctx.request('/api/auth/verify-email/confirm', {
        method: 'POST', body: { token: verifyToken },
      });
      assert.equal(confirm.status, 200);
      assert.equal(confirm.body.user.emailVerified, true);
      const again = await ctx.request('/api/auth/verify-email/request', { method: 'POST', token });
      assert.equal(again.body.alreadyVerified, true);
    });

    it('sends the reset mail and the reset link actually changes the password', async () => {
      const res = await ctx.request('/api/auth/password-reset/request', {
        method: 'POST', body: { email: 'mail-user@test.local' }, headers: { 'accept-language': 'en-US' },
      });
      assert.equal(res.status, 200);
      const mail = sent.at(-1);
      assert.match(mail.body.subject, /password/i);
      assert.ok(mail.body.html.includes('dir="ltr"'));

      const resetToken = tokenFrom(mail.body.text, 'reset-password');
      assert.ok(resetToken);
      const confirm = await ctx.request('/api/auth/password-reset/confirm', {
        method: 'POST', body: { token: resetToken, newPassword: 'NewPassword123' },
      });
      assert.equal(confirm.status, 200);
      assert.equal(confirm.body.email.sent, true);
      assert.match(sent.at(-1).body.subject, /password changed/i);

      const login = await ctx.request('/api/auth/login', {
        method: 'POST', body: { email: 'mail-user@test.local', password: 'NewPassword123' },
      });
      assert.equal(login.status, 200);
    });

    it('the admin system panel says email is configured and lists nothing left to unlock', async () => {
      const res = await ctx.request('/api/admin/system', { token: admin.token });
      assert.equal(res.status, 200);
      assert.equal(res.body.email.configured, true);
      assert.equal(res.body.email.transport, 'resend');
      assert.deepEqual(res.body.email.unlocks, []);
      assert.ok(!JSON.stringify(res.body).includes('k_test_key'), 'never the key');
    });

    it('a reset request for an unknown address sends nothing and says the same thing', async () => {
      const before = sent.length;
      const res = await ctx.request('/api/auth/password-reset/request', {
        method: 'POST', body: { email: 'nobody@test.local' },
      });
      assert.equal(res.status, 200);
      assert.equal(sent.length, before);
      assert.match(res.body.message, /If that address has an account/);
    });

    it('a ticket reply reaches the user by email in their language', async () => {
      const login = await ctx.request('/api/auth/login', {
        method: 'POST', body: { email: 'mail-user@test.local', password: 'NewPassword123' },
      });
      const userToken = login.body.token;
      const ticket = await ctx.request('/api/support/tickets', {
        method: 'POST', token: userToken,
        body: { category: 'withdrawal', subject: 'سؤال', message: 'متى السحب يفتح؟', lang: 'ar' },
      });
      assert.equal(ticket.status, 201);
      assert.equal(ticket.body.email.sent, true);
      assert.match(sent.at(-1).body.subject, /[\u0600-\u06FF]/, 'the confirmation follows the ticket language');

      const reply = await ctx.request(`/api/admin/support/tickets/${ticket.body.ticket.id}/messages`, {
        method: 'POST', token: admin.token, body: { message: 'قريبًا إن شاء الله', lang: 'ar' },
      });
      assert.equal(reply.status, 200);
      assert.equal(reply.body.email.sent, true);
      const mail = sent.at(-1);
      assert.deepEqual(mail.body.to, ['mail-user@test.local']);
      assert.ok(mail.body.text.includes('support/'));
      assert.match(mail.body.text, /EH-/);
    });
  });

  describe('with no provider configured', () => {
    let ctx;
    let user;
    let token;
    let admin;

    before(async () => {
      ctx = await makeApp();
      const reg = await ctx.register('mail-none@test.local');
      user = reg.body.user;
      token = reg.body.token;
      admin = await ctx.makeAdmin('admin-none@test.local');
    });

    it('verification and reset refuse honestly instead of pretending', async () => {
      const verify = await ctx.request('/api/auth/verify-email/request', { method: 'POST', token });
      assert.equal(verify.status, 503);
      assert.equal(verify.body.error.code, 'EMAIL_NOT_CONFIGURED');
      const reset = await ctx.request('/api/auth/password-reset/request', {
        method: 'POST', body: { email: 'mail-none@test.local' },
      });
      assert.equal(reset.status, 503);
      assert.equal(reset.body.error.code, 'EMAIL_NOT_CONFIGURED');
    });

    it('the admin system panel names what a missing provider is holding back', async () => {
      const res = await ctx.request('/api/admin/system', { token: admin.token });
      assert.equal(res.status, 200);
      assert.equal(res.body.email.configured, false);
      assert.deepEqual(res.body.email.unlocks.sort(),
        ['account_recovery', 'email_verification', 'ticket_notifications']);
    });

    it('a support reply is still stored and shown, and says the email did not go', async () => {
      const ticket = await ctx.request('/api/support/tickets', {
        method: 'POST', token,
        body: { category: 'account', subject: 'help', message: 'I need help' },
      });
      assert.equal(ticket.status, 201);
      assert.equal(ticket.body.email.sent, false);
      assert.equal(ticket.body.email.reason, 'not_configured');

      const reply = await ctx.request(`/api/admin/support/tickets/${ticket.body.ticket.id}/messages`, {
        method: 'POST', token: admin.token, body: { message: 'We are on it' },
      });
      assert.equal(reply.status, 200);
      assert.equal(reply.body.email.sent, false);
      assert.equal(reply.body.email.reason, 'not_configured');
      const messages = reply.body.messages || [];
      assert.ok(messages.some((m) => m.body === 'We are on it'), 'the reply is still stored');

      const inApp = await ctx.request('/api/notifications', { token });
      assert.ok((inApp.body.notifications || []).some((n) => n.kind === 'support'));
    });
  });
});
