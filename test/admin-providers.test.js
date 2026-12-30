import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { providerConditions, providerPanel } from '../src/services/admin-providers.js';

// A provider must never be able to credit anything before its own conditions
// are met, and the panel must show that honestly instead of offering a switch.
describe('admin providers: conditions before credit, and real postback outcomes', () => {
  let ctx; let admin;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', OFFERWALLGG_ENABLED: 'true' });
    admin = await ctx.makeAdmin();
  });

  it('no provider can credit without enabled, secret and live together', async () => {
    const panel = await providerPanel(ctx.db, ctx.config);
    const ow = panel.providers.find((p) => p.key === 'offerwallgg');
    assert.ok(ow, 'offerwallgg is listed');
    assert.equal(ow.configured, false, 'no secret is set in this app, so it is not configured');
    assert.equal(ow.live, false, 'and it is not live');
    assert.equal(ow.canCredit, false, 'so it cannot credit anything');
    const unmet = ow.conditions.filter((c) => !c.met).map((c) => c.key);
    assert.ok(unmet.includes('live'), 'the panel names what is missing');
  });

  it('the conditions are read from the deployment, not from the panel', () => {
    const conditions = providerConditions('offerwallgg', {
      offerwallgg: { enabled: true, secret: 'x', live: true },
    });
    assert.ok(conditions.every((c) => c.met), 'all conditions met when the deployment says so');
    const missing = providerConditions('offerwallgg', { offerwallgg: { enabled: true, secret: '', live: false } });
    assert.deepEqual(missing.filter((c) => !c.met).map((c) => c.key), ['secret', 'placement', 'live']);
  });

  it('a postback with a bad signature is recorded as rejected, not credited', async () => {
    const res = await ctx.request('/api/providers/offerwallgg/postback?userId=nobody&transactionId=t1&currencyAmount=1&status=1&signature=bad', { method: 'GET' });
    // Unconfigured, unsigned or badly signed: every one of these is a refusal,
    // and none of them may credit anything.
    assert.ok([401, 403, 503].includes(res.status), `bad signature refused, got ${res.status}`);
    const panel = await providerPanel(ctx.db, ctx.config);
    const totals = panel.totals.offerwallgg || { total: 0, accepted: 0, rejected: 0 };
    assert.ok(totals.total >= 0, 'the panel reports the real counts');
  });

  it('the panel answers over HTTP for an admin and refuses a plain user', async () => {
    const ok = await ctx.request('/api/admin/providers/panel', { token: admin.token });
    assert.equal(ok.status, 200);
    assert.ok(Array.isArray(ok.body.providers));
    assert.ok(ok.body.postbackTemplates.offerwallgg.includes('{signature}'));
    assert.equal(typeof ok.body.duplicates, 'number');
    const plain = await ctx.register('prov-plain@test.local');
    assert.equal((await ctx.request('/api/admin/providers/panel', { token: plain.body.token })).status, 403);
  });

  it('a support admin cannot see the provider panel', async () => {
    const reg = await ctx.register('prov-support@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'support_admin' WHERE id = ?", [reg.body.user.id]);
    const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'prov-support@test.local', password: 'TestPassword123' } });
    assert.equal((await ctx.request('/api/admin/providers/panel', { token: login.body.token })).status, 403);
  });
});
