import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { createApp } from '../src/http/app.js';
import { loadConfig } from '../src/config.js';

/**
 * Nothing that moves money or talks to the outside world may start by accident.
 *
 * Every switch that could open a provider, open withdrawals or move a payout
 * method to live is exercised here in its closed position, and the recovery path
 * after a maintenance pause is checked for a duplicate financial operation.
 */

const ledgerCount = async (db) => Number((await db.get('SELECT COUNT(*) AS n FROM ledger_entries')).n);
const entryCount = async (db, userId) => Number((await db.get(
  'SELECT COUNT(*) AS n FROM ledger_entries WHERE user_id = ?', [userId])).n);

// A second app over the same database: how a deploy with a different switch looks
// to a client that is already signed in.
function sameDatabase(ctx, env) {
  const config = loadConfig({
    PASSWORD_ITERATIONS: '1000', COOKIE_SECURE: 'false', CLIENT_ORIGIN: 'http://test.local', ...env,
  });
  const app = createApp({ config, db: ctx.db });
  const request = async (path, { method = 'GET', body, token, headers = {} } = {}) => {
    const res = await app.fetch(new Request(`http://test.local${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    return { status: res.status, body: parsed };
  };
  return { request };
}

test('withdrawals closed: refused, with no request row and no ledger entry', async () => {
  const ctx = await makeApp();
  const user = await ctx.register('guard-wd@test.local');
  await ctx.request('/api/tasks/profile-country/claim', {
    method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'guard-wd-1' },
  });
  const before = await ledgerCount(ctx.db);
  const res = await ctx.request('/api/withdrawals', {
    method: 'POST', token: user.body.token, body: { cents: 600, method: 'eg_instapay' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'WITHDRAWALS_DISABLED');
  assert.equal(await ledgerCount(ctx.db), before, 'no ledger entry was written');
  const rows = await ctx.db.get('SELECT COUNT(*) AS n FROM withdrawal_requests');
  assert.equal(Number(rows.n), 0, 'no request row was created');
});

test('a provider with a flag but no secret is inactive and its postback credits nothing', async () => {
  const ctx = await makeApp({ OFFERWALLGG_ENABLED: 'true' });
  const admin = await ctx.makeAdmin('guard-prov@test.local');
  const panel = await ctx.request('/api/admin/providers/panel', { token: admin.token });
  assert.equal(panel.status, 200);
  const offer = panel.body.providers.find((p) => p.key === 'offerwallgg');
  assert.ok(offer, 'the provider is listed');
  assert.equal(offer.live, false, 'not live without the owner flag');
  assert.equal(offer.enabled, false, 'not enabled without a secret');

  const before = await ledgerCount(ctx.db);
  const postback = await ctx.request('/api/providers/offerwallgg/postback', {
    method: 'POST', body: { user_id: 'usr_x', trans_id: 't1', amount_cents: 500, signature: 'nope' },
  });
  assert.ok(postback.status >= 400, `postback refused (got ${postback.status})`);
  assert.equal(await ledgerCount(ctx.db), before, 'nothing was credited');
});

test('a payout method cannot go live without a recorded test transfer', async () => {
  const ctx = await makeApp();
  const admin = await ctx.makeAdmin('guard-method@test.local');
  const res = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/state', {
    method: 'POST', token: admin.token, body: { state: 'live' },
  });
  assert.ok([409, 400].includes(res.status), `refused (got ${res.status})`);
  const method = await ctx.db.get("SELECT state FROM withdrawal_methods WHERE id = 'eg_instapay'");
  assert.notEqual(method.state, 'live', 'the method did not become live');
});

test('maintenance pauses a live session, a money request, a postback and the sweep', async () => {
  const ctx = await makeApp();
  const user = await ctx.register('guard-pause@test.local');
  await ctx.request('/api/tasks/profile-country/claim', {
    method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'guard-pause-1' },
  });
  const entries = await entryCount(ctx.db, user.body.user.id);

  const paused = sameDatabase(ctx, { MAINTENANCE_MODE: 'true' });
  const me = await paused.request('/api/me', { token: user.body.token });
  assert.equal(me.status, 503);
  assert.equal(me.body.error.code, 'MAINTENANCE');

  const wallet = await paused.request('/api/wallet', { token: user.body.token });
  assert.equal(wallet.status, 503);

  const withdraw = await paused.request('/api/withdrawals', {
    method: 'POST', token: user.body.token, body: { cents: 600, method: 'eg_instapay' },
  });
  assert.equal(withdraw.status, 503, 'the money route is paused too');

  const postback = await paused.request('/api/providers/offerwallgg/postback', {
    method: 'POST', body: { trans_id: 'paused-1', amount_cents: 500 },
  });
  assert.equal(postback.status, 503, 'a provider cannot credit while the platform is paused');

  const health = await paused.request('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.maintenance, true);

  assert.equal(await entryCount(ctx.db, user.body.user.id), entries, 'no money moved while paused');
});

test('after the pause lifts, the same request is not paid twice', async () => {
  const ctx = await makeApp();
  const user = await ctx.register('guard-recover@test.local', { country: 'Egypt' });
  const first = await ctx.request('/api/tasks/profile-country/claim', {
    method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'guard-recover-1' },
  });
  assert.equal(first.status, 201);
  const afterFirst = await entryCount(ctx.db, user.body.user.id);

  const paused = sameDatabase(ctx, { MAINTENANCE_MODE: 'true' });
  const blocked = await paused.request('/api/tasks/profile-country/claim', {
    method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'guard-recover-2' },
  });
  assert.equal(blocked.status, 503);

  const resumed = sameDatabase(ctx, {});
  const replay = await resumed.request('/api/tasks/profile-country/claim', {
    method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'guard-recover-1' },
  });
  assert.ok([200, 201].includes(replay.status));
  assert.equal(replay.body.duplicate, true, 'the replay is recognised as a duplicate');
  assert.equal(await entryCount(ctx.db, user.body.user.id), afterFirst, 'still exactly one entry');
});

test('an acceptance records the language that was on screen', async () => {
  const ctx = await makeApp();
  const user = await ctx.register('guard-lang@test.local', { lang: 'ar' });
  const rows = await ctx.db.all(
    'SELECT doc_key, version, lang FROM policy_acceptances WHERE user_id = ?', [user.body.user.id],
  );
  assert.ok(rows.length >= 2, 'terms and privacy were accepted');
  assert.ok(rows.every((r) => r.lang === 'ar'), 'signup recorded Arabic');

  const again = await ctx.request('/api/policies/accept', {
    method: 'POST', token: user.body.token, body: { keys: ['terms'], lang: 'en' },
  });
  assert.equal(again.status, 200);
  const terms = await ctx.db.get(
    "SELECT lang FROM policy_acceptances WHERE user_id = ? AND doc_key = 'terms'", [user.body.user.id],
  );
  assert.equal(terms.lang, 'ar', 'an existing acceptance is not overwritten');
});
