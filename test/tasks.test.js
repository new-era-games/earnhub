import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';
import { insertTask } from '../src/db/repo.js';
import { newId } from '../src/core/ids.js';

describe('tasks and reward claims', () => {
  let ctx; let token; let userId;
  before(async () => {
    ctx = await makeApp();
    const res = await ctx.register('worker@test.local', { displayName: 'Worker' });
    token = res.body.token;
    userId = res.body.user.id;
    // The seed carries onboarding tasks only: the offer wall is the earning
    // source, so a provider-verified task is created here for the claim path.
    await insertTask(ctx.db, {
      id: newId('tsk'), slug: 'test-provider-task', title: 'Provider task fixture',
      description: 'Fixture', category: 'offer', rewardCents: 5, verification: 'provider',
      provider: 'ads', sortOrder: 90,
    });
  });

  it('requires authentication to list tasks', async () => {
    const res = await ctx.request('/api/tasks');
    assert.equal(res.status, 401);
  });

  it('lists the seeded tasks with rewards', async () => {
    const res = await ctx.request('/api/tasks', { token });
    assert.equal(res.status, 200);
    assert.ok(res.body.tasks.length >= 2);
    const slugs = res.body.tasks.map((t) => t.slug);
    assert.ok(slugs.includes('profile-country'));
    assert.ok(slugs.includes('test-provider-task'));
  });

  it('refuses a provider-verified task while the provider is not configured', async () => {
    const res = await ctx.request('/api/tasks/test-provider-task/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'claim-ad-0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'PROVIDER_VERIFICATION_REQUIRED');
    assert.equal(await getBalance(ctx.db, userId), 0);
  });

  it('refuses a claim when the server-side requirement is not met', async () => {
    const res = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'claim-country-1' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'TASK_REQUIREMENT_NOT_MET');
    assert.equal(await getBalance(ctx.db, userId), 0);
  });

  it('pays the reward once the requirement is satisfied', async () => {
    await ctx.request('/api/me', { method: 'PATCH', token, body: { country: 'Egypt' } });
    const res = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'claim-country-2' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.rewardCents, 20);
    assert.equal(res.body.balanceCents, 20);
    assert.equal(await getBalance(ctx.db, userId), 20);
  });

  it('replays the same claim without paying twice', async () => {
    const res = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'claim-country-2' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal(await getBalance(ctx.db, userId), 20);
  });

  it('refuses a second claim of the same task with a new key', async () => {
    const res = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'claim-country-3' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'ALREADY_COMPLETED');
    assert.equal(await getBalance(ctx.db, userId), 20);
  });

  it('refuses an idempotency key reused across different tasks', async () => {
    const res = await ctx.request('/api/tasks/invite-a-friend/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'claim-country-2' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
  });

  it('requires an idempotency key', async () => {
    const res = await ctx.request('/api/tasks/invite-a-friend/claim', { method: 'POST', token });
    assert.equal(res.status, 400);
  });

  it('returns 404 for an unknown task', async () => {
    const res = await ctx.request('/api/tasks/does-not-exist/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'claim-unknown-1' },
    });
    assert.equal(res.status, 404);
  });

  it('counts only one success across five parallel claims of the same task', async () => {
    const fresh = await ctx.register('racer@test.local');
    const racerToken = fresh.body.token;
    await ctx.request('/api/me', { method: 'PATCH', token: racerToken, body: { country: 'Egypt' } });
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token: racerToken, headers: { 'idempotency-key': `race-claim-${i}` },
    })));
    const created = results.filter((r) => r.status === 201).length;
    assert.equal(created, 1);
    assert.equal(await getBalance(ctx.db, fresh.body.user.id), 20);
    const entries = await ctx.db.get('SELECT COUNT(*) AS n FROM ledger_entries WHERE user_id = ?', [fresh.body.user.id]);
    assert.equal(Number(entries.n), 1);
  });

  it('enforces the daily earning cap', async () => {
    const capped = await makeApp({ DAILY_EARNING_CAP_CENTS: '10' });
    const res = await capped.register('cap@test.local');
    await capped.request('/api/me', { method: 'PATCH', token: res.body.token, body: { country: 'Egypt' } });
    const claim = await capped.request('/api/tasks/profile-country/claim', {
      method: 'POST', token: res.body.token, headers: { 'idempotency-key': 'cap-claim-1' },
    });
    assert.equal(claim.status, 409);
    assert.equal(claim.body.error.code, 'DAILY_CAP_REACHED');
    assert.equal(await getBalance(capped.db, res.body.user.id), 0);
  });

  it('shows the wallet summary from the ledger', async () => {
    const res = await ctx.request('/api/wallet', { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.wallet.balanceCents, 20);
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].kind, 'task_reward');
  });

  it('lists the user completions', async () => {
    const res = await ctx.request('/api/me/completions', { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.completions.length, 1);
  });
});
