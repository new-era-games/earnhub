import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { loadConfig } from '../src/config.js';
import { POLICY_DOCS } from '../src/content/policies.js';

/**
 * The incident switch and the words that depend on it.
 *
 * A runbook is only real if the mechanism it names exists and refuses safely,
 * and a published policy is only honest while the switch it describes is in the
 * state it describes. Both are asserted here.
 */

test('maintenance mode refuses every API route and writes nothing', async () => {
  const ctx = await makeApp({ MAINTENANCE_MODE: 'true' });
  const before = await ctx.db.get('SELECT COUNT(*) AS n FROM users');
  const login = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'nobody@test.local', password: 'whatever123' },
  });
  assert.equal(login.status, 503);
  assert.equal(login.body.error.code, 'MAINTENANCE');
  const register = await ctx.request('/api/auth/register', {
    method: 'POST', body: { email: 'paused@test.local', password: 'TestPassword123', displayName: 'Paused' },
  });
  assert.equal(register.status, 503);
  const after = await ctx.db.get('SELECT COUNT(*) AS n FROM users');
  assert.equal(Number(after.n), Number(before.n), 'no account was created while paused');
});

test('health still answers while paused, and says why', async () => {
  const ctx = await makeApp({ MAINTENANCE_MODE: 'true' });
  const res = await ctx.request('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.maintenance, true);
});

test('health says nothing extra while running normally', async () => {
  const ctx = await makeApp();
  const res = await ctx.request('/api/health');
  assert.equal(res.body.maintenance, undefined, 'no flag leaks when the platform is open');
});

test('the published withdrawal wording matches the switch it describes', () => {
  // The default deployment has withdrawals closed and the terms say so in the
  // present tense. Flipping the default without republishing the policy would
  // make the published text false, so this fails the moment the two drift.
  const fresh = loadConfig({});
  assert.equal(fresh.withdrawalsEnabled, false, 'the default deployment still refuses withdrawals');
  const terms = POLICY_DOCS.find((d) => d.key === 'terms');
  const rewards = POLICY_DOCS.find((d) => d.key === 'rewards');
  const text = JSON.stringify([terms, rewards]);
  assert.match(text, /Withdrawals are not open today/,
    'terms still describe withdrawals as closed, which matches the default switch');
});
