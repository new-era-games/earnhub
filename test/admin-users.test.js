import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, noPlatformFee } from './helpers.js';
import { normalizeUserQuery, searchUsers, userProfile } from '../src/services/admin-users.js';

// The users screen: filters that actually filter, one page of balances in one
// query, and a profile that gathers history instead of inventing it.
describe('admin users: search, filters and a real profile', () => {
  let ctx; let admin; let ali; let sara;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    admin = await ctx.makeAdmin();
    const a = await ctx.register('ali@test.local', { displayName: 'Ali Hassan' });
    const s = await ctx.register('sara@test.local', { displayName: 'Sara Nabil' });
    ali = a.body.user; sara = s.body.user;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', ali.id]);
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['DE', sara.id]);
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: ali.id, amountCents: 1500, reason: 'Ali test credit', idempotencyKey: 'usr-1' },
    });
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: sara.id, amountCents: 700, reason: 'Sara test credit', idempotencyKey: 'usr-2' },
    });
    await ctx.request('/api/admin/users/' + sara.id + '/status', { method: 'POST', token: admin.token, body: { status: 'suspended' } });
  });

  it('only accepts filters it understands', () => {
    const q = normalizeUserQuery(new URLSearchParams({ status: 'nonsense', role: 'root', country: 'eg', sort: 'hack', limit: '500', offset: '-3' }));
    assert.equal(q.status, '');
    assert.equal(q.role, '');
    assert.equal(q.country, 'EG');
    assert.equal(q.sort, 'newest');
    assert.equal(q.limit, 100);
    assert.equal(q.offset, 0);
  });

  it('searches by name and by email', async () => {
    const byName = await searchUsers(ctx.db, { search: 'ali' });
    assert.equal(byName.users.length, 1);
    assert.equal(byName.users[0].email, 'ali@test.local');
    const byEmail = await searchUsers(ctx.db, { search: 'sara@' });
    assert.equal(byEmail.users.length, 1);
  });

  it('filters by status, role and country', async () => {
    assert.equal((await searchUsers(ctx.db, { status: 'suspended' })).users.length, 1);
    assert.equal((await searchUsers(ctx.db, { role: 'admin' })).users.length, 1);
    assert.equal((await searchUsers(ctx.db, { country: 'EG' })).users[0].email, 'ali@test.local');
  });

  it('returns each user balance with the page, not one query per user', async () => {
    const page = await searchUsers(ctx.db, { limit: 10 });
    const aliRow = page.users.find((u) => u.email === 'ali@test.local');
    assert.equal(aliRow.balances.availableCents, 1500);
    assert.equal(aliRow.balances.earnedCents, 1500);
    assert.equal(aliRow.balanceCents, 1500);
    assert.equal(page.total, 3);
  });

  it('pages without losing the total', async () => {
    const first = await searchUsers(ctx.db, { limit: 2, offset: 0 });
    const second = await searchUsers(ctx.db, { limit: 2, offset: 2 });
    assert.equal(first.users.length, 2);
    assert.equal(second.users.length, 1);
    assert.equal(first.total, 3);
  });

  it('the profile gathers entries, referrals, withdrawals and activity', async () => {
    const profile = await userProfile(ctx.db, ali.id);
    assert.equal(profile.user.email, 'ali@test.local');
    assert.equal(profile.balances.availableCents, 1500);
    assert.ok(profile.entries.length >= 1);
    assert.equal(profile.referrals.count, 0);
    assert.ok(profile.activity);
    assert.equal(typeof profile.counts.completions, 'number');
  });

  it('the routes refuse a non-admin and answer an admin', async () => {
    assert.equal((await ctx.request('/api/admin/users?search=ali', { token: admin.token })).status, 200);
    assert.equal((await ctx.request('/api/admin/users/' + ali.id, { token: admin.token })).status, 200);
    const plain = await ctx.register('plain-users@test.local');
    assert.equal((await ctx.request('/api/admin/users', { token: plain.body.token })).status, 403);
    assert.equal((await ctx.request('/api/admin/users/' + ali.id, { token: plain.body.token })).status, 403);
  });
});
