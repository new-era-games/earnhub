import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

// The privacy page tells a person they can get their data. This is that answer:
// one read-only document, scoped to the caller, with no credential in it.
describe('account data export and health', () => {
  let ctx;
  let user;
  let token;

  before(async () => {
    ctx = await makeApp();
    const reg = await ctx.register('export-me@test.local');
    user = reg.body.user;
    token = reg.body.token;
    await ctx.request('/api/support/tickets', {
      method: 'POST', token,
      body: { category: 'account', subject: 'Export please', message: 'I want my data, please.' },
    });
  });

  it('returns the account, its money and its activity, and nothing secret', async () => {
    const res = await ctx.request('/api/account/export', { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.format, 'earnhub-account-export/1');
    assert.equal(res.body.account.id, user.id);
    assert.equal(res.body.account.email, 'export-me@test.local');
    assert.ok(res.body.wallet.balances);
    assert.ok(Array.isArray(res.body.ledger));
    assert.ok(Array.isArray(res.body.completions));
    assert.ok(Array.isArray(res.body.withdrawals));
    assert.ok(Array.isArray(res.body.notifications));
    assert.ok(Array.isArray(res.body.acceptedPolicies));
    assert.equal(res.body.acceptedPolicies.length >= 2, true, 'the accepted terms and privacy are listed');
    assert.equal(res.body.tickets.length, 1);
    assert.equal(res.body.tickets[0].messages.length >= 1, true);

    const text = JSON.stringify(res.body);
    for (const forbidden of ['password_hash', 'token_hash', 'passwordHash', 'password']) {
      assert.equal(text.includes(forbidden), false, `the export must not carry ${forbidden}`);
    }
  });

  it('one account cannot see another in the export', async () => {
    const other = await ctx.register('export-other@test.local');
    const res = await ctx.request('/api/account/export', { token: other.body.token });
    assert.equal(res.status, 200);
    const text = JSON.stringify(res.body);
    assert.equal(text.includes('export-me@test.local'), false);
    assert.equal(res.body.tickets.length, 0);
  });

  it('requires a session', async () => {
    const res = await ctx.request('/api/account/export');
    assert.equal(res.status, 401);
  });

  it('health says the Worker and the database are up, and nothing more', async () => {
    const res = await ctx.request('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.service, 'earnhub-api');
    assert.equal(res.body.database.reachable, true);
    assert.ok(res.body.database.migrations >= 17);
    const text = JSON.stringify(res.body);
    for (const forbidden of ['secret', 'password', 'token', 'key']) {
      assert.equal(new RegExp(forbidden, 'i').test(text), false, `health must not mention ${forbidden}`);
    }
  });

  it('health answers HEAD from the same handler', async () => {
    const res = await ctx.request('/api/health', { method: 'HEAD' });
    assert.equal(res.status, 200);
  });
});
