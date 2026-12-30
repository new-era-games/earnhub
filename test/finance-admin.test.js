import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

describe('reserve and settlement screens: expected money never becomes collected by itself', () => {
  let ctx; let adminToken; let userToken;

  before(async () => {
    ctx = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    const user = await ctx.register('fin-admin@test.local');
    userToken = user.body.token;
  });

  it('a normal user cannot reach any of the finance routes', async () => {
    for (const [path, method] of [['/api/admin/finance/overview', 'GET'], ['/api/admin/finance/reserve', 'POST'], ['/api/admin/finance/settlements', 'POST']]) {
      const res = await ctx.request(path, { method, token: userToken, body: method === 'POST' ? {} : undefined });
      assert.ok([401, 403].includes(res.status), `${path} must not be reachable by a user (got ${res.status})`);
    }
  });

  it('the overview starts uncovered and shows both ledgers empty', async () => {
    const res = await ctx.request('/api/admin/finance/overview', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.reserveCents, 0);
    assert.equal(res.body.collectedCents, 0);
    assert.deepEqual(res.body.reserveMovements, []);
    assert.deepEqual(res.body.settlements, []);
    assert.equal(res.body.coverage.funded, true, 'nothing owed yet, so nothing is uncovered');
  });

  it('funding the reserve needs a reason and cannot go negative', async () => {
    const noReason = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken, body: { amountCents: 10000, direction: 'in' },
    });
    assert.equal(noReason.status, 400);

    const funded = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken,
      body: { amountCents: 10000, direction: 'in', reason: 'owner transfer from his bank', ref: 'BANK-IN-1' },
    });
    assert.equal(funded.status, 200);
    assert.equal(funded.body.reserveCents, 10000);

    const tooMuch = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken,
      body: { amountCents: 20000, direction: 'out', reason: 'taking it back' },
    });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.body.error.code, 'RESERVE_TOO_LOW');
  });

  it('a settlement is what makes money collected, and it is idempotent', async () => {
    const first = await ctx.request('/api/admin/finance/settlements', {
      method: 'POST', token: adminToken,
      body: { provider: 'offerwallgg', amountCents: 5000, reference: 'WIRE-2026-12', source: 'bank_transfer', receivedAt: '2026-12-30T10:00:00Z' },
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.duplicate, false);
    assert.equal(first.body.collectedCents, 5000);

    const again = await ctx.request('/api/admin/finance/settlements', {
      method: 'POST', token: adminToken,
      body: { provider: 'offerwallgg', amountCents: 5000, reference: 'WIRE-2026-12', source: 'bank_transfer', receivedAt: '2026-12-30T10:00:00Z' },
    });
    assert.equal(again.body.duplicate, true, 'the same transfer cannot be recorded twice');
    assert.equal(again.body.collectedCents, 5000);

    const badSource = await ctx.request('/api/admin/finance/settlements', {
      method: 'POST', token: adminToken,
      body: { provider: 'offerwallgg', amountCents: 100, reference: 'X-1', source: 'magic' },
    });
    assert.equal(badSource.status, 400);

    const noRef = await ctx.request('/api/admin/finance/settlements', {
      method: 'POST', token: adminToken, body: { provider: 'offerwallgg', amountCents: 100 },
    });
    assert.equal(noRef.status, 400);
  });

  it('the audit trail records who moved money and why', async () => {
    const audit = await ctx.request('/api/admin/audit-log', { token: adminToken });
    const actions = (audit.body.entries || audit.body.audit || audit.body.log || []).map((e) => e.action);
    assert.ok(actions.includes('finance.reserve_movement'));
    assert.ok(actions.includes('finance.settlement_recorded'));
  });
});
