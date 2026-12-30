import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createEmailService } from '../src/services/email.js';

describe('email transport: no fake delivery, and a real free-tier route', () => {
  const realFetch = globalThis.fetch;
  after(() => { globalThis.fetch = realFetch; });

  it('with no provider it refuses honestly instead of pretending to send', async () => {
    const svc = createEmailService({ email: { transport: 'none', from: 'a@b.c' } });
    await assert.rejects(() => svc.send({ to: 'x@y.z', subject: 's', text: 't' }), /No email provider is configured/);
    assert.equal(svc.configured, false);
  });

  it('the memory transport is for tests only and never claims delivery', async () => {
    const svc = createEmailService({ email: { transport: 'memory', from: 'a@b.c' } });
    const res = await svc.send({ to: 'x@y.z', subject: 's', text: 't' });
    assert.equal(res.delivered, false);
    assert.equal(svc.outbox.length, 1);
  });

  it('the resend transport posts to the provider and reports the id', async () => {
    let seen = null;
    globalThis.fetch = async (url, opts) => {
      seen = { url, auth: opts.headers.authorization, body: JSON.parse(opts.body) };
      return { ok: true, json: async () => ({ id: 'msg_123' }) };
    };
    const svc = createEmailService({ email: { transport: 'resend', from: 'no-reply@earnhub.test', apiKey: 'k_test' } });
    const res = await svc.send({ to: 'user@example.com', subject: 'Verify', text: 'code 123' });
    assert.equal(res.delivered, true);
    assert.equal(res.id, 'msg_123');
    assert.equal(seen.url, 'https://api.resend.com/emails');
    assert.equal(seen.auth, 'Bearer k_test');
    assert.deepEqual(seen.body.to, ['user@example.com']);
    assert.equal(seen.body.from, 'no-reply@earnhub.test');
  });

  it('a provider refusal is reported, never swallowed', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 422, json: async () => ({ message: 'bad sender' }) });
    const svc = createEmailService({ email: { transport: 'resend', from: 'a@b.c', apiKey: 'k' } });
    await assert.rejects(() => svc.send({ to: 'x@y.z', subject: 's', text: 't' }), /refused the message/);
  });

  it('no key means no send', async () => {
    const svc = createEmailService({ email: { transport: 'resend', from: 'a@b.c' } });
    await assert.rejects(() => svc.send({ to: 'x@y.z', subject: 's', text: 't' }), /No email provider key/);
  });
});
