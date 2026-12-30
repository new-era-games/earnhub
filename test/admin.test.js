import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';

const ADMIN_ENDPOINTS = [
  ['GET', '/api/admin/stats'],
  ['GET', '/api/admin/users'],
  ['GET', '/api/admin/withdrawals'],
  ['GET', '/api/admin/audit-log'],
  ['GET', '/api/admin/activity'],
];

describe('admin access control and admin actions', () => {
  let ctx; let userToken; let userId; let adminToken;

  before(async () => {
    ctx = await makeApp();
    const user = await ctx.register('normal@test.local', { displayName: 'Normal' });
    userToken = user.body.token;
    userId = user.body.user.id;
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
  });

  for (const [method, path] of ADMIN_ENDPOINTS) {
    it(`returns 403 for a normal user on ${method} ${path}`, async () => {
      const res = await ctx.request(path, { method, token: userToken });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN');
    });
  }

  it('returns 403 for a normal user suspending someone', async () => {
    const res = await ctx.request(`/api/admin/users/${userId}/status`, {
      method: 'POST', token: userToken, body: { status: 'suspended' },
    });
    assert.equal(res.status, 403);
  });

  it('returns 403 for a normal user posting an adjustment', async () => {
    const res = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: userToken, body: { userId, amountCents: 100000, reason: 'free money', idempotencyKey: 'x1' },
    });
    assert.equal(res.status, 403);
    assert.equal(await getBalance(ctx.db, userId), 0);
  });

  it('returns 401 without a token on an admin route', async () => {
    const res = await ctx.request('/api/admin/stats');
    assert.equal(res.status, 401);
  });

  it('returns stats for an admin', async () => {
    const res = await ctx.request('/api/admin/stats', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.stats.users >= 2, true);
    assert.ok(res.body.ledger);
  });

  it('lists users with balances for an admin', async () => {
    const res = await ctx.request('/api/admin/users', { token: adminToken });
    assert.equal(res.status, 200);
    const row = res.body.users.find((u) => u.id === userId);
    assert.ok(row);
    assert.equal(row.balanceCents, 0);
  });

  it('suspends an account and records an audit entry', async () => {
    const res = await ctx.request(`/api/admin/users/${userId}/status`, {
      method: 'POST', token: adminToken, body: { status: 'suspended' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.status, 'suspended');
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'normal@test.local', password: 'TestPassword123' },
    });
    assert.equal(login.status, 403);
    const audit = await ctx.request('/api/admin/audit-log', { token: adminToken });
    assert.ok(audit.body.entries.some((e) => e.action === 'user.status_changed'));
  });

  it('refuses to let an admin change their own status', async () => {
    const me = await ctx.request('/api/auth/me', { token: adminToken });
    const res = await ctx.request(`/api/admin/users/${me.body.user.id}/status`, {
      method: 'POST', token: adminToken, body: { status: 'suspended' },
    });
    assert.equal(res.status, 400);
  });

  it('reactivates the account', async () => {
    const res = await ctx.request(`/api/admin/users/${userId}/status`, {
      method: 'POST', token: adminToken, body: { status: 'active' },
    });
    assert.equal(res.body.user.status, 'active');
  });

  it('requires a written reason for an adjustment', async () => {
    const res = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: adminToken,
      body: { userId, amountCents: 100, reason: 'x', idempotencyKey: 'adj-1' },
    });
    assert.equal(res.status, 400);
  });

  it('requires an idempotency key for an adjustment', async () => {
    const res = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: adminToken,
      body: { userId, amountCents: 100, reason: 'Goodwill credit' },
    });
    assert.equal(res.status, 400);
  });

  it('posts an audited adjustment to the ledger', async () => {
    const res = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: adminToken,
      body: { userId, amountCents: 250, reason: 'Support goodwill credit', idempotencyKey: 'adj-2' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.balanceCents, 250);
    assert.equal(await getBalance(ctx.db, userId), 250);
    const audit = await ctx.request('/api/admin/audit-log', { token: adminToken });
    const entry = audit.body.entries.find((e) => e.action === 'ledger.adjustment');
    assert.ok(entry);
    assert.match(entry.details, /Support goodwill credit/);
  });

  it('does not double-post a replayed adjustment', async () => {
    const res = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: adminToken,
      body: { userId, amountCents: 250, reason: 'Support goodwill credit', idempotencyKey: 'adj-2' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal(await getBalance(ctx.db, userId), 250);
  });

  it('refuses a debit that would overdraw the account', async () => {
    const res = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: adminToken,
      body: { userId, amountCents: -5000, reason: 'Chargeback', idempotencyKey: 'adj-3' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'INSUFFICIENT_FUNDS');
    assert.equal(await getBalance(ctx.db, userId), 250);
  });

  it('shows the user detail with ledger entries', async () => {
    const res = await ctx.request(`/api/admin/users/${userId}`, { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.balances.balanceCents, 250);
    assert.equal(res.body.balances.availableCents, 250);
    assert.ok(res.body.entries.length >= 1);
    assert.ok(res.body.referrals && typeof res.body.counts.completions === 'number');
  });
});
