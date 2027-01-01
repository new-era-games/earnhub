import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { offerwallggSignature } from '../src/providers/offerwallgg-postback.js';

const SECRET = 'test-offerwallgg-secret';

function signed(params, secret = SECRET) {
  const q = new URLSearchParams(params);
  q.set('signature', offerwallggSignature({
    userId: params.userId, transactionId: params.transactionId, currencyAmount: params.currencyAmount,
  }, secret));
  return `/api/providers/offerwallgg/postback?${q.toString()}`;
}

describe('offerwall.gg postbacks', () => {
  let ctx;
  let user;
  let token;

  before(async () => {
    ctx = await makeApp({ OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET });
    const reg = await ctx.register('owgg@test.local');
    user = reg.body.user;
    token = reg.body.token;
  });

  const wallet = async () => (await ctx.request('/api/wallet', { token })).body.wallet.balances;

  test('is off by default and moves no money', async () => {
    const off = await makeApp();
    const res = await off.request(signed({ userId: 'usr_x', transactionId: 't1', currencyAmount: '1', status: 'credited' }));
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'PROVIDER_DISABLED');
  });

  test('rejects a wrong signature without touching balances', async () => {
    const before = await wallet();
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-bad', currencyAmount: '1.00', status: 'credited' }, 'wrong-secret'));
    assert.equal(res.status, 401);
    assert.deepEqual(await wallet(), before);
  });

  test('rejects a missing signature', async () => {
    const res = await ctx.request(`/api/providers/offerwallgg/postback?userId=${user.id}&transactionId=tx-nosig&currencyAmount=1&status=credited`);
    assert.equal(res.status, 401);
  });

  test('rejects missing required fields', async () => {
    const res = await ctx.request(signed({ userId: user.id, transactionId: '', currencyAmount: '1', status: 'credited' }));
    assert.equal(res.status, 400);
  });

  test('rejects a credited conversion with a negative amount and a reversal with a positive one', async () => {
    const neg = await ctx.request(signed({ userId: user.id, transactionId: 'tx-neg', currencyAmount: '-1.00', status: 'credited' }));
    assert.equal(neg.status, 400);
    const pos = await ctx.request(signed({ userId: user.id, transactionId: 'tx-pos', currencyAmount: '1.00', status: 'reversed' }));
    assert.equal(pos.status, 400);
  });

  test('credits a conversion straight to available', async () => {
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-1', currencyAmount: '250', status: 'credited' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.credited, true);
    const w = await wallet();
    assert.equal(w.availableCents, 250);
    assert.equal(w.pendingCents, 0);
  });

  test('a duplicate credit is a no-op', async () => {
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-1', currencyAmount: '250', status: 'credited' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal((await wallet()).availableCents, 250);
  });

  test('a test callback never credits', async () => {
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-test', currencyAmount: '5.00', status: 'credited', test: '1' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.test, true);
    assert.equal((await wallet()).availableCents, 250);
  });

  test('a reversal takes back exactly the credited amount', async () => {
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-1', currencyAmount: '-250', status: 'reversed' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.reversed, true);
    const w = await wallet();
    assert.equal(w.availableCents, 0);
  });

  test('a redelivered reversal is a no-op', async () => {
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-1', currencyAmount: '-250', status: 'reversed' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal((await wallet()).availableCents, 0);
  });

  test('a reversal for an unknown transaction moves nothing', async () => {
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-never', currencyAmount: '-1.00', status: 'reversed' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.reversed, false);
    assert.equal((await wallet()).availableCents, 0);
  });

  test('an unknown user is accepted and ignored after the signature check', async () => {
    // Their own dashboard check posts a made-up user id and needs a 2xx back.
    const res = await ctx.request(signed({ userId: 'usr_doesnotexist', transactionId: 'tx-2', currencyAmount: '1.00', status: 'credited' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.ignored, 'unknown-user');
    assert.equal(res.body.credited, false);
    assert.equal((await wallet()).availableCents, 0);
  });

  test('currencyAmount is read in the placement currency, not in dollars', async () => {
    // The placement is Nova at 100 per USD, so 1000 units is $10, not $1000.
    const res = await ctx.request(signed({ userId: user.id, transactionId: 'tx-units', currencyAmount: '1000', status: 'credited' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.amountCents, 1000);
  });

  test('a placement on 1,000 units per USD credits a tenth of the number', async () => {
    const off = await makeApp({ OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET, OFFERWALLGG_UNITS_PER_USD: '1000' });
    const reg = await off.register('owgg1000@test.local');
    const res = await off.request(signed({ userId: reg.body.user.id, transactionId: 'tx-u1000', currencyAmount: '1000', status: 'credited' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.amountCents, 100);
  });
});
