import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, getPendingBalance } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';
import { cpxSignature } from '../src/services/cpx.js';

const SECRET = 'cpx-secret-for-tests';

describe('CPX Research S2S postback', () => {
  let ctx; let user;
  const postback = (params) => ctx.request(`/api/providers/cpx/postback?${new URLSearchParams(params)}`, { method: 'GET' });

  before(async () => {
    ctx = await makeApp({ CPX_SECRET: SECRET, CPX_ENABLED: 'true' });
    user = await ctx.register('survivor@test.local');
  });

  it('refuses to run when CPX is not configured', async () => {
    const unset = await makeApp({ CPX_ENABLED: 'true' });
    const u = await unset.register('x@test.local');
    const res = await unset.request(`/api/providers/cpx/postback?trans_id=t1&user_id=${u.body.user.id}&status=1&amount_usd=0.50&hash=abc`, { method: 'GET' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(await getPendingBalance(unset.db, u.body.user.id), 0);
  });

  it('stays disabled by default even with a secret configured', async () => {
    const gated = await makeApp({ CPX_SECRET: SECRET }); // no CPX_ENABLED
    const u = await gated.register('gated@test.local');
    const res = await gated.request(`/api/providers/cpx/postback?trans_id=g1&user_id=${u.body.user.id}&status=1&amount_local=0.50&hash=${cpxSignature(u.body.user.id, SECRET)}`, { method: 'GET' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'PROVIDER_DISABLED');
    assert.equal(await getPendingBalance(gated.db, u.body.user.id), 0);
  });

  it('rejects a forged hash', async () => {
    const res = await postback({
      trans_id: 'trx-1', user_id: user.body.user.id, status: '1', amount_usd: '0.50', hash: 'deadbeef',
    });
    assert.equal(res.status, 401);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 0);
  });

  it('logs a forged hash as a high severity flag', async () => {
    const rows = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'cpx_bad_signature'");
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].severity, 'high');
  });

  it('credits a valid conversion once', async () => {
    const res = await postback({
      trans_id: 'trx-2', user_id: user.body.user.id, status: '1', amount_usd: '0.50',
      offer_id: '1234', hash: cpxSignature(user.body.user.id, SECRET),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.credited, true);
    assert.equal(res.body.amountCents, 50);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 50);
  });

  it('never credits the same transaction twice', async () => {
    const res = await postback({
      trans_id: 'trx-2', user_id: user.body.user.id, status: '1', amount_usd: '0.50',
      hash: cpxSignature(user.body.user.id, SECRET),
    });
    assert.equal(res.body.duplicate, true);
    assert.equal(res.body.credited, false);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 50);
  });

  it('accepts a POST form-encoded postback', async () => {
    const body = new URLSearchParams({
      trans_id: 'trx-3', user_id: user.body.user.id, status: '1', amount_usd: '1.25',
      hash: cpxSignature(user.body.user.id, SECRET),
    }).toString();
    const res = await ctx.request('/api/providers/cpx/postback', {
      method: 'POST', body, raw: true,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.amountCents, 125);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 175);
  });

  it('rejects an invalid amount', async () => {
    const res = await postback({
      trans_id: 'trx-4', user_id: user.body.user.id, status: '1', amount_usd: '9999',
      hash: cpxSignature(user.body.user.id, SECRET),
    });
    assert.equal(res.status, 400);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 175);
  });

  it('reverses a chargeback through the ledger', async () => {
    const res = await postback({
      trans_id: 'trx-3', user_id: user.body.user.id, status: '2', amount_usd: '1.25',
      hash: cpxSignature(user.body.user.id, SECRET),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.chargeback, true);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 50);
  });

  it('ignores a status that does not move money', async () => {
    const res = await postback({
      trans_id: 'trx-5', user_id: user.body.user.id, status: '0', amount_usd: '0.10',
      hash: cpxSignature(user.body.user.id, SECRET),
    });
    assert.equal(res.body.ignored, true);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 50);
  });

  it('supports the user_id hash template when configured', async () => {
    const other = await makeApp({ CPX_SECRET: SECRET, CPX_ENABLED: 'true', CPX_HASH_MODE: 'user_id' });
    const u = await other.register('uid-mode@test.local');
    const ok = await other.request(`/api/providers/cpx/postback?trans_id=t-uid&user_id=${u.body.user.id}&status=1&amount_local=0.30&amount_usd=0.20&hash=${cpxSignature(u.body.user.id, SECRET)}`, { method: 'GET' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.amountCents, 30);
    assert.equal(await getPendingBalance(other.db, u.body.user.id), 30);
    const bad = await other.request(`/api/providers/cpx/postback?trans_id=t-uid2&user_id=${u.body.user.id}&status=1&amount_local=0.30&hash=${cpxSignature('t-uid2', SECRET)}`, { method: 'GET' });
    assert.equal(bad.status, 401);
  });

  it('accepts offer_ID (CPX casing) and amount_local', async () => {
    const res = await postback({
      trans_id: 'trx-offer', user_id: user.body.user.id, status: '1', amount_local: '0.40', amount_usd: '0.25',
      offer_ID: '7788', hash: cpxSignature(user.body.user.id, SECRET),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.amountCents, 40);
  });

  it('rejects an unknown user', async () => {
    const res = await postback({
      trans_id: 'trx-6', user_id: 'usr_missing', status: '1', amount_usd: '0.10',
      hash: cpxSignature('usr_missing', SECRET),
    });
    assert.equal(res.status, 404);
  });
});
