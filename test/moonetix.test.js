import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, ip } from './helpers.js';
import {
  moonetixSignature, moonetixLinkHash, moonetixWallUrl, moonetixToCents, moonetixStatus,
  moonetixPostbackAdapter,
} from '../src/providers/moonetix-postback.js';
import { adapterFor } from '../src/providers/registry.js';

const SECRET = 'test-moonetix-postback-key';
const SALT = 'test-moonetix-link-salt';

function signedUrl(params, secret = SECRET) {
  const q = new URLSearchParams();
  q.set('user', params.user);
  q.set('tx', params.tx);
  q.set('reward', params.reward);
  q.set('status', params.status);
  if (params.payout !== undefined) q.set('payout', params.payout);
  if (params.event !== undefined) q.set('event', params.event);
  if (params.offer_id !== undefined) q.set('offer_id', params.offer_id);
  if (params.offer_name !== undefined) q.set('offer_name', params.offer_name);
  q.set('hash', moonetixSignature({
    tx: params.tx, userId: params.user, reward: params.reward, status: params.status,
  }, secret));
  return `/api/providers/moonetix/postback?${q.toString()}`;
}

describe('moonetix adapter', () => {
  test('matches the signature example published in the Moonetix docs', () => {
    // docs.moonetix.com/postbacks: key example_key, tx_123, user_123, 150, 1
    assert.equal(
      moonetixSignature({ tx: 'tx_123', userId: 'user_123', reward: '150', status: '1' }, 'example_key'),
      '475d8e85d0ef5cec0edf67e83335859733e04b9d32e6308d21b1b9fdba1251fd',
    );
  });

  test('matches the offerwall link hash example published in the Moonetix docs', () => {
    assert.equal(
      moonetixLinkHash('user_123', 'example_salt'),
      '2d8a4aba4f793f1832feaa2be9a4324aaab93ce4c32945a31950026b707af6ee',
    );
    const url = moonetixWallUrl({ appId: 'app1', userId: 'user_123', salt: 'example_salt' });
    assert.equal(
      url,
      'https://wall.moonetix.com/app1?user_id=user_123&hash=2d8a4aba4f793f1832feaa2be9a4324aaab93ce4c32945a31950026b707af6ee',
    );
    assert.equal(moonetixWallUrl({ appId: '', userId: 'u', salt: SALT }), null);
  });

  test('the reward is hashed as it arrives, so 150 and 150.00 are different', () => {
    const a = moonetixSignature({ tx: 't', userId: 'u', reward: '150', status: '1' }, SECRET);
    const b = moonetixSignature({ tx: 't', userId: 'u', reward: '150.00', status: '1' }, SECRET);
    assert.notEqual(a, b);
  });

  test('status is a number: 1 credited, 2 reversed, anything else unknown', () => {
    assert.equal(moonetixStatus('1'), 'credited');
    assert.equal(moonetixStatus(2), 'reversed');
    assert.equal(moonetixStatus('3'), 'unknown');
    assert.equal(moonetixStatus(''), 'unknown');
  });

  test('reward decimals become integer cents', () => {
    assert.equal(moonetixToCents('150'), 15000);
    assert.equal(moonetixToCents('2.5'), 250);
    assert.equal(moonetixToCents('0.2357'), 24);
    assert.equal(moonetixToCents('-1'), null);
    assert.equal(moonetixToCents('abc'), null);
  });

  test('the adapter is registered and starts disabled', () => {
    assert.equal(adapterFor('moonetix')?.key, 'moonetix');
    assert.equal(moonetixPostbackAdapter.isEnabled({}), false);
    assert.equal(moonetixPostbackAdapter.isEnabled({ moonetix: { enabled: true } }), false);
    assert.equal(moonetixPostbackAdapter.verify({ config: { moonetix: {} }, query: {} }).reason,
      'PROVIDER_NOT_CONFIGURED');
    assert.equal(moonetixPostbackAdapter.verify({ config: { moonetix: { enabled: false, secret: 's' } }, query: {} }).reason,
      'PROVIDER_DISABLED');
  });
});

describe('moonetix postbacks', () => {
  let ctx;
  let user;
  let token;

  before(async () => {
    ctx = await makeApp({
      MOONETIX_ENABLED: 'true',
      MOONETIX_POSTBACK_KEY: SECRET,
      MOONETIX_LINK_SALT: SALT,
      MOONETIX_APP_ID: 'app-test',
    });
    const reg = await ctx.register('moonetix@test.local');
    user = reg.body.user;
    token = reg.body.token;
  });

  const wallet = async () => (await ctx.request('/api/wallet', { token })).body.wallet.balances;

  test('is off by default and moves no money', async () => {
    const off = await makeApp();
    const res = await off.request(signedUrl({ user: 'usr_x', tx: 'tx_1', reward: '1', status: '1' }));
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'PROVIDER_DISABLED');
  });

  test('rejects a wrong signature without touching balances', async () => {
    const before = await wallet();
    const res = await ctx.request(signedUrl({ user: user.id, tx: 'tx-bad', reward: '1', status: '1' }, 'wrong-key'));
    assert.equal(res.status, 401);
    assert.deepEqual(await wallet(), before);
  });

  test('rejects a missing signature', async () => {
    const res = await ctx.request(`/api/providers/moonetix/postback?user=${user.id}&tx=tx-nosig&reward=1&status=1`);
    assert.equal(res.status, 401);
  });

  test('rejects a tampered reward: the signature covers it', async () => {
    const url = signedUrl({ user: user.id, tx: 'tx-tamper', reward: '1', status: '1' });
    const tampered = url.replace('reward=1', 'reward=100');
    const res = await ctx.request(tampered);
    assert.equal(res.status, 401);
  });

  test('rejects missing fields, an unknown status and a negative reward', async () => {
    assert.equal((await ctx.request(signedUrl({ user: user.id, tx: '', reward: '1', status: '1' }))).status, 400);
    assert.equal((await ctx.request(signedUrl({ user: user.id, tx: 'tx-s3', reward: '1', status: '3' }))).status, 400);
    assert.equal((await ctx.request(signedUrl({ user: user.id, tx: 'tx-neg', reward: '-1', status: '1' }))).status, 400);
  });

  test('credits a transaction once and refuses a duplicate', async () => {
    const first = await ctx.request(signedUrl({ user: user.id, tx: 'tx-100', reward: '2.5', status: '1', payout: '0.9' }));
    assert.equal(first.status, 200);
    assert.equal(first.body.credited, true);
    assert.equal(first.body.amountCents, 250);
    assert.equal((await wallet()).availableCents, 250);

    const again = await ctx.request(signedUrl({ user: user.id, tx: 'tx-100', reward: '2.5', status: '1' }));
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal((await wallet()).availableCents, 250);
  });

  test('a reversal takes the same reward back, once', async () => {
    const rev = await ctx.request(signedUrl({ user: user.id, tx: 'tx-100', reward: '2.5', status: '2' }));
    assert.equal(rev.status, 200);
    assert.equal(rev.body.reversed, true);
    assert.equal((await wallet()).availableCents, 0);

    const retry = await ctx.request(signedUrl({ user: user.id, tx: 'tx-100', reward: '2.5', status: '2' }));
    assert.equal(retry.status, 200);
    assert.equal(retry.body.duplicate, true);
    assert.equal((await wallet()).availableCents, 0);
  });

  test('a credit arriving after its reversal is ignored', async () => {
    const res = await ctx.request(signedUrl({ user: user.id, tx: 'tx-100', reward: '2.5', status: '1' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.credited, false);
    assert.equal((await wallet()).availableCents, 0);
  });

  test('a reversal for a transaction we never credited moves nothing', async () => {
    const before = await wallet();
    const res = await ctx.request(signedUrl({ user: user.id, tx: 'tx-never', reward: '5', status: '2' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.reversed, false);
    assert.equal(res.body.reason, 'NO_CREDIT_TO_REVERSE');
    assert.deepEqual(await wallet(), before);
  });

  test('a retry of the same credit is idempotent at the storage layer too', async () => {
    const a = await ctx.request(signedUrl({ user: user.id, tx: 'tx-retry', reward: '1', status: '1' }));
    const b = await ctx.request(signedUrl({ user: user.id, tx: 'tx-retry', reward: '1', status: '1' }));
    const c = await ctx.request(signedUrl({ user: user.id, tx: 'tx-retry', reward: '1', status: '1' }));
    assert.equal(a.body.credited, true);
    assert.equal(b.body.duplicate, true);
    assert.equal(c.body.duplicate, true);
    const rows = await ctx.db.all("SELECT COUNT(*) AS n FROM ledger_entries WHERE idempotency_key = 'moonetix:tx-retry:credited'");
    assert.equal(Number(rows[0].n), 1);
  });

  test('a test postback never moves money', async () => {
    const before = await wallet();
    const res = await ctx.request(signedUrl({ user: user.id, tx: 'test_abc123', reward: '5', status: '1', offer_id: '0' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.test, true);
    assert.equal(res.body.credited, false);
    assert.deepEqual(await wallet(), before);
  });

  test('an unknown user and a suspended user are refused', async () => {
    const unknown = await ctx.request(signedUrl({ user: 'usr_does_not_exist', tx: 'tx-unknown', reward: '1', status: '1' }));
    assert.equal(unknown.status, 404);

    const reg = await ctx.register('moonetix-suspended@test.local');
    await ctx.db.run("UPDATE users SET status = 'suspended' WHERE id = ?", [reg.body.user.id]);
    const suspended = await ctx.request(signedUrl({ user: reg.body.user.id, tx: 'tx-susp', reward: '1', status: '1' }));
    assert.equal(suspended.status, 403);
  });

  test('a reward above the cap is refused before any ledger movement', async () => {
    const before = await wallet();
    const res = await ctx.request(signedUrl({ user: user.id, tx: 'tx-huge', reward: '100000', status: '1' }));
    assert.equal(res.status, 400);
    assert.deepEqual(await wallet(), before);
  });

  test('the address allowlist is a second layer on top of the hash', async () => {
    const guarded = await makeApp({
      MOONETIX_ENABLED: 'true',
      MOONETIX_POSTBACK_KEY: SECRET,
      MOONETIX_ENFORCE_IP_ALLOWLIST: 'true',
    });
    const reg = await guarded.register('moonetix-ip@test.local');
    const denied = await guarded.request(
      signedUrl({ user: reg.body.user.id, tx: 'tx-ip', reward: '1', status: '1' }),
      { headers: ip('203.0.113.9') },
    );
    assert.equal(denied.status, 403);

    const allowed = await guarded.request(
      signedUrl({ user: reg.body.user.id, tx: 'tx-ip', reward: '1', status: '1' }),
      { headers: ip('187.124.177.111') },
    );
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.credited, true);
  });

  test('the provider is listed as not active for users', async () => {
    const res = await ctx.request('/api/providers');
    const row = (res.body.providers || []).find((p) => p.key === 'moonetix');
    assert.ok(row, 'moonetix must be listed');
    assert.equal(row.live, false);
    assert.equal(row.status, 'ready');
  });
});
