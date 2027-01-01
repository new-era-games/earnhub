import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve } from './helpers.js';
import { validateCryptoDestination, methodServesCountry, methodAvailableInCountry, normalizeCountry } from '../src/services/withdrawal-methods.js';

describe('withdrawal methods: three states, nothing live by default', () => {
  let ctx; let admin; let user; let adminToken;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    admin = await ctx.makeAdmin();
    adminToken = admin.token;
    user = await ctx.register('methods@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', user.body.user.id]);
  });

  it('every method starts disabled, and a user sees none of them', async () => {
    const all = await ctx.request('/api/admin/withdrawal-methods', { token: adminToken });
    assert.equal(all.status, 200);
    assert.equal(all.body.methods.length, 6);
    assert.ok(all.body.methods.every((m) => m.state === 'disabled'), 'nothing is live by default');
    const mine = await ctx.request('/api/withdrawal-methods', { token: user.body.token });
    assert.deepEqual(mine.body.methods, [], 'a disabled method is not shown at all');
    assert.equal(mine.body.country, 'EG');
  });

  it('a configured method shows to its own country only, and is not selectable yet', async () => {
    const cfg = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/config', {
      method: 'POST', token: adminToken,
      body: { feeFlatCents: 0, minCents: 500, etaDaysMin: 0, etaDaysMax: 1, instructions: 'Send to the InstaPay address shown after approval.' },
    });
    assert.equal(cfg.status, 200);
    const state = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/state', {
      method: 'POST', token: adminToken, body: { state: 'untested', reason: 'configured from InstaPay published limits' },
    });
    assert.equal(state.status, 200);
    assert.equal(state.body.method.state, 'untested');

    const mine = await ctx.request('/api/withdrawal-methods', { token: user.body.token });
    const instapay = mine.body.methods.find((m) => m.id === 'eg_instapay');
    assert.ok(instapay, 'an Egyptian user sees the Egyptian method');
    assert.equal(instapay.selectable, false, 'untested is never offered as available');
    assert.equal(instapay.stateLabelAr, 'مجهّزة، لسه مااتجربتش');
    assert.equal(instapay.feeFlatCents, 0);
    assert.equal(instapay.etaDaysMax, 1);

    const us = await ctx.register('methods-us@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['US', us.body.user.id]);
    const theirs = await ctx.request('/api/withdrawal-methods', { token: us.body.token });
    assert.equal(theirs.body.methods.find((m) => m.id === 'eg_instapay'), undefined, 'an Egyptian method is not shown to a US user');
    assert.equal(theirs.body.methods.find((m) => m.id === 'usdt_binance'), undefined, 'crypto is still disabled');
  });

  it('a method cannot go live without a recorded test reference', async () => {
    const noRef = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/state', {
      method: 'POST', token: adminToken, body: { state: 'live', reason: 'tested' },
    });
    assert.equal(noRef.status, 409);
    assert.equal(noRef.body.error.code, 'TEST_REFERENCE_REQUIRED');

    const noReason = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/state', {
      method: 'POST', token: adminToken, body: { state: 'live', testReference: 'INSTAPAY-TEST-1' },
    });
    assert.equal(noReason.status, 409);
    assert.equal(noReason.body.error.code, 'REASON_REQUIRED');

    const live = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/state', {
      method: 'POST', token: adminToken,
      body: { state: 'live', testReference: 'INSTAPAY-TEST-1', reason: 'owner sent and received 5 EGP on 2026-12-30' },
    });
    assert.equal(live.status, 200);
    assert.equal(live.body.method.state, 'live');
    assert.equal(live.body.method.last_test_reference, 'INSTAPAY-TEST-1');

    const mine = await ctx.request('/api/withdrawal-methods', { token: user.body.token });
    assert.equal(mine.body.methods.find((m) => m.id === 'eg_instapay').selectable, true);

    const events = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/events', { token: adminToken });
    assert.ok(events.body.events.some((e) => e.to_state === 'live'), 'the state change is in the audit trail');
  });

  it('only an admin can configure or switch a method', async () => {
    const asUser = await ctx.request('/api/admin/withdrawal-methods/usdt_binance/state', {
      method: 'POST', token: user.body.token, body: { state: 'live', testReference: 'x', reason: 'x' },
    });
    assert.ok([401, 403].includes(asUser.status), `a normal user cannot flip a method (got ${asUser.status})`);
  });

  it('once a method is live, a request must name one that is live for the country', async () => {
    await fundReserve(ctx.db, 100000, 'funding');
    await ctx.db.run(
      "INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ['le_m1', user.body.user.id, 'admin_adjustment', 1000, 'USD', null, null, 'adj-m1', 'test', 'test', new Date().toISOString()],
    );
    const wrong = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 500, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(wrong.status, 409);
    assert.equal(wrong.body.error.code, 'METHOD_NOT_AVAILABLE');

    const right = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 500, method: 'eg_instapay', destination: 'ziad@instapay' },
    });
    assert.equal(right.status, 201);
  });
});

describe('crypto destination validation: the wrong network is refused by name', () => {
  it('accepts a Tron address on TRC20 and refuses it on ERC20', () => {
    const tron = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';
    assert.equal(validateCryptoDestination('TRC20', tron).network, 'TRC20');
    assert.throws(() => validateCryptoDestination('ERC20', tron), /Tron address, not an EVM/);
    assert.throws(() => validateCryptoDestination('BEP20', tron), /Tron address, not an EVM/);
  });

  it('accepts an EVM address on ERC20 and BEP20 and refuses it on TRC20', () => {
    const evm = '0x52908400098527886E0F7030069857D2E4169EE7';
    assert.equal(validateCryptoDestination('ERC20', evm).network, 'ERC20');
    assert.equal(validateCryptoDestination('BEP20', evm).network, 'BEP20');
    assert.throws(() => validateCryptoDestination('TRC20', evm), /EVM address, not a Tron address/);
  });

  it('refuses junk, an empty address, and an unknown network', () => {
    assert.throws(() => validateCryptoDestination('TRC20', 'T123'), /valid TRC20/);
    assert.throws(() => validateCryptoDestination('ERC20', ''), /destination address is required/);
    assert.throws(() => validateCryptoDestination('DOGE', 'D7Y55...'), /Unsupported network/);
  });

  it('FaucetPay takes an account, not a chain address', () => {
    assert.equal(validateCryptoDestination('FAUCETPAY', 'ziad@example.com').network, 'FAUCETPAY');
    assert.equal(validateCryptoDestination('FAUCETPAY', 'ziad_92').network, 'FAUCETPAY');
    assert.throws(() => validateCryptoDestination('FAUCETPAY', 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'), /valid FaucetPay/);
  });
});

describe('country matching', () => {
  it('normalises country names and codes', () => {
    assert.equal(normalizeCountry('Egypt'), 'EG');
    assert.equal(normalizeCountry('eg'), 'EG');
    assert.equal(normalizeCountry('مصر'), 'EG');
    assert.equal(normalizeCountry(''), null);
  });

  it('a worldwide method serves everyone, a local one only its country', () => {
    assert.equal(methodServesCountry({ countries: '*' }, 'EG'), true);
    assert.equal(methodServesCountry({ countries: '*' }, null), true);
    assert.equal(methodServesCountry({ countries: 'EG' }, 'EG'), true);
    assert.equal(methodServesCountry({ countries: 'EG' }, 'US'), false);
    assert.equal(methodServesCountry({ countries: 'EG' }, null), false, 'an unknown country never sees a local method');
  });

  it('an unknown country hides nothing: the list is unfiltered, not crypto-only', () => {
    assert.equal(methodAvailableInCountry({ countries: 'EG' }, null), true);
    assert.equal(methodAvailableInCountry({ countries: 'EG' }, ''), true);
    assert.equal(methodAvailableInCountry({ countries: 'EG' }, 'US'), false, 'a known country still filters');
  });
});

describe('an account with no country set sees every payout method', () => {
  let ctx; let adminToken; let token;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    for (const id of ['eg_instapay', 'usdt_binance']) {
      const cfg = await ctx.request(`/api/admin/withdrawal-methods/${id}/config`, {
        method: 'POST', token: adminToken,
        body: { feeFlatCents: 0, minCents: 500, etaDaysMin: 1, etaDaysMax: 2 },
      });
      assert.equal(cfg.status, 200);
      const state = await ctx.request(`/api/admin/withdrawal-methods/${id}/state`, {
        method: 'POST', token: adminToken,
        body: { state: 'live', testReference: `STAGING-DUMMY-${id}`, reason: 'staging dry run, no real transfer' },
      });
      assert.equal(state.status, 200);
    }
    const user = await ctx.register('ncountry@test.local');
    token = user.body.token;
  });

  it('lists the local methods too, and says the list is unfiltered', async () => {
    const mine = await ctx.request('/api/withdrawal-methods', { token });
    assert.equal(mine.body.country, null);
    assert.equal(mine.body.countryUnknown, true);
    assert.equal(mine.body.needsCountry, true);
    assert.ok(mine.body.methods.some((m) => m.id === 'eg_instapay'), 'the Egyptian method is not hidden from an account with no country');
    assert.equal(mine.body.hiddenByCountry.length, 0, 'nothing is hidden, so nothing is reported as hidden');
    assert.equal(mine.body.fxEligible, false, 'no country means no EGP estimate');
  });

  it('does not refuse the request for country reasons while the country is unknown', async () => {
    await fundReserve(ctx.db, 100000, 'funding');
    const me = await ctx.request('/api/auth/me', { token });
    await ctx.db.run(
      'INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      ['le_nc1', me.body.user.id, 'admin_adjustment', 2000, 'USD', null, null, 'adj-nc1', 'test', 'test', new Date().toISOString()],
    );
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token,
      body: { amountCents: 500, method: 'eg_instapay', destination: 'ncountry@instapay' },
    });
    assert.equal(res.status, 201);
  });
});

describe('a blocked payout route needs a written confirmation to go live', () => {
  let ctx; let adminToken;

  before(async () => {
    ctx = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/config', {
      method: 'POST', token: adminToken,
      body: { feeFlatCents: 0, minCents: 500, etaDaysMin: 1, etaDaysMax: 3 },
    });
  });

  it('refuses live without the route confirmation, and refuses it without a reason', async () => {
    const blocked = await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/state', {
      method: 'POST', token: adminToken, body: { state: 'live', testReference: 'BANK-TEST-1', reason: 'tested' },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'ROUTE_NOT_CONFIRMED');

    const noReason = await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/state', {
      method: 'POST', token: adminToken, body: { state: 'live', testReference: 'BANK-TEST-1', confirmRoute: true },
    });
    assert.equal(noReason.status, 409);
    assert.equal(noReason.body.error.code, 'REASON_REQUIRED');
  });

  it('clears the block with a reason and records it in the audit trail', async () => {
    const live = await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/state', {
      method: 'POST', token: adminToken,
      body: {
        state: 'live', testReference: 'BANK-TEST-1', confirmRoute: true,
        reason: 'InstaPay confirmed the bank route in writing',
      },
    });
    assert.equal(live.status, 200);
    assert.equal(live.body.method.state, 'live');
    assert.equal(live.body.method.live_blocked_reason, null);

    const events = await ctx.request('/api/admin/withdrawal-methods/eg_instapay_bank/events', { token: adminToken });
    assert.ok(events.body.events.some((e) => e.action === 'route-confirmed'), 'the confirmation is in the audit trail');
  });
});
