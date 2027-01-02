import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeApp, fundReserve, noPlatformFee } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';
import { insertTask } from '../src/db/repo.js';
import { newId } from '../src/core/ids.js';

/**
 * Three sentences the drafted policies make, checked against what the platform
 * actually does. If a sentence stops being true, this file fails before the
 * sentence reaches a user.
 */

test('"a rejection returns the amount in full"', async () => {
  const ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
  await noPlatformFee(ctx.db);
  await fundReserve(ctx.db, 1000000);
  const user = await ctx.register('claim-full@test.local');
  const admin = await ctx.makeAdmin('claim-admin@test.local');
  await ctx.request('/api/admin/adjustments', {
    method: 'POST', token: admin.token,
    body: { userId: user.body.user.id, amountCents: 1000, reason: 'Test funding', idempotencyKey: 'claim-full-1' },
  });
  const before = await getBalance(ctx.db, user.body.user.id);
  assert.equal(before, 1000);

  const request = await ctx.request('/api/withdrawals', {
    method: 'POST', token: user.body.token, body: { amountCents: 400, method: 'bank', destination: 'EG0001' },
  });
  assert.equal(request.status, 201, JSON.stringify(request.body));
  assert.equal(await getBalance(ctx.db, user.body.user.id), 600, 'the amount is held, not spent');

  const reject = await ctx.request(`/api/admin/withdrawals/${request.body.withdrawal.id}/decision`, {
    method: 'POST', token: admin.token, body: { decision: 'reject', note: 'test' },
  });
  assert.equal(reject.status, 200);
  assert.equal(await getBalance(ctx.db, user.body.user.id), before, 'every Nova came back');
});

test('"no data is sent to any provider" while none is active', async () => {
  const ctx = await makeApp();
  const user = await ctx.register('claim-prov@test.local', { country: 'Egypt' });
  await insertTask(ctx.db, {
    id: newId('tsk'), slug: 'test-provider-task', title: 'Provider task fixture',
    description: 'Fixture', category: 'offer', rewardCents: 5, verification: 'provider',
    provider: 'ads', sortOrder: 90,
  });
  const tasks = await ctx.request('/api/tasks', { token: user.body.token });
  assert.equal(tasks.status, 200);
  // The catalogue lists provider-shaped tasks so the page is not empty, and says
  // so in their description. None of them is claimable, and claiming one is
  // refused with the reason, so nothing reaches a provider and no credit can be
  // invented locally.
  const fromProviders = (tasks.body.tasks || []).filter((t) => t.verification === 'provider');
  assert.ok(fromProviders.length > 0, 'the catalogue still shows what will be available');
  assert.ok(fromProviders.every((t) => t.claimable === false), 'none of them is claimable');
  const claim = await ctx.request(`/api/tasks/${fromProviders[0].id}/claim`, {
    method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'claim-prov-1' },
  });
  assert.equal(claim.status, 409);
  assert.equal(claim.body.error.code, 'PROVIDER_VERIFICATION_REQUIRED');
});

test('the interface shows one Nova per stored cent, and never rescales', async () => {
  const source = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function nova(cents)');
  const end = source.indexOf('\n}', start);
  const body = source.slice(start, end + 2);
  const nova = new Function('UNIT', 'LANG', `${body}\nreturn nova;`)({ en: 'Nova', ar: 'نوفا' }, 'en');
  assert.match(nova(1), /^1 /, 'one cent is one Nova');
  assert.match(nova(100), /^100 /, 'a hundred Nova is a dollar, with no division');
  assert.match(nova(12345), /12,345/, 'thousands are grouped, not converted');
});
