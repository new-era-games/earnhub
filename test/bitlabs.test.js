import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { getBalance, postLedgerEntry } from '../src/services/ledger.js';
import { computeBalances } from '../src/services/balances.js';
import { bitlabsHash, toCents, classifyCallback } from '../src/providers/bitlabs-postback.js';
import { recordProviderCallbackHash } from '../src/db/repo.js';
import { hmacSha1Hex } from '../src/core/ids.js';

const SECRET = 'bitlabs-app-secret-for-tests';
const PATH = '/api/providers/bitlabs/postback';

// Build the callback exactly as BitLabs does: parameters, then &hash= last.
function sign(query) {
  const base = `http://test.local${PATH}?${new URLSearchParams(query).toString()}`;
  return `${base}&hash=${hmacSha1Hex(SECRET, base)}`;
}

describe('BitLabs callback signature', () => {
  it('reproduces the official BitLabs hash example', () => {
    const url = 'https://publisher.com/complete?uid=8cc877ee-af19-488d-b28d-216fb866b996&val=500';
    const secret = 'JLOIAUNMHFli7ZJOQVEzm98rzqnm9';
    assert.equal(
      bitlabsHash(`${url}&hash=dbcd6bb8ca677344592842a52b4fca9bec36cd4b`, secret),
      'dbcd6bb8ca677344592842a52b4fca9bec36cd4b',
    );
  });

  it('hashes the URL as sent, without the &hash= part', () => {
    const base = 'https://example.test/cb?a=1&b=2';
    assert.equal(bitlabsHash(`${base}&hash=deadbeef`, 'k'), hmacSha1Hex('k', base));
  });

  it('returns null when the callback carries no hash', () => {
    assert.equal(bitlabsHash('https://example.test/cb?a=1', 'k'), null);
  });

  it('reads decimal amounts into integer cents', () => {
    assert.equal(toCents('0.50'), 50);
    assert.equal(toCents('12'), 1200);
    assert.equal(toCents('-0.25'), -25);
    assert.equal(toCents('0'), 0);
    assert.equal(toCents('abc'), null);
    assert.equal(toCents(''), null);
  });

  it('classifies states and activities', () => {
    assert.equal(classifyCallback({ activity: 'COMPLETE', state: '' }), 'complete');
    assert.equal(classifyCallback({ activity: 'RECONCILIATION', state: '' }), 'reconcile');
    assert.equal(classifyCallback({ activity: '', state: 'RECONCILED' }), 'reconcile');
    assert.equal(classifyCallback({ activity: '', state: 'PENDING' }), 'pending');
    assert.equal(classifyCallback({ activity: '', state: 'COMPLETED' }), 'complete');
    assert.equal(classifyCallback({ activity: 'SCREENOUT', state: '' }), 'ignored');
    assert.equal(classifyCallback({ activity: 'START_BONUS', state: '' }), 'ignored');
  });
});

describe('BitLabs postback endpoint', () => {
  let ctx; let userId;

  before(async () => {
    ctx = await makeApp({ BITLABS_SECRET: SECRET, BITLABS_ENABLED: 'true' });
    const user = await ctx.register('bitlabs@test.local');
    userId = user.body.user.id;
  });

  const send = (query) => ctx.request(sign(query).replace('http://test.local', ''), { method: 'GET' });

  it('refuses to run when no secret is configured', async () => {
    const unset = await makeApp({ BITLABS_ENABLED: 'true' });
    const u = await unset.register('nosecret@test.local');
    const base = `http://test.local${PATH}?uid=${u.body.user.id}&tx=t1&val=0.10&type=COMPLETE`;
    const res = await unset.request(`${base}&hash=${hmacSha1Hex('whatever', base)}`.replace('http://test.local', ''), { method: 'GET' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(await getBalance(unset.db, u.body.user.id), 0);
  });

  it('stays disabled by default even with the secret configured', async () => {
    const gated = await makeApp({ BITLABS_SECRET: SECRET });
    const u = await gated.register('gated@test.local');
    const base = `http://test.local${PATH}?uid=${u.body.user.id}&tx=g1&val=0.10&type=COMPLETE`;
    const res = await gated.request(`${base}&hash=${hmacSha1Hex(SECRET, base)}`.replace('http://test.local', ''), { method: 'GET' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'PROVIDER_DISABLED');
    assert.equal(await getBalance(gated.db, u.body.user.id), 0);
    const revenue = await gated.db.all('SELECT * FROM provider_revenue');
    assert.equal(revenue.length, 0);
  });

  it('rejects a forged hash and flags it', async () => {
    const res = await ctx.request(`${PATH}?uid=${userId}&tx=forged-1&val=0.10&type=COMPLETE&hash=deadbeef`, { method: 'GET' });
    assert.equal(res.status, 401);
    assert.equal(await getBalance(ctx.db, userId), 0);
    const flags = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'bitlabs_bad_signature'");
    assert.ok(flags.length >= 1);
    assert.equal(flags[0].severity, 'high');
  });

  it('credits a verified completion once', async () => {
    const res = await send({ uid: userId, tx: 'o-1001', val: '0.50', raw: '0.80', offer_id: '4321', type: 'COMPLETE' });
    assert.equal(res.status, 200);
    assert.equal(res.body.credited, true);
    assert.equal(res.body.amountCents, 50);
    assert.equal(await getBalance(ctx.db, userId), 50);
    const revenue = await ctx.db.get("SELECT * FROM provider_revenue WHERE provider = 'bitlabs' AND event_id = 'o-1001'");
    assert.equal(revenue.gross_cents, 80);
    assert.equal(revenue.status, 'confirmed');
    const entry = await ctx.db.get("SELECT * FROM ledger_entries WHERE idempotency_key = 'bitlabs:o-1001'");
    assert.equal(entry.kind, 'offer_reward');
  });

  it('never credits the same transaction twice, even when replayed byte for byte', async () => {
    const url = sign({ uid: userId, tx: 'o-1001', val: '0.50', raw: '0.80', offer_id: '4321', type: 'COMPLETE' });
    const res = await ctx.request(url.replace('http://test.local', ''), { method: 'GET' });
    assert.equal(res.status, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal(res.body.credited, false);
    assert.equal(await getBalance(ctx.db, userId), 50);
    const rows = await ctx.db.all("SELECT * FROM provider_revenue WHERE event_id = 'o-1001'");
    assert.equal(rows.length, 1);
  });

  it('reverses a credited reward on reconciliation', async () => {
    const res = await send({ uid: userId, tx: 'o-1001', val: '0.50', raw: '0.80', type: 'RECONCILIATION' });
    assert.equal(res.status, 200);
    assert.equal(res.body.reversed, true);
    assert.equal(await getBalance(ctx.db, userId), 0);
    const revenue = await ctx.db.get("SELECT * FROM provider_revenue WHERE event_id = 'o-1001'");
    assert.equal(revenue.status, 'reversed');
  });

  it('never reverses the same reward twice', async () => {
    const res = await send({ uid: userId, tx: 'o-1001', val: '0.50', raw: '0.80', type: 'RECONCILIATION' });
    assert.equal(res.status, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal(res.body.reversed, false);
    assert.equal(await getBalance(ctx.db, userId), 0);
  });

  it('links a non-stateful reconciliation back through ref', async () => {
    await send({ uid: userId, tx: 'o-2002', val: '1.20', raw: '2.00', offer_id: '999', type: 'COMPLETE' });
    assert.equal(await getBalance(ctx.db, userId), 120);
    // Stateful callbacks off: the reconciliation arrives with its own tx ("or...")
    // and points at the original with ref.
    const res = await send({ uid: userId, tx: 'or-2002', val: '0', raw: '0', ref: 'o-2002', type: 'RECONCILIATION' });
    assert.equal(res.status, 200);
    assert.equal(res.body.reversed, true);
    assert.equal(res.body.refTx, 'o-2002');
    assert.equal(await getBalance(ctx.db, userId), 0);
  });

  it('records a reconciliation for an unknown transaction without moving money', async () => {
    const res = await send({ uid: userId, tx: 'or-9999', val: '0', raw: '0', ref: 'o-9999', type: 'RECONCILIATION' });
    assert.equal(res.status, 200);
    assert.equal(res.body.reversed, false);
    assert.equal(await getBalance(ctx.db, userId), 0);
  });

  it('holds a pending reward out of the spendable balance until it completes', async () => {
    const held = await send({ uid: userId, tx: 'o-3003', val: '0.75', raw: '1.10', offer_id: '77', offer_state: 'PENDING' });
    assert.equal(held.status, 200);
    assert.equal(held.body.pending, true);
    let balances = await computeBalances(ctx.db, userId);
    assert.equal(balances.pendingCents, 75);
    assert.equal(balances.availableCents, 0);
    assert.equal(await getBalance(ctx.db, userId), 0);

    const done = await send({ uid: userId, tx: 'o-3003', val: '0.75', raw: '1.10', offer_id: '77', offer_state: 'COMPLETED' });
    assert.equal(done.body.credited, true);
    assert.equal(done.body.path, 'pending_release');
    balances = await computeBalances(ctx.db, userId);
    assert.equal(balances.pendingCents, 0);
    assert.equal(balances.availableCents, 75);
    assert.equal(balances.balanced, true);
  });

  it('drops a pending reward when the provider reconciles it', async () => {
    await send({ uid: userId, tx: 'o-4004', val: '0.40', raw: '0.60', offer_id: '78', offer_state: 'PENDING' });
    let balances = await computeBalances(ctx.db, userId);
    assert.equal(balances.pendingCents, 40);
    const res = await send({ uid: userId, tx: 'o-4004', val: '0', raw: '0', offer_state: 'RECONCILED' });
    assert.equal(res.body.reversed, true);
    balances = await computeBalances(ctx.db, userId);
    assert.equal(balances.pendingCents, 0);
    assert.equal(balances.balanced, true);
  });

  it('ignores a screenout without touching money', async () => {
    const before = await getBalance(ctx.db, userId);
    const res = await send({ uid: userId, tx: 's-5005', val: '0.30', raw: '0', type: 'SCREENOUT' });
    assert.equal(res.status, 200);
    assert.equal(res.body.ignored, true);
    assert.equal(await getBalance(ctx.db, userId), before);
    const entry = await ctx.db.get("SELECT * FROM ledger_entries WHERE idempotency_key LIKE 'bitlabs:s-5005%'");
    assert.equal(entry, undefined);
  });

  it('accepts a $0 rewarded completion without crediting anything', async () => {
    const res = await send({ uid: userId, tx: 'o-6006', val: '0', raw: '0', offer_id: '55', type: 'COMPLETE' });
    assert.equal(res.status, 200);
    assert.equal(res.body.credited, false);
    const revenue = await ctx.db.get("SELECT * FROM provider_revenue WHERE event_id = 'o-6006'");
    assert.equal(revenue.gross_cents, 0);
    assert.equal(revenue.status, 'confirmed');
  });

  it('rejects an amount above the per-event ceiling and flags it', async () => {
    const res = await send({ uid: userId, tx: 'o-7007', val: '500.00', raw: '600.00', type: 'COMPLETE' });
    assert.equal(res.status, 400);
    const flags = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'bitlabs_amount_out_of_range'");
    assert.ok(flags.length >= 1);
  });

  it('rejects a callback for an unknown user', async () => {
    const res = await send({ uid: 'usr_does_not_exist', tx: 'o-8008', val: '0.10', raw: '0.20', type: 'COMPLETE' });
    assert.equal(res.status, 404);
  });

  it('keeps the four buckets equal to the raw ledger sum', async () => {
    const balances = await computeBalances(ctx.db, userId);
    assert.equal(balances.balanced, true);
  });
});

describe('BitLabs replay table', () => {
  it('marks a repeated hash of the same event as a duplicate delivery', async () => {
    const ctx = await makeApp({});
    await recordProviderCallbackHash(ctx.db, { provider: 'bitlabs', hash: 'h1', eventKey: 'tx:complete', seenAt: 'now' });
    const again = await recordProviderCallbackHash(ctx.db, { provider: 'bitlabs', hash: 'h1', eventKey: 'tx:complete', seenAt: 'now' });
    assert.equal(again.fresh, false);
    assert.equal(again.sameEvent, true);
  });

  it('flags the same hash reused for a different event', async () => {
    const ctx = await makeApp({});
    await recordProviderCallbackHash(ctx.db, { provider: 'bitlabs', hash: 'h2', eventKey: 'tx:complete', seenAt: 'now' });
    const other = await recordProviderCallbackHash(ctx.db, { provider: 'bitlabs', hash: 'h2', eventKey: 'tx:reconcile', seenAt: 'now' });
    assert.equal(other.fresh, false);
    assert.equal(other.sameEvent, false);
  });
});

describe('BitLabs reconciliation report', () => {
  it('is admin-only and reports revenue against credited rewards', async () => {
    const ctx = await makeApp({ BITLABS_SECRET: SECRET, BITLABS_ENABLED: 'true' });
    const user = await ctx.register('recon@test.local');
    const base = `http://test.local${PATH}?uid=${user.body.user.id}&tx=o-9009&val=0.50&raw=1.00&type=COMPLETE`;
    await ctx.request(`${base}&hash=${hmacSha1Hex(SECRET, base)}`.replace('http://test.local', ''), { method: 'GET' });

    const anonymous = await ctx.request('/api/admin/providers/bitlabs/reconciliation');
    assert.equal(anonymous.status, 401);

    const admin = await ctx.makeAdmin();
    const res = await ctx.request('/api/admin/providers/bitlabs/reconciliation', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.revenue.confirmedCents, 100);
    assert.equal(res.body.userRewards.creditedCents, 50);
    assert.equal(res.body.margin.available, true);
    assert.equal(res.body.margin.grossMarginCents, 50);
    assert.equal(res.body.discrepancies.creditedWithoutRevenue.length, 0);
  });

  it('flags a credit that has no recorded provider revenue', async () => {
    const ctx = await makeApp({ BITLABS_SECRET: SECRET, BITLABS_ENABLED: 'true' });
    const user = await ctx.register('orphan@test.local');
    await postLedgerEntry(ctx.db, {
      userId: user.body.user.id, kind: 'offer_reward', amountCents: 30,
      refType: 'bitlabs_transaction', refId: 'o-orphan',
      idempotencyKey: 'bitlabs:o-orphan', createdBy: 'provider:bitlabs',
    });
    const admin = await ctx.makeAdmin();
    const res = await ctx.request('/api/admin/providers/bitlabs/reconciliation', { token: admin.token });
    assert.equal(res.body.discrepancies.creditedWithoutRevenue.length, 1);
    assert.equal(res.body.discrepancies.creditedWithoutRevenue[0].tx, 'o-orphan');
  });
});
