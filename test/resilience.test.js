import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, ip } from './helpers.js';
import { runScheduledSweep } from '../src/services/cron.js';

// Failure injection: what the platform does when the database, the mail
// provider or the session goes away mid-flight. The rule everywhere is that a
// failure must not leave money half-moved.

/**
 * Make the driver the app already holds start failing, in place. Replacing
 * `ctx.db` would only change the test's copy: the application captured the
 * driver when it was built, which is exactly what a real outage looks like.
 */
function makeFlaky(db) {
  const original = { run: db.run.bind(db), get: db.get.bind(db), all: db.all.bind(db), exec: db.exec.bind(db) };
  let failing = false;
  const guard = (fn) => async (...args) => {
    if (failing) throw new Error('D1_ERROR: database unavailable');
    return fn(...args);
  };
  db.run = guard(original.run);
  db.get = guard(original.get);
  db.all = guard(original.all);
  db.exec = guard(original.exec);
  return {
    fail() { failing = true; },
    heal() { failing = false; },
  };
}

describe('resilience: the database goes away mid-write', () => {
  let ctx;
  let driver;

  before(async () => {
    ctx = await makeApp();
    driver = makeFlaky(ctx.db);
  });

  it('a claim that cannot reach the database reports a server error and writes nothing', async () => {
    const reg = await ctx.register('resil-claim@test.local');
    await ctx.request('/api/me', { method: 'PATCH', token: reg.body.token, body: { country: 'EG' } });
    const tasks = (await ctx.request('/api/tasks', { token: reg.body.token })).body.tasks;
    const task = tasks.find((t) => t.verification === 'server' && t.claimable !== false);

    driver.fail(); // every query fails from here, as if D1 went away mid-request
    const res = await ctx.request(`/api/tasks/${task.id}/claim`, {
      method: 'POST', token: reg.body.token, headers: { 'idempotency-key': 'resil-claim-key-1' },
    });
    assert.equal(res.status, 500);
    assert.equal(res.body.error.code, 'INTERNAL');
    assert.equal(String(res.body.error.message).includes('D1_ERROR'), false, 'no internal error text leaks');

    driver.heal();
    const completions = await ctx.db.all(
      'SELECT COUNT(*) AS n FROM task_completions WHERE user_id = ?', [reg.body.user.id],
    );
    assert.equal(Number(completions[0].n), 0, 'no completion row survived the failure');
    const entries = await ctx.db.all('SELECT COUNT(*) AS n FROM ledger_entries WHERE user_id = ?', [reg.body.user.id]);
    assert.equal(Number(entries[0].n), 0, 'no reward was posted');
  });

  it('the scheduled sweep reports its failure instead of pretending it ran', async () => {
    driver.fail();
    await assert.rejects(() => runScheduledSweep(ctx.db, { now: new Date() }));
    driver.heal();
  });
});

describe('resilience: the mail provider is down', () => {
  const realFetch = globalThis.fetch;
  after(() => { globalThis.fetch = realFetch; });

  it('a verification request fails loudly and leaves no half-sent state', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({ message: 'down' }) });
    const ctx = await makeApp({ EMAIL_TRANSPORT: 'resend', EMAIL_API_KEY: 'k', EMAIL_FROM: 'a@b.c', EMAIL_MAX_ATTEMPTS: '2', EMAIL_RETRY_BASE_MS: '1' });
    const reg = await ctx.register('resil-mail@test.local');
    const res = await ctx.request('/api/auth/verify-email/request', { method: 'POST', token: reg.body.token });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'EMAIL_SEND_FAILED');
    // The account is still unverified, and the token that was created cannot be
    // used to claim anything: nothing about it moves money or grants access.
    const me = await ctx.request('/api/auth/me', { token: reg.body.token });
    assert.equal(me.body.user.emailVerified, false);
  });

  it('a support reply is still stored when the provider is down', async () => {
    globalThis.fetch = async () => { throw new Error('network down'); };
    const ctx = await makeApp({ EMAIL_TRANSPORT: 'resend', EMAIL_API_KEY: 'k', EMAIL_FROM: 'a@b.c', EMAIL_MAX_ATTEMPTS: '1', EMAIL_RETRY_BASE_MS: '1' });
    const reg = await ctx.register('resil-ticket@test.local');
    const ticket = await ctx.request('/api/support/tickets', {
      method: 'POST', token: reg.body.token,
      body: { category: 'account', subject: 'Still here', message: 'The provider is down but this must be stored.' },
    });
    assert.equal(ticket.status, 201);
    assert.equal(ticket.body.email.sent, false);
    const opened = await ctx.request(`/api/support/tickets/${ticket.body.ticket.id}`, { token: reg.body.token });
    assert.equal(opened.body.messages.length >= 1, true);
  });
});

describe('resilience: a session dies mid-operation', () => {
  it('the second half of an operation is refused, and the first half stays correct', async () => {
    const ctx = await makeApp();
    const reg = await ctx.register('resil-session@test.local');
    const ticket = await ctx.request('/api/support/tickets', {
      method: 'POST', token: reg.body.token,
      body: { category: 'account', subject: 'Half a session', message: 'This should be stored before the session ends.' },
    });
    assert.equal(ticket.status, 201);
    await ctx.request('/api/auth/logout', { method: 'POST', token: reg.body.token });
    const after = await ctx.request(`/api/support/tickets/${ticket.body.ticket.id}`, { token: reg.body.token });
    assert.equal(after.status, 401);
    // The ticket is still there, owned by the user, not lost with the session.
    const rows = await ctx.db.all('SELECT COUNT(*) AS n FROM support_tickets WHERE id = ?', [ticket.body.ticket.id]);
    assert.equal(Number(rows[0].n), 1);
  });
});

describe('resilience: a provider is unavailable', () => {
  it('every postback route refuses while the provider is off, with no partial write', async () => {
    const ctx = await makeApp();
    for (const provider of ['moonetix', 'bitlabs', 'offerwallgg']) {
      const res = await ctx.request(`/api/providers/${provider}/postback?user=u&tx=t&reward=1&status=1&hash=x`);
      assert.equal(res.status, 503, `${provider} answered ${res.status}`);
    }
    const events = await ctx.db.all('SELECT COUNT(*) AS n FROM provider_events');
    assert.equal(Number(events[0].n), 0);
    const entries = await ctx.db.all('SELECT COUNT(*) AS n FROM ledger_entries');
    assert.equal(Number(entries[0].n), 0);
  });
});
