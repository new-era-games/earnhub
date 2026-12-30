import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, getPendingBalance } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';
import { hmacHex } from '../src/core/ids.js';

describe('provider callbacks: signed, replay-safe, never simulated', () => {
  let ctx; let user;
  const secret = 'ads-secret-for-tests';

  before(async () => {
    ctx = await makeApp({ PROVIDER_ADS_SECRET: secret });
    user = await ctx.register('viewer@test.local');
  });

  const signed = (body, sig = null) => ({
    'x-earnhub-signature': sig ?? hmacHex(secret, body),
  });

  it('refuses a callback for a provider with no configured secret', async () => {
    const body = JSON.stringify({ event_id: 's1', user_id: user.body.user.id, amount_cents: 5 });
    const res = await ctx.request('/api/providers/surveys/callback', {
      method: 'POST', body, raw: true, headers: signed(body, 'whatever'),
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'PROVIDER_NOT_CONFIGURED');
  });

  it('rejects a callback with an invalid signature', async () => {
    const body = JSON.stringify({ event_id: 's2', user_id: user.body.user.id, amount_cents: 5 });
    const res = await ctx.request('/api/providers/ads/callback', {
      method: 'POST', body, raw: true, headers: signed(body, 'deadbeef'),
    });
    assert.equal(res.status, 401);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 0);
  });

  it('logs a bad signature as a high-severity flag', async () => {
    const rows = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'provider_bad_signature'");
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].severity, 'high');
  });

  it('credits a validly signed callback', async () => {
    const body = JSON.stringify({ event_id: 'evt-1', user_id: user.body.user.id, amount_cents: 15 });
    const res = await ctx.request('/api/providers/ads/callback', {
      method: 'POST', body, raw: true, headers: signed(body),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.credited, true);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 15);
  });

  it('never credits the same provider event twice', async () => {
    const body = JSON.stringify({ event_id: 'evt-1', user_id: user.body.user.id, amount_cents: 15 });
    const res = await ctx.request('/api/providers/ads/callback', {
      method: 'POST', body, raw: true, headers: signed(body),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.duplicate, true);
    assert.equal(res.body.credited, false);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 15);
  });

  it('rejects a non-integer amount', async () => {
    const body = JSON.stringify({ event_id: 'evt-2', user_id: user.body.user.id, amount_cents: 2.5 });
    const res = await ctx.request('/api/providers/ads/callback', {
      method: 'POST', body, raw: true, headers: signed(body),
    });
    assert.equal(res.status, 400);
  });

  it('rejects an amount above the per-event ceiling', async () => {
    const body = JSON.stringify({ event_id: 'evt-3', user_id: user.body.user.id, amount_cents: 500000 });
    const res = await ctx.request('/api/providers/ads/callback', {
      method: 'POST', body, raw: true, headers: signed(body),
    });
    assert.equal(res.status, 400);
    assert.equal(await getPendingBalance(ctx.db, user.body.user.id), 15);
  });

  it('rejects an unknown user', async () => {
    const body = JSON.stringify({ event_id: 'evt-4', user_id: 'usr_missing', amount_cents: 5 });
    const res = await ctx.request('/api/providers/ads/callback', {
      method: 'POST', body, raw: true, headers: signed(body),
    });
    assert.equal(res.status, 404);
  });

  it('rejects an unknown provider', async () => {
    const body = JSON.stringify({ event_id: 'evt-5', user_id: user.body.user.id, amount_cents: 5 });
    const res = await ctx.request('/api/providers/nope/callback', {
      method: 'POST', body, raw: true, headers: signed(body),
    });
    assert.equal(res.status, 404);
  });

  it('records every accepted event with a valid signature flag', async () => {
    const rows = await ctx.db.all('SELECT * FROM provider_events ORDER BY received_at DESC');
    assert.ok(rows.length >= 1);
    assert.equal(Number(rows[0].signature_valid), 1);
  });
});
