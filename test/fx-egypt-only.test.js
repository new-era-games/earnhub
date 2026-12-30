import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeApp } from './helpers.js';
import { listMethodsForUser } from '../src/services/withdrawal-methods.js';

const appSource = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');

// The EGP estimate is for Egypt only. The country that decides it is the same
// one that decides which withdrawal methods a user sees, so a user outside
// Egypt is never sent a rate and the screen never mentions EGP to them.
describe('the EGP estimate is shown to Egypt only', () => {
  let ctx; let admin;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600' });
    admin = await ctx.makeAdmin();
    const set = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { fxEgpPerUsd: 53.5 },
    });
    assert.equal(set.status, 200);
  });

  it('an Egypt user is sent the rate, the date and the source', async () => {
    const eg = await ctx.register('egp-eg@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', eg.body.user.id]);
    const listed = await ctx.request('/api/withdrawal-methods', { token: eg.body.token });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.country, 'EG');
    assert.equal(listed.body.fxEligible, true);
    assert.equal(listed.body.fx.egpPerUsd, 53.5);
    assert.equal(listed.body.fx.source, 'manual', 'a rate set by an admin is marked manual');
    assert.ok(listed.body.fx.updatedAt, 'the date travels with the rate');
  });

  it('a user outside Egypt is sent no rate at all', async () => {
    const us = await ctx.register('egp-us@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['US', us.body.user.id]);
    const listed = await ctx.request('/api/withdrawal-methods', { token: us.body.token });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.country, 'US');
    assert.equal(listed.body.fxEligible, false);
    assert.equal(listed.body.fx, null, 'no EGP rate leaves the server for a non-Egypt user');
  });

  it('a user with no country set gets no rate either', async () => {
    const none = await ctx.register('egp-none@test.local');
    const listed = await ctx.request('/api/withdrawal-methods', { token: none.body.token });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.country, null);
    assert.equal(listed.body.fxEligible, false);
    assert.equal(listed.body.fx, null);
  });

  it('the service decides from the same country field the methods use', async () => {
    const eg = await listMethodsForUser(ctx.db, { country: 'EG' }, { minWithdrawalCents: 600 });
    assert.equal(eg.fxEligible, true);
    assert.equal(eg.fx.egpPerUsd, 53.5);
    const de = await listMethodsForUser(ctx.db, { country: 'DE' }, { minWithdrawalCents: 600 });
    assert.equal(de.fxEligible, false);
    assert.equal(de.fx, null);
  });

  it('the screen shows EGP only when the payload says it may', () => {
    assert.match(appSource, /const fxEligible = methods\.fxEligible === true && Boolean\(fx\)/);
    assert.match(appSource, /meta\.fxEligible !== true \? '' : rate \?/);
    assert.match(appSource, /const egp = rate \?/);
  });
});
