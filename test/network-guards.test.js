import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';

const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const TRON = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';

async function makeLiveMethod(ctx, adminToken, id, cfg = {}) {
  await ctx.request(`/api/admin/withdrawal-methods/${id}/config`, {
    method: 'POST', token: adminToken,
    body: { feeFlatCents: 0, minCents: 500, etaDaysMin: 0, etaDaysMax: 1, ...cfg },
  });
  const res = await ctx.request(`/api/admin/withdrawal-methods/${id}/state`, {
    method: 'POST', token: adminToken,
    body: { state: 'live', testReference: `TEST-${id}`, reason: 'test transfer verified' },
  });
  return res;
}

describe('crypto network guards: ERC20 and BEP20 cannot be guessed', () => {
  let ctx; let adminToken; let user; let userId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    await noPlatformFee(ctx.db);
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    user = await ctx.register('netguard@test.local');
    userId = user.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', userId]);
    await fundReserve(ctx.db, 100000, 'funding');
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ['le_net1', userId, 'admin_adjustment', 5000, 'USD', null, null, 'adj-net1', 'test', 'test', new Date().toISOString()],
    );
    await makeLiveMethod(ctx, adminToken, 'usdt_binance', {});
  });

  it('an EVM address is reported as ambiguous and needs an explicit confirmation', async () => {
    const noConfirm = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 1000, method: 'usdt_binance', network: 'BEP20', destination: EVM },
    });
    assert.equal(noConfirm.status, 409);
    assert.equal(noConfirm.body.error.code, 'NETWORK_CONFIRMATION_REQUIRED');
    assert.match(String(noConfirm.body.error.details.warning), /ERC20.*BEP20|BEP20.*ERC20/);
    const still = await ctx.db.get('SELECT COUNT(*) AS c FROM withdrawal_requests WHERE user_id = ?', [userId]);
    assert.equal(Number(still.c), 0, 'no request was created');
  });

  it('a confirmed network is stored on the request', async () => {
    const ok = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 1000, method: 'usdt_binance', network: 'BEP20', destination: EVM, networkConfirmed: true },
    });
    assert.equal(ok.status, 201);
    const row = await ctx.db.get('SELECT network, network_confirmed FROM withdrawal_requests WHERE id = ?', [ok.body.withdrawal.id]);
    assert.equal(row.network, 'BEP20');
    assert.equal(Number(row.network_confirmed), 1);
  });

  it('a payout on a different network is a hard stop', async () => {
    const id = (await ctx.db.get("SELECT id FROM withdrawal_requests WHERE user_id = ? AND status = 'requested'", [userId])).id;
    await makeDueNow(ctx.db, id);
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'approve' },
    });
    const wrong = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken,
      body: { providerRef: 'TX-WRONG', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'pay-wrong-1', network: 'ERC20' },
    });
    assert.equal(wrong.status, 409);
    assert.equal(wrong.body.error.code, 'NETWORK_MISMATCH');
    const payments = await ctx.db.get('SELECT COUNT(*) AS c FROM withdrawal_payments WHERE withdrawal_id = ?', [id]);
    assert.equal(Number(payments.c), 0, 'nothing was recorded');

    const noNetwork = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken,
      body: { providerRef: 'TX-NONET', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'pay-nonet-1' },
    });
    assert.equal(noNetwork.status, 409);
    assert.equal(noNetwork.body.error.code, 'NETWORK_CONFIRMATION_REQUIRED');

    const right = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken,
      body: { providerRef: 'TX-RIGHT', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'pay-right-1', network: 'BEP20' },
    });
    assert.equal(right.status, 200);
  });

  it('a Tron address on a Tron network needs no confirmation prompt', async () => {
    const ok = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 1000, method: 'usdt_binance', network: 'TRC20', destination: TRON },
    });
    assert.equal(ok.status, 201, 'TRC20 is unambiguous: one address shape, one chain');
    const row = await ctx.db.get('SELECT network FROM withdrawal_requests WHERE id = ?', [ok.body.withdrawal.id]);
    assert.equal(row.network, 'TRC20');
  });
});

describe('a live method cannot be re-priced under the user', () => {
  let ctx; let adminToken;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    await noPlatformFee(ctx.db);
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
  });

  it('editing a live method is refused until it is moved back to untested', async () => {
    await makeLiveMethod(ctx, adminToken, 'usdt_bybit', {});
    const blocked = await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/config', {
      method: 'POST', token: adminToken, body: { feeFlatCents: 250 },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'METHOD_IS_LIVE');

    const back = await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/state', {
      method: 'POST', token: adminToken,
      body: { state: 'untested', reason: 're-pricing the fee before the first real payout' },
    });
    assert.equal(back.status, 200);
    assert.equal(back.body.method.state, 'untested');

    const edited = await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/config', {
      method: 'POST', token: adminToken, body: { feeFlatCents: 250 },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.method.fee_flat_cents, 250);

    const events = await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/events', { token: adminToken });
    const trail = events.body.events.map((e) => `${e.from_state ?? ''}->${e.to_state ?? ''}`);
    assert.ok(trail.includes('live->untested'), 'the move back is in the event log');
    assert.ok(events.body.events.some((e) => e.detail && e.detail.includes('re-pricing')), 'with its written reason');
  });
});

describe('InstaPay to a local bank account stays untested', () => {
  let ctx; let adminToken; let user;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    await noPlatformFee(ctx.db);
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    user = await ctx.register('bankroute@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', user.body.user.id]);
  });

  it('cannot go live while the bank route is unconfirmed', async () => {
    await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/config', {
      method: 'POST', token: adminToken,
      body: { feeFlatCents: 0, minCents: 500, etaDaysMin: 0, etaDaysMax: 2 },
    });
    const live = await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/state', {
      method: 'POST', token: adminToken,
      body: { state: 'live', testReference: 'INSTAPAY-BANK-1', reason: 'attempted activation' },
    });
    assert.equal(live.status, 409);
    assert.equal(live.body.error.code, 'ROUTE_NOT_CONFIRMED');
    assert.match(String(live.body.error.details.reason), /InstaPay/);
  });

  it('the user sees it marked as not confirmed and not selectable', async () => {
    await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/state', {
      method: 'POST', token: adminToken, body: { state: 'untested', reason: 'configured, route unconfirmed' },
    });
    const mine = await ctx.request('/api/withdrawal-methods', { token: user.body.token });
    const row = mine.body.methods.find((m) => m.id === 'eg_instapay_bank');
    assert.ok(row);
    assert.equal(row.selectable, false);
    assert.equal(row.canGoLive, false);
    assert.match(String(row.liveBlockedReason), /InstaPay/);
  });
});

describe('the withdrawal form contract: network first, address checked, nothing inferred', () => {
  let ctx; let adminToken; let user; let userId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    await noPlatformFee(ctx.db);
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    user = await ctx.register('formcontract@test.local');
    userId = user.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', userId]);
    await fundReserve(ctx.db, 200000, 'funding');
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ['le_fc1', userId, 'admin_adjustment', 20000, 'USD', null, null, 'adj-fc1', 'test', 'test', new Date().toISOString()],
    );
    await makeLiveMethod(ctx, adminToken, 'usdt_bybit', {});
  });

  const request = (body) => ctx.request('/api/withdrawals', { method: 'POST', token: user.body.token, body });

  it('refuses an invalid address on each network, by name', async () => {
    const badTron = await request({ amountCents: 1000, method: 'usdt_bybit', network: 'TRC20', destination: 'T123', networkConfirmed: true });
    assert.equal(badTron.status, 400);
    assert.equal(badTron.body.error.details.code, 'INVALID_DESTINATION');

    const evmOnTron = await request({ amountCents: 1000, method: 'usdt_bybit', network: 'TRC20', destination: EVM, networkConfirmed: true });
    assert.equal(evmOnTron.status, 400);
    assert.equal(evmOnTron.body.error.details.code, 'NETWORK_MISMATCH');

    const tronOnEvm = await request({ amountCents: 1000, method: 'usdt_bybit', network: 'ERC20', destination: TRON, networkConfirmed: true });
    assert.equal(tronOnEvm.status, 400);
    assert.equal(tronOnEvm.body.error.details.code, 'NETWORK_MISMATCH');

    const junk = await request({ amountCents: 1000, method: 'usdt_bybit', network: 'BEP20', destination: '0xNOTANADDRESS', networkConfirmed: true });
    assert.equal(junk.status, 400);
    assert.equal(junk.body.error.details.code, 'INVALID_DESTINATION');

    const rows = await ctx.db.get('SELECT COUNT(*) AS c FROM withdrawal_requests WHERE user_id = ?', [userId]);
    assert.equal(Number(rows.c), 0, 'none of the invalid attempts created a request');
  });

  it('accepts a valid address on each network once the network is confirmed', async () => {
    const trc = await request({ amountCents: 600, method: 'usdt_bybit', network: 'TRC20', destination: TRON, networkConfirmed: true });
    assert.equal(trc.status, 201);
    const row = await ctx.db.get('SELECT network FROM withdrawal_requests WHERE id = ?', [trc.body.withdrawal.id]);
    assert.equal(row.network, 'TRC20');
  });

  it('a method that is not live cannot be requested even if the client asks for it', async () => {
    const notLive = await request({ amountCents: 600, method: 'usdt_faucetpay', destination: 'someone@example.com', networkConfirmed: true });
    assert.equal(notLive.status, 409);
    assert.equal(notLive.body.error.code, 'METHOD_NOT_AVAILABLE');
  });

  it('changing the networks on a live method is refused, and the change is logged after reverting', async () => {
    const blocked = await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/config', {
      method: 'POST', token: adminToken, body: { countries: '*' },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'METHOD_IS_LIVE');

    await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/state', {
      method: 'POST', token: adminToken,
      body: { state: 'untested', reason: 'dropping ERC20: network fee too high for a 5 dollar payout' },
    });
    const edited = await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/config', {
      method: 'POST', token: adminToken, body: { feeFlatCents: 100 },
    });
    assert.equal(edited.status, 200);
    const events = await ctx.request('/api/admin/withdrawal-methods/usdt_bybit/events', { token: adminToken });
    const kinds = events.body.events.map((e) => `${e.action}:${e.from_state ?? ''}->${e.to_state ?? ''}`);
    assert.ok(kinds.includes('state:live->untested'));
    assert.ok(kinds.some((k) => k.startsWith('configure')));
    assert.ok(events.body.events.some((e) => String(e.detail || '').includes('dropping ERC20')), 'the reason is kept');
  });
});
