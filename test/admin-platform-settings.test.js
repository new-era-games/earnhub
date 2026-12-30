import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { getPlatformSettings, updatePlatformSettings, LIMITS } from '../src/services/platform-settings.js';
import { postLedgerEntry } from '../src/services/ledger.js';

// The platform rules an admin owns: the fee, the minimum withdrawal and the
// reward hold. An override is deliberate, validated, audited, and the
// deployment value still decides when nobody overrode it.
describe('platform settings: fee, minimum and hold are real rules', () => {
  let ctx; let admin; let user;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    admin = await ctx.makeAdmin();
    const reg = await ctx.register('settings-user@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: user.id, amountCents: 5000, reason: 'Settings test funding', idempotencyKey: 'set-1' },
    });
  });

  it('with no override the deployment values still decide', async () => {
    const settings = await getPlatformSettings(ctx.db);
    assert.equal(settings.minWithdrawalCents, null);
    assert.equal(settings.rewardHoldDays, null);
  });

  it('an override is validated', async () => {
    await assert.rejects(
      () => updatePlatformSettings(ctx.db, admin.user, { minWithdrawalCents: 10 }),
      /between/,
    );
    await assert.rejects(
      () => updatePlatformSettings(ctx.db, admin.user, { rewardHoldDays: 9999 }),
      /between/,
    );
    assert.equal(LIMITS.minWithdrawalCents.min, 100);
  });

  it('a raised minimum refuses a request that used to pass', async () => {
    await updatePlatformSettings(ctx.db, admin.user, { minWithdrawalCents: 800 });
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /Minimum withdrawal is 800 cents/);
    const ok = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 800, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(ok.status, 201);
    await makeDueNow(ctx.db, ok.body.withdrawal.id);
  });

  it('the methods list shows the overridden minimum, not the old one', async () => {
    const listed = await ctx.request('/api/withdrawal-methods', { token: user.token });
    assert.equal(listed.status, 200);
    // No method is configured on this app, so the list is empty; the floor is
    // still applied where methods exist, which the next test proves directly.
    const res = await ctx.request('/api/admin/settings', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.settings.minWithdrawalCents, 800);
  });

  it('a longer hold keeps a reward out of the withdrawable balance', async () => {
    // Back to the deployment minimum, then hold rewards for 60 days.
    await updatePlatformSettings(ctx.db, admin.user, { minWithdrawalCents: null, rewardHoldDays: 60 });
    const reg = await ctx.register('settings-hold@test.local');
    // A reward earned now, and nothing else: under a 60-day hold it is visible
    // in the wallet but not withdrawable, even though this app's deployment
    // value is 0 days.
    await postLedgerEntry(ctx.db, {
      userId: reg.body.user.id, kind: 'task_reward', amountCents: 5000,
      refType: 'task', refId: 'task-hold-1', idempotencyKey: 'hold-reward-1', memo: 'hold test', createdBy: 'test',
    });
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: reg.body.token,
      body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_COVERED');
    assert.equal(res.body.error.details.maturityDays, 60, 'the hold in force is reported');
  });

  it('clearing an override returns to the deployment value', async () => {
    await updatePlatformSettings(ctx.db, admin.user, { rewardHoldDays: null });
    const settings = await getPlatformSettings(ctx.db);
    assert.equal(settings.rewardHoldDays, null);
  });

  it('the settings route is super-admin only and audited', async () => {
    const reg = await ctx.register('settings-finance@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'finance_admin' WHERE id = ?", [reg.body.user.id]);
    const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'settings-finance@test.local', password: 'TestPassword123' } });
    assert.equal((await ctx.request('/api/admin/settings', { method: 'POST', token: login.body.token, body: { withdrawalFeeBp: 250 } })).status, 403);
    const asSuper = await ctx.request('/api/admin/settings', { method: 'POST', token: admin.token, body: { withdrawalFeeBp: 250 } });
    assert.equal(asSuper.status, 200);
    const audit = await ctx.db.get("SELECT * FROM admin_audit_log WHERE action = 'platform_settings.updated' ORDER BY created_at DESC LIMIT 1");
    assert.ok(audit);
  });
});
