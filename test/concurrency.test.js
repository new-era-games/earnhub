import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, noPlatformFee } from './helpers.js';
import { offerwallggSignature } from '../src/providers/offerwallgg-postback.js';

const SECRET = 'race-secret';

// A double click, a retried webhook and two tabs open at once are the same
// problem: two requests that both look legitimate arriving at the same moment.
// The unique keys in the database have to decide, not the order the server
// happens to run them in.
describe('two requests at once still move money once', () => {
  let ctx; let user; let admin;

  before(async () => {
    ctx = await makeApp({
      REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100',
      OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET,
    });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    admin = await ctx.makeAdmin();
    user = await ctx.register('race@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', user.body.user.id]);
  });

  const wallet = async () => (await ctx.request('/api/wallet', { token: user.body.token })).body.wallet.balances;

  it('the same task claimed twice at once credits one reward', async () => {
    const task = (await ctx.request('/api/tasks', { token: user.body.token })).body.tasks.find((t) => t.slug === 'profile-country');
    const before = (await wallet()).availableCents;
    const [a, b] = await Promise.all([
      ctx.request(`/api/tasks/${task.id}/claim`, { method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'race-claim-0001' } }),
      ctx.request(`/api/tasks/${task.id}/claim`, { method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'race-claim-0001' } }),
    ]);
    const codes = [a.status, b.status].sort();
    assert.ok(codes.every((c) => c === 201 || c === 200), `both answers must be a success or a clean duplicate, got ${codes}`);
    assert.equal((await wallet()).availableCents, before + 20, 'exactly one reward');
  });

  it('a second pair of claims with a different key still credits nothing more', async () => {
    const task = (await ctx.request('/api/tasks', { token: user.body.token })).body.tasks.find((t) => t.slug === 'profile-country');
    const before = (await wallet()).availableCents;
    const [a, b] = await Promise.all([
      ctx.request(`/api/tasks/${task.id}/claim`, { method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'race-claim-0002' } }),
      ctx.request(`/api/tasks/${task.id}/claim`, { method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'race-claim-0003' } }),
    ]);
    assert.ok([a, b].every((r) => r.status === 200 || r.status === 201 || r.status === 409), `${a.status}/${b.status}`);
    assert.equal((await wallet()).availableCents, before, 'a completed task is never paid again');
  });

  it('the same postback delivered twice at once credits once', async () => {
    const params = { userId: user.body.user.id, transactionId: 'race-tx-1', currencyAmount: '10.00', status: 'credited' };
    const q = new URLSearchParams(params);
    q.set('signature', offerwallggSignature({
      userId: params.userId, transactionId: params.transactionId, currencyAmount: params.currencyAmount,
    }, SECRET));
    const path = `/api/providers/offerwallgg/postback?${q.toString()}`;
    const before = (await wallet()).availableCents;
    const [a, b] = await Promise.all([ctx.request(path), ctx.request(path)]);
    assert.ok([a.status, b.status].every((c) => c === 200), `${a.status}/${b.status}`);
    assert.equal((await wallet()).availableCents, before + 1000, 'one credit, not two');
  });

  it('two withdrawal requests at once create one request and hold the money once', async () => {
    const before = await wallet();
    assert.ok(before.availableCents >= 500, `needs funds, has ${before.availableCents}`);
    const body = { amountCents: 500, method: 'bank', destination: 'EG380019000500000000263180002' };
    const [a, b] = await Promise.all([
      ctx.request('/api/withdrawals', { method: 'POST', token: user.body.token, body }),
      ctx.request('/api/withdrawals', { method: 'POST', token: user.body.token, body }),
    ]);
    const codes = [a.status, b.status].sort();
    assert.deepEqual(codes, [201, 409], `one request, one refusal: ${codes}`);
    const after = await wallet();
    assert.equal(after.reservedCents, 500, 'exactly one hold');
    assert.equal(after.availableCents, before.availableCents - 500);
    const open = await ctx.db.get("SELECT COUNT(*) AS c FROM withdrawal_requests WHERE user_id = ? AND status = 'requested'", [user.body.user.id]);
    assert.equal(Number(open.c), 1);
  });
});
