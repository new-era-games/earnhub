import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEmailService, redactSecret } from '../src/services/email.js';

const KEY = 're_live_SUPERSECRETKEY_1234567890';

function svc(overrides = {}) {
  return createEmailService({
    email: {
      transport: 'resend', from: 'no-reply@earnhub.test', apiKey: KEY,
      timeoutMs: 50, maxAttempts: 3, retryBaseMs: 1, ...overrides,
    },
  });
}

describe('resend transport under failure', () => {
  const realFetch = globalThis.fetch;
  let calls = [];
  after(() => { globalThis.fetch = realFetch; });
  beforeEach(() => { calls = []; });

  const reply = (status, body = {}, headers = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
  });

  it('retries a 429 and honours Retry-After', async () => {
    globalThis.fetch = async (url, opts) => {
      calls.push(JSON.parse(opts.body));
      return calls.length === 1 ? reply(429, { message: 'slow down' }, { 'retry-after': '0' }) : reply(200, { id: 'msg_ok' });
    };
    const res = await svc().send({ to: 'u@example.com', subject: 's', text: 't' });
    assert.equal(res.delivered, true);
    assert.equal(res.id, 'msg_ok');
    assert.equal(res.attempts, 2);
    assert.equal(calls.length, 2);
  });

  it('retries a 500 up to the cap, then reports the refusal with its status', async () => {
    globalThis.fetch = async () => { calls.push(1); return reply(500, { message: 'boom' }); };
    await assert.rejects(() => svc().send({ to: 'u@example.com', subject: 's', text: 't' }), (err) => {
      assert.equal(err.code, 'EMAIL_SEND_FAILED');
      assert.equal(err.details.status, 500);
      assert.equal(err.details.attempts, 3);
      assert.equal(err.details.retryable, true);
      return true;
    });
    assert.equal(calls.length, 3);
  });

  it('does not retry a 422 that will refuse the same message again', async () => {
    globalThis.fetch = async () => { calls.push(1); return reply(422, { message: 'bad sender' }); };
    await assert.rejects(() => svc().send({ to: 'u@example.com', subject: 's', text: 't' }), (err) => {
      assert.equal(err.details.status, 422);
      assert.equal(err.details.retryable, false);
      return true;
    });
    assert.equal(calls.length, 1);
  });

  it('reports an unreachable provider as a transport error, not a refusal', async () => {
    globalThis.fetch = async () => { calls.push(1); throw new Error('network down'); };
    await assert.rejects(() => svc().send({ to: 'u@example.com', subject: 's', text: 't' }), (err) => {
      assert.equal(err.code, 'EMAIL_TRANSPORT_ERROR');
      assert.equal(err.details.attempts, 3);
      return true;
    });
    assert.equal(calls.length, 3);
  });

  it('never puts the API key in an error, even when the provider echoes it', async () => {
    globalThis.fetch = async () => reply(401, { message: `invalid api key ${KEY}` });
    await assert.rejects(() => svc().send({ to: 'u@example.com', subject: 's', text: 't' }), (err) => {
      const text = JSON.stringify({ message: err.message, details: err.details });
      assert.equal(text.includes(KEY), false, 'the key must never appear');
      assert.match(err.details.providerMessage, /\[redacted\]/);
      return true;
    });
    assert.equal(redactSecret(`x ${KEY} y`, KEY), 'x [redacted] y');
  });

  it('sends html when it is given, and omits it otherwise', async () => {
    globalThis.fetch = async (url, opts) => { calls.push(JSON.parse(opts.body)); return reply(200, { id: 'm1' }); };
    await svc().send({ to: 'u@example.com', subject: 's', text: 't', html: '<p>hi</p>' });
    await svc().send({ to: 'u@example.com', subject: 's', text: 't' });
    assert.equal(calls[0].html, '<p>hi</p>');
    assert.equal('html' in calls[1], false);
  });

  it('passes an idempotency key only when the caller supplies one', async () => {
    const headers = [];
    globalThis.fetch = async (url, opts) => { headers.push(opts.headers); return reply(200, { id: 'm2' }); };
    await svc().send({ to: 'u@example.com', subject: 's', text: 't', idempotencyKey: 'ticket:EH-1:reply' });
    await svc().send({ to: 'u@example.com', subject: 's', text: 't' });
    assert.equal(headers[0]['idempotency-key'], 'ticket:EH-1:reply');
    assert.equal('idempotency-key' in headers[1], false);
  });

  it('a missing key is reported as not configured, with no network call', async () => {
    globalThis.fetch = async () => { calls.push(1); return reply(200, {}); };
    await assert.rejects(
      () => svc({ apiKey: '' }).send({ to: 'u@example.com', subject: 's', text: 't' }),
      (err) => err.code === 'EMAIL_NOT_CONFIGURED',
    );
    assert.equal(calls.length, 0);
  });
});
