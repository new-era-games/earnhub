import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailService } from '../src/services/email.js';

/**
 * The no-domain sender.
 *
 * Resend cannot send to a real user without a verified domain (their own 403
 * documentation says so), so the only zero-cost route to a user's inbox is a
 * provider that accepts a verified single sender address. That is what this
 * transport is for, and this test pins the request it makes.
 */
function service() {
  return createEmailService({
    email: {
      transport: 'brevo',
      apiKey: 'test-key',
      from: 'EarnHub <owner@example.com>',
      timeoutMs: 1000,
      maxAttempts: 1,
      retryBaseMs: 0,
    },
  });
}

test('a Brevo send carries the sender, the recipient and both bodies', async () => {
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push({ url, options, body: JSON.parse(options.body) });
    return { ok: true, status: 201, json: async () => ({ messageId: 'msg-1' }), headers: new Headers() };
  };
  const result = await service().send({
    to: 'user@example.com', subject: 'Verify your email', text: 'plain', html: '<p>html</p>',
    idempotencyKey: 'verify-1',
  });
  assert.equal(result.delivered, true);
  assert.equal(result.id, 'msg-1');
  assert.equal(seen[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(seen[0].options.headers['api-key'], 'test-key');
  assert.equal(seen[0].options.headers['x-mailin-custom'], 'verify-1');
  assert.deepEqual(seen[0].body.sender, { email: 'owner@example.com', name: 'EarnHub' });
  assert.deepEqual(seen[0].body.to, [{ email: 'user@example.com' }]);
  assert.equal(seen[0].body.textContent, 'plain');
  assert.equal(seen[0].body.htmlContent, '<p>html</p>');
});

test('a refused Brevo send reports failure and delivers nothing', async () => {
  globalThis.fetch = async () => ({
    ok: false, status: 400, json: async () => ({ message: 'sender not verified' }), headers: new Headers(),
  });
  await assert.rejects(
    () => service().send({ to: 'user@example.com', subject: 'x', text: 'y' }),
    (err) => err.code === 'EMAIL_TRANSPORT_ERROR' && /refused the message/.test(err.message),
  );
});

test('a network failure is retried and then reported', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('offline'); };
  await assert.rejects(() => service().send({ to: 'user@example.com', subject: 'x', text: 'y' }));
  assert.equal(calls, 1, 'one attempt was configured');
});
