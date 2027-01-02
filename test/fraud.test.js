import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, ip } from './helpers.js';

describe('fraud prevention and activity monitoring', () => {
  it('rate-limits repeated failed logins', async () => {
    const ctx = await makeApp({ MAX_LOGIN_ATTEMPTS: '3' });
    await ctx.register('target@test.local');
    let last;
    for (let i = 0; i < 5; i += 1) {
      last = await ctx.request('/api/auth/login', {
        method: 'POST', headers: ip('10.0.0.9'),
        body: { email: 'target@test.local', password: 'WrongPassword1' },
      });
    }
    assert.equal(last.status, 429);
    assert.equal(last.body.error.code, 'RATE_LIMITED');
    const flags = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'login_rate_limited'");
    assert.ok(flags.length >= 1);
  });

  it('rate-limits sign-ups from one network', async () => {
    const ctx = await makeApp();
    let last;
    for (let i = 0; i < 12; i += 1) {
      last = await ctx.register(`farm${i}@test.local`, { ip: undefined });
      last = await ctx.request('/api/auth/register', {
        method: 'POST', headers: ip('10.0.0.66'),
        body: {
          email: `farm${i}@test.local`, password: 'TestPassword123', displayName: `Farm ${i}`,
          acceptedPolicies: ['terms', 'privacy'],
        },
      });
    }
    assert.equal(last.status, 429);
  });

  it('flags several accounts from the same IP and raises the risk score', async () => {
    const ctx = await makeApp({ DUPLICATE_SIGNUP_THRESHOLD: '2' });
    await ctx.request('/api/auth/register', {
      method: 'POST', headers: ip('10.0.0.42'),
      body: {
        email: 'dup1@test.local', password: 'TestPassword123', displayName: 'Dup One',
        acceptedPolicies: ['terms', 'privacy'],
      },
    });
    await ctx.request('/api/auth/register', {
      method: 'POST', headers: ip('10.0.0.42'),
      body: {
        email: 'dup2@test.local', password: 'TestPassword123', displayName: 'Dup Two',
        acceptedPolicies: ['terms', 'privacy'],
      },
    });
    const flags = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'duplicate_signup_ip'");
    assert.ok(flags.length >= 1);
    assert.equal(flags[0].severity, 'high');
    const row = await ctx.db.get('SELECT risk_score FROM users WHERE email = ?', ['dup2@test.local']);
    assert.ok(Number(row.risk_score) >= 40);
  });

  it('records a signup activity entry for every account', async () => {
    const ctx = await makeApp();
    await ctx.register('logged@test.local');
    const rows = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'signup'");
    assert.equal(rows.length, 1);
  });

  it('flags when a user hits the daily earning cap', async () => {
    const ctx = await makeApp({ DAILY_EARNING_CAP_CENTS: '4' });
    const user = await ctx.register('capflag@test.local', { country: 'Egypt' });
    await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token: user.body.token, headers: { 'idempotency-key': 'cap-flag-1' },
    });
    const flags = await ctx.db.all("SELECT * FROM activity_log WHERE kind = 'daily_cap_reached'");
    assert.ok(flags.length >= 1);
  });
});
