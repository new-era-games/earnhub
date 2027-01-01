import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';
import { computeBalances } from '../src/services/balances.js';

// The full withdrawal cycle, with the flag on in tests only. Nothing here
// contacts a payout provider: recording a payout is a bookkeeping entry that
// moves money from reserved to paid, and the request never leaves the server.
describe('withdrawal cycle: request -> approve -> payout, and request -> reject', () => {
  let ctx; let user; let admin; let userId;

  const buckets = async () => computeBalances(ctx.db, userId);

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    const reg = await ctx.register('cycle@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
    userId = user.id;
    admin = await ctx.makeAdmin();
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId, amountCents: 2000, reason: 'Cycle test funding', idempotencyKey: 'cycle-fund-1' },
    });
  });

  it('starts with 20.00 USD available and nothing reserved', async () => {
    const b = await buckets();
    assert.equal(b.availableCents, 2000);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.balanced, true);
  });

  it('reserves the money the moment a request is made', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 500, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 201);
    const b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 500);
    assert.equal(b.balanced, true);
    assert.equal(await getBalance(ctx.db, userId), 1500);
  });

  it('refuses a second request while one is open', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 500, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'OPEN_WITHDRAWAL_EXISTS');
    const b = await buckets();
    assert.equal(b.reservedCents, 500);
  });

  it('approving does not move money, it only changes the state', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    await makeDueNow(ctx.db, id);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.payoutExecuted, false);
    const b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 500);
    assert.equal(b.balanced, true);
  });

  it('refuses to record a payout without a provider reference', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token, body: { idempotencyKey: 'pay-cycle-1' },
    });
    assert.equal(res.status, 400);
    const b = await buckets();
    assert.equal(b.reservedCents, 500);
  });

  it('records the payout once: reserved -> paid, total unchanged', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token,
      body: { idempotencyKey: 'pay-cycle-1', providerRef: 'BANK-TX-9911', note: 'Manual bank transfer', proofType: 'bank_transfer', proofRef: 'receipt-9911.pdf' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.payoutExecuted, false);
    const b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.paidCents, 500);
    assert.equal(b.balanced, true);
    assert.equal(await getBalance(ctx.db, userId), 1500);
  });

  it('never records the same payout twice', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token,
      body: { idempotencyKey: 'pay-cycle-1', providerRef: 'BANK-TX-9911', proofType: 'bank_transfer', proofRef: 'receipt-9911.pdf' },
    });
    assert.equal(res.body.duplicate, true);
    const b = await buckets();
    assert.equal(b.paidCents, 500);
    assert.equal(b.balanced, true);
  });

  it('rejecting a new request returns the hold to the available balance', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 300, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(created.status, 201);
    let b = await buckets();
    assert.equal(b.availableCents, 1200);
    assert.equal(b.reservedCents, 300);

    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'reject', note: 'Destination does not match the account name' },
    });
    assert.equal(res.status, 200);
    b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.balanced, true);
  });

  it('notifies the user about the decision', async () => {
    const notes = await ctx.request('/api/notifications', { token: user.token });
    assert.ok(notes.body.notifications.some((n) => n.kind === 'withdrawal'));
    assert.ok(notes.body.notifications.some((n) => /Destination does not match/.test(n.body || '')));
  });

  it('keeps the whole ledger balanced at the end', async () => {
    const b = await buckets();
    assert.equal(b.balanced, true);
    const row = await ctx.db.get('SELECT COALESCE(SUM(amount_cents),0) AS total FROM ledger_entries WHERE user_id = ?', [userId]);
    assert.equal(
      b.availableCents + b.pendingCents + b.reservedCents + b.paidCents,
      Number(row.total),
    );
  });
});

describe('withdrawals stay closed by default', () => {
  it('answers 409 and moves no money while the flag is off', async () => {
    const ctx = await makeApp();
    await noPlatformFee(ctx.db);
    const reg = await ctx.register('closed@test.local');
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: reg.body.token,
      body: { amountCents: 100, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'WITHDRAWALS_DISABLED');
    const rows = await ctx.db.all('SELECT * FROM withdrawal_requests');
    assert.equal(rows.length, 0);
  });
});

describe('manual withdrawals: the rules a person has to follow', () => {
  let ctx; let user; let admin; let userId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    await fundReserve(ctx.db, 1000000);
    const u = await ctx.register('manual@test.local');
    user = u.body; userId = u.body.user.id;
    admin = await ctx.makeAdmin('manual-admin@test.local');
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId, amountCents: 2000, reason: 'Test funding', idempotencyKey: 'manual-fund-1' },
    });
  });

  const request = async (amount = 300) => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token, body: { amountCents: amount, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await makeDueNow(ctx.db, res.body.withdrawal.id);
    return res.body.withdrawal.id;
  };

  it('a rejection without a reason is refused, and moves no money', async () => {
    const id = await request();
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'reject' },
    });
    assert.equal(res.status, 400);
    const row = await ctx.db.get('SELECT status FROM withdrawal_requests WHERE id = ?', [id]);
    assert.equal(row.status, 'requested');
    // Clear the open request so the next case starts clean.
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'reject', note: 'cleanup' },
    });
  });

  it('a rejection with a reason returns the hold and tells the user why', async () => {
    const id = await request();
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'reject', note: 'Destination name does not match' },
    });
    assert.equal(res.status, 200);
    const notes = await ctx.db.all("SELECT title, body FROM notifications WHERE user_id = ? AND kind = 'withdrawal'", [userId]);
    assert.ok(notes.some((n) => /rejected/i.test(n.title) && /Destination name does not match/.test(n.body || '')));
  });

  it('marking paid needs a reference and a proof', async () => {
    const id = await request();
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    const noProof = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token, body: { providerRef: 'BANK-1', idempotencyKey: 'manual-pay-1' },
    });
    assert.equal(noProof.status, 400);
    const withProof = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token,
      body: { providerRef: 'BANK-1', proofType: 'bank_transfer', proofRef: 'receipt-1.pdf', idempotencyKey: 'manual-pay-1' },
    });
    assert.equal(withProof.status, 200);
    const row = await ctx.db.get('SELECT status FROM withdrawal_requests WHERE id = ?', [id]);
    assert.equal(row.status, 'paid');
    // A paid request cannot be decided again.
    const again = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'reject', note: 'late' },
    });
    assert.equal(again.status, 409);
    const paidNotes = await ctx.db.all("SELECT title FROM notifications WHERE user_id = ? AND kind = 'withdrawal'", [userId]);
    assert.ok(paidNotes.some((n) => /approved/i.test(n.title)));
  });
});

describe('admin alerts: a new request reaches the owner without the panel', () => {
  let ctx; let user; let admin; let sent; let realFetch;

  before(async () => {
    sent = [];
    realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      sent.push({ url: String(url), body: JSON.parse(opts.body) });
      return { ok: true, json: async () => ({ messageId: 'alert-1' }) };
    };
    ctx = await makeApp({
      REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100',
      EMAIL_TRANSPORT: 'brevo', EMAIL_API_KEY: 'k_test', EMAIL_FROM: 'EarnHub <earnhub.official0@gmail.com>',
    });
    await fundReserve(ctx.db, 1000000);
    user = (await ctx.register('alert-user@test.local')).body;
    admin = await ctx.makeAdmin('owner@earnhub.test');
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: user.user.id, amountCents: 2000, reason: 'Test funding', idempotencyKey: 'alert-fund-1' },
    });
  });

  after(() => { globalThis.fetch = realFetch; });

  it('a new request writes an unread alert for the admin and emails the owner', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 300, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const res = await ctx.request('/api/admin/alerts', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.unread, 1);
    assert.match(res.body.alerts[0].title, /New withdrawal request/);
    const mail = sent.find((m) => String(m.url).includes('brevo'));
    assert.ok(mail, 'an email went out');
    assert.equal(mail.body.to[0].email, 'owner@earnhub.test');
    assert.match(mail.body.subject, /needs your attention/);
    const read = await ctx.request('/api/admin/alerts/read', { method: 'POST', token: admin.token, body: {} });
    assert.equal(read.status, 200);
    const after = await ctx.request('/api/admin/alerts', { token: admin.token });
    assert.equal(after.body.unread, 0);
  });

  it('a second alert for the same request is not created', async () => {
    const { alertAdmins } = await import('../src/services/admin-alerts.js');
    const before = (await ctx.request('/api/admin/alerts', { token: admin.token })).body.unread;
    const key = '/#/admin/withdrawals/wd_dedupe_test';
    await alertAdmins(ctx, { capability: 'withdrawals.decide', title: 'New withdrawal request: 300 Nova', body: 'x', dedupeKey: key });
    await alertAdmins(ctx, { capability: 'withdrawals.decide', title: 'New withdrawal request: 300 Nova', body: 'x', dedupeKey: key });
    const after = (await ctx.request('/api/admin/alerts', { token: admin.token })).body.unread;
    assert.equal(after, before + 1, 'one alert, not two');
    const log = await ctx.db.get("SELECT action FROM admin_audit_log WHERE target_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", [key]);
    assert.match(log.action, /admin_alert\.(sent|failed)/);
  });
});
