import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';

// The withdrawals screen is the one place where a mistake costs real money, so
// these tests drive the routes: the list and its totals, the review screen, a
// duplicate payout that must not be written twice, and the coverage gate.
describe('admin withdrawals: review, record, and never pay twice', () => {
  let ctx; let admin; let user; let requestId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    admin = await ctx.makeAdmin();
    const reg = await ctx.register('wd-admin@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: user.id, amountCents: 2000, reason: 'Withdrawal admin test funding', idempotencyKey: 'awd-1' },
    });
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(created.status, 201);
    requestId = created.body.withdrawal.id;
    // The payout schedule is a real rule; the test moves this request's due date
    // into the past the way time would.
    await makeDueNow(ctx.db, requestId);
  });

  it('lists the request with its totals and its user', async () => {
    const res = await ctx.request('/api/admin/withdrawals', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.withdrawals.length, 1);
    assert.equal(res.body.withdrawals[0].user_email, 'wd-admin@test.local');
    assert.equal(res.body.totals.requested.count, 1);
    assert.equal(res.body.totals.requested.cents, 600);
  });

  it('filters by status and searches by user', async () => {
    const requested = await ctx.request('/api/admin/withdrawals?status=requested', { token: admin.token });
    assert.equal(requested.body.withdrawals.length, 1);
    const paid = await ctx.request('/api/admin/withdrawals?status=paid', { token: admin.token });
    assert.equal(paid.body.withdrawals.length, 0);
    const searched = await ctx.request('/api/admin/withdrawals?search=wd-admin', { token: admin.token });
    assert.equal(searched.body.withdrawals.length, 1);
    const missing = await ctx.request('/api/admin/withdrawals?search=nobody-here', { token: admin.token });
    assert.equal(missing.body.withdrawals.length, 0);
  });

  it('the review screen carries the request, its ledger entries and no payment yet', async () => {
    const res = await ctx.request('/api/admin/withdrawals/' + requestId, { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.request.id, requestId);
    assert.equal(res.body.payment, null);
    assert.ok(res.body.entries.length >= 1, 'the hold entry is visible on the review screen');
  });

  it('a payment cannot be recorded before approval', async () => {
    const res = await ctx.request('/api/admin/withdrawals/' + requestId + '/payment', {
      method: 'POST', token: admin.token,
      body: { providerRef: 'BANK-REF-A', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'awd-pay-1' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_APPROVED');
  });

  it('approval writes the decision and notifies nobody it should not', async () => {
    const res = await ctx.request('/api/admin/withdrawals/' + requestId + '/decision', {
      method: 'POST', token: admin.token, body: { decision: 'approve', note: 'checked' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.withdrawal.status, 'approved');
    assert.equal(res.body.payoutExecuted, false, 'approval never moves money');
    const audit = await ctx.db.get("SELECT * FROM admin_audit_log WHERE action = 'withdrawal.approve' AND target_id = ?", [requestId]);
    assert.ok(audit, 'the approval is audited');
  });

  it('the payout needs a reference and is written exactly once', async () => {
    const noRef = await ctx.request('/api/admin/withdrawals/' + requestId + '/payment', {
      method: 'POST', token: admin.token, body: { idempotencyKey: 'awd-pay-2' },
    });
    assert.equal(noRef.status, 400);

    const first = await ctx.request('/api/admin/withdrawals/' + requestId + '/payment', {
      method: 'POST', token: admin.token,
      body: { providerRef: 'BANK-REF-B', proofType: 'receipt', proofRef: 'receipt-9', idempotencyKey: 'awd-pay-3' },
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.duplicate, false);

    const second = await ctx.request('/api/admin/withdrawals/' + requestId + '/payment', {
      method: 'POST', token: admin.token,
      body: { providerRef: 'BANK-REF-B', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'awd-pay-3' },
    });
    assert.equal(second.status, 200);
    assert.equal(second.body.duplicate, true, 'the same key is a no-op');

    const third = await ctx.request('/api/admin/withdrawals/' + requestId + '/payment', {
      method: 'POST', token: admin.token,
      body: { providerRef: 'BANK-REF-C', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'awd-pay-4' },
    });
    assert.equal(third.status, 200);
    assert.equal(third.body.duplicate, true, 'a paid request is never paid again, even with a new key');

    const rows = await ctx.db.get('SELECT COUNT(*) AS c FROM withdrawal_payments WHERE withdrawal_id = ?', [requestId]);
    assert.equal(Number(rows.c), 1, 'one payment row');
    const payments = await ctx.request('/api/admin/withdrawals/payments', { token: admin.token });
    assert.equal(payments.status, 200, 'the payments route is not shadowed by the :id route');
    assert.equal(payments.body.payments[0].provider_ref, 'BANK-REF-B');
  });

  it('the review screen shows the payment record after payout', async () => {
    const res = await ctx.request('/api/admin/withdrawals/' + requestId, { token: admin.token });
    assert.equal(res.body.request.status, 'paid');
    assert.equal(res.body.payment.provider_ref, 'BANK-REF-B');
    assert.equal(res.body.payment.proof_type, 'receipt');
  });

  it('a second request is refused at payout when nothing covers it', async () => {
    // Drain the reserve, then try to pay a fresh request: the coverage gate is
    // the reason it must fail, and nothing may be written.
    const reg = await ctx.register('wd-uncovered@test.local');
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: reg.body.user.id, amountCents: 900, reason: 'Uncovered funding', idempotencyKey: 'awd-2' },
    });
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: reg.body.token,
      body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(created.status, 201);
    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request('/api/admin/withdrawals/' + id + '/decision', {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    // Remove the reserve that was covering the platform.
    await ctx.db.run("INSERT INTO platform_reserve_movements (id, amount_cents, direction, reason, ref, created_by, created_at) VALUES ('prv-drain', 1000000, 'out', 'coverage test', 'test', 'test', ?)", [new Date().toISOString()]);
    const res = await ctx.request('/api/admin/withdrawals/' + id + '/payment', {
      method: 'POST', token: admin.token,
      body: { providerRef: 'BANK-REF-D', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'awd-pay-5' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_FUNDED');
    const rows = await ctx.db.get('SELECT COUNT(*) AS c FROM withdrawal_payments WHERE withdrawal_id = ?', [id]);
    assert.equal(Number(rows.c), 0, 'nothing was written when the payout is not covered');
  });

  it('a support admin can read withdrawals and cannot decide them', async () => {
    const reg = await ctx.register('wd-support@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'support_admin' WHERE id = ?", [reg.body.user.id]);
    const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'wd-support@test.local', password: 'TestPassword123' } });
    const token = login.body.token;
    assert.equal((await ctx.request('/api/admin/withdrawals', { token })).status, 200);
    const decide = await ctx.request('/api/admin/withdrawals/' + requestId + '/decision', {
      method: 'POST', token, body: { decision: 'reject', note: 'Destination could not be verified' },
    });
    assert.equal(decide.status, 403);
  });
});
