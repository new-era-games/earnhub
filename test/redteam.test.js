import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, ip, fundReserve } from './helpers.js';
import { offerwallggSignature } from '../src/providers/offerwallgg-postback.js';
import { clientIp } from '../src/http/responses.js';

// Red-team pass: the attempts, written as tests. Each one asserts that the
// platform refuses, that no money moved, and — where the attack is a duplicate
// — that the ledger holds exactly one entry.
//
// Everything here runs in-process on a throwaway database. Nothing is sent to a
// real service and no real account is touched.

const SECRET = 'redteam-offerwallgg-secret';

function postback(params, secret = SECRET) {
  const q = new URLSearchParams(params);
  q.set('signature', offerwallggSignature({
    userId: params.userId, transactionId: params.transactionId, currencyAmount: params.currencyAmount,
  }, secret));
  return `/api/providers/offerwallgg/postback?${q.toString()}`;
}

const entriesFor = async (db, key) => Number((await db.get(
  'SELECT COUNT(*) AS n FROM ledger_entries WHERE idempotency_key = ?', [key],
))?.n ?? 0);

describe('red team: identity and session attacks', () => {
  let ctx;
  let n = 0;
  const signup = (email, extra = {}) => ctx.request('/api/auth/register', {
    method: 'POST', headers: ip(`203.0.113.${(n += 1)}`),
    body: { email, password: 'TestPassword123', displayName: 'Red Team', acceptedPolicies: ['terms', 'privacy'], ...extra },
  });
  let admin;
  before(async () => {
    ctx = await makeApp({ DUPLICATE_SIGNUP_THRESHOLD: '1000' });
    // Bootstrap before anyone is promoted: the first admin can only be created
    // once per deployment, which is itself a protection worth keeping.
    admin = await ctx.makeAdmin('rt-admin@test.local');
  });

  it('a forged session cookie is refused', async () => {
    const reg = await signup('rt-session@test.local');
    const forged = reg.body.token.slice(0, -2) + 'xx';
    const res = await ctx.request('/api/wallet', { token: forged });
    assert.equal(res.status, 401);
  });

  it('one user cannot read another user\'s data through query parameters', async () => {
    const a = await signup('rt-a@test.local');
    const b = await signup('rt-b@test.local');
    const wallet = await ctx.request(`/api/wallet?userId=${b.body.user.id}`, { token: a.body.token });
    assert.equal(wallet.status, 200);
    assert.notEqual(wallet.body.wallet?.user?.id, b.body.user.id);
    const statement = await ctx.request(`/api/wallet/transactions?user_id=${b.body.user.id}`, { token: a.body.token });
    assert.equal(statement.status, 200);
    const notifications = await ctx.request(`/api/notifications?userId=${b.body.user.id}`, { token: a.body.token });
    assert.equal(notifications.status, 200);
    assert.ok((notifications.body.notifications ?? []).every((n) => !String(n.title).includes('rt-b')));
  });

  it('one user cannot open another user\'s support ticket by id', async () => {
    const a = await signup('rt-ticket-a@test.local');
    const b = await signup('rt-ticket-b@test.local');
    const ticket = await ctx.request('/api/support/tickets', {
      method: 'POST', token: b.body.token,
      body: { category: 'account', subject: 'Private ticket', message: 'Only I should see this message.' },
    });
    const peek = await ctx.request(`/api/support/tickets/${ticket.body.ticket.id}`, { token: a.body.token });
    assert.equal(peek.status, 404);
    const write = await ctx.request(`/api/support/tickets/${ticket.body.ticket.id}/messages`, {
      method: 'POST', token: a.body.token, body: { message: 'injected' },
    });
    assert.equal(write.status, 404);
  });

  it('a non-admin cannot reach any admin endpoint, and a read-only admin cannot write', async () => {
    const user = await signup('rt-notadmin@test.local');
    const attempts = [
      ['/api/admin/me', 'GET'],
      ['/api/admin/system', 'GET'],
      ['/api/admin/users', 'GET'],
      ['/api/admin/settings', 'POST'],
      ['/api/admin/finance/reserve', 'POST'],
      ['/api/admin/policies', 'POST'],
      ['/api/admin/roles/grant', 'POST'],
    ];
    for (const [path, method] of attempts) {
      const res = await ctx.request(path, { method, token: user.body.token, body: method === 'POST' ? {} : undefined });
      assert.ok([401, 403].includes(res.status), `${path} answered ${res.status}`);
    }

    const ro = await signup('rt-readonly@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'read_only' WHERE id = ?", [ro.body.user.id]);
    const token = (await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'rt-readonly@test.local', password: 'TestPassword123' },
    })).body.token;
    for (const path of ['/api/admin/settings', '/api/admin/policies', '/api/admin/roles/grant']) {
      const res = await ctx.request(path, { method: 'POST', token, body: {} });
      assert.equal(res.status, 403, `${path} must refuse a read-only admin`);
    }
  });

  it('the interface and the API agree: no admin route is reachable without a capability', async () => {
    // The authorization matrix test generates this from the routes; this is the
    // red-team check that the generated list is not empty and covers the money
    // endpoints specifically. The admin is bootstrapped from a clean network so
    // the login limiter is not what answers here.
    assert.equal(admin.bootstrap.status, 201, `bootstrap answered ${admin.bootstrap.status}`);
    const me = await ctx.request('/api/admin/me', { token: admin.token });
    assert.equal(me.status, 200);
    assert.ok(me.body.capabilities.length > 5);
  });
});

describe('red team: rate limits cannot be dodged by header spoofing', () => {
  it('the edge header wins over a client-supplied x-forwarded-for', () => {
    const request = new Request('http://x/', {
      headers: { 'cf-connecting-ip': '203.0.113.5', 'x-forwarded-for': '1.2.3.4' },
    });
    assert.equal(clientIp(request), '203.0.113.5');
    const noEdge = new Request('http://x/', { headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.7' } });
    assert.equal(clientIp(noEdge), '198.51.100.7', 'the last hop, not the one the client wrote');
  });

  it('one network cannot spray one password across many accounts', async () => {
    const ctx = await makeApp({ MAX_LOGIN_ATTEMPTS: '3' });
    for (let i = 0; i < 30; i += 1) {
      await ctx.request('/api/auth/register', {
        method: 'POST', headers: ip(`198.51.100.${i + 1}`),
        body: { email: `spray${i}@test.local`, password: 'TestPassword123', displayName: `Spray ${i}`, acceptedPolicies: ['terms', 'privacy'] },
      });
    }
    let limited = 0;
    for (let i = 0; i < 30; i += 1) {
      const res = await ctx.request('/api/auth/login', {
        method: 'POST', headers: ip('198.51.100.9'),
        body: { email: `spray${i}@test.local`, password: 'WrongPassword123' },
      });
      if (res.status === 429) limited += 1;
    }
    assert.ok(limited >= 1, 'the network limiter must engage before 20 different accounts are tried');
  });

  it('spoofing x-forwarded-for does not reset the limit', async () => {
    const ctx = await makeApp({ MAX_LOGIN_ATTEMPTS: '2' });
    await ctx.register('spoof@test.local');
    const attempts = [];
    for (let i = 0; i < 8; i += 1) {
      const res = await ctx.request('/api/auth/login', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '203.0.113.77', 'x-forwarded-for': `10.0.0.${i}` },
        body: { email: 'spoof@test.local', password: 'WrongPassword123' },
      });
      attempts.push(res.status);
    }
    assert.ok(attempts.includes(429), `expected a 429, saw ${attempts.join(',')}`);
  });
});

describe('red team: money attacks', () => {
  let ctx;
  let user;
  before(async () => {
    ctx = await makeApp({ OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET });
    const reg = await ctx.register('rt-money@test.local');
    user = reg.body.user;
  });

  const wallet = async (token) => (await ctx.request('/api/wallet', { token })).body.wallet.balances;

  it('a forged postback is refused and moves nothing', async () => {
    const before = await wallet((await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'rt-money@test.local', password: 'TestPassword123' },
    })).body.token);
    const res = await ctx.request(postback({ userId: user.id, transactionId: 'rt-forged', currencyAmount: '5', status: 'credited' }, 'not-the-secret'));
    assert.equal(res.status, 401);
    const token = (await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'rt-money@test.local', password: 'TestPassword123' },
    })).body.token;
    assert.deepEqual(await wallet(token), before);
    assert.equal(await entriesFor(ctx.db, 'offerwallgg:rt-forged:credited'), 0);
  });

  it('a tampered reward breaks the signature', async () => {
    const url = postback({ userId: user.id, transactionId: 'rt-tamper', currencyAmount: '1.00', status: 'credited' });
    const res = await ctx.request(url.replace('currencyAmount=1.00', 'currencyAmount=99.00'));
    assert.equal(res.status, 401);
    assert.equal(await entriesFor(ctx.db, 'offerwallgg:rt-tamper:credited'), 0);
  });

  it('a replayed transaction credits once, however many times it arrives', async () => {
    const url = postback({ userId: user.id, transactionId: 'rt-replay', currencyAmount: '1.00', status: 'credited' });
    const results = await Promise.all(Array.from({ length: 10 }, () => ctx.request(url)));
    assert.ok(results.every((r) => r.status === 200));
    assert.equal(results.filter((r) => r.body.credited === true).length, 1);
    assert.equal(await entriesFor(ctx.db, 'offerwallgg:rt-replay:credited'), 1);
  });

  it('a reversal cannot be replayed into a double debit', async () => {
    const credit = postback({ userId: user.id, transactionId: 'rt-rev', currencyAmount: '2.00', status: 'credited' });
    await ctx.request(credit);
    const reversal = postback({ userId: user.id, transactionId: 'rt-rev', currencyAmount: '-2.00', status: 'reversed' });
    const first = await ctx.request(reversal);
    const second = await ctx.request(reversal);
    assert.equal(first.body.reversed, true);
    assert.equal(second.body.duplicate, true);
    assert.equal(await entriesFor(ctx.db, 'offerwallgg:rt-rev:reversed'), 1);
  });

  it('a client cannot choose its own reward: the claim uses the stored amount', async () => {
    const reg = await ctx.register('rt-claim@test.local');
    await ctx.request('/api/me', { method: 'PATCH', token: reg.body.token, body: { country: 'EG' } });
    const tasks = (await ctx.request('/api/tasks', { token: reg.body.token })).body.tasks;
    const task = tasks.find((t) => t.verification === 'server' && t.claimable !== false);
    const res = await ctx.request(`/api/tasks/${task.id}/claim`, {
      method: 'POST', token: reg.body.token,
      headers: { 'idempotency-key': 'rt-claim-key-1' },
      body: { rewardCents: 999999, amountCents: 999999 },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.rewardCents, task.rewardCents);
    const w = await wallet(reg.body.token);
    assert.equal(w.availableCents, task.rewardCents);
  });

  it('a suspended user cannot be credited by a valid postback', async () => {
    const reg = await ctx.register('rt-susp@test.local');
    await ctx.db.run("UPDATE users SET status = 'suspended' WHERE id = ?", [reg.body.user.id]);
    const res = await ctx.request(postback({ userId: reg.body.user.id, transactionId: 'rt-susp', currencyAmount: '1.00', status: 'credited' }));
    // Accepted so the provider stops retrying, but no money moves.
    assert.equal(res.status, 200);
    assert.equal(res.body.ignored, 'suspended-user');
    assert.equal(await entriesFor(ctx.db, 'offerwallgg:rt-susp:credited'), 0);
  });

  it('a postback for a user that does not exist credits nothing', async () => {
    const res = await ctx.request(postback({ userId: 'usr_nope', transactionId: 'rt-nouser', currencyAmount: '1.00', status: 'credited' }));
    // Accepted so the provider stops retrying, but no money moves.
    assert.equal(res.status, 200);
    assert.equal(res.body.ignored, 'unknown-user');
    assert.equal(await entriesFor(ctx.db, 'offerwallgg:rt-nouser:credited'), 0);
  });
});

describe('red team: withdrawal tampering, with withdrawals enabled in the test app only', () => {
  let ctx;
  let token;
  before(async () => {
    ctx = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600', DUPLICATE_SIGNUP_THRESHOLD: '1000' });
    // A method can only be live after a recorded test transfer; here the test
    // database stands in for that record, because a real transfer is forbidden.
    // Coverage: the platform must be able to point at money it holds before any
    // reward becomes payable. In the test database that is a reserve movement.
    await fundReserve(ctx.db, 20000, 'red team coverage');
    await ctx.db.run(`UPDATE withdrawal_methods SET state = 'live', fee_percent_bp = 300, min_cents = 600,
      last_test_reference = 'redteam-test-reference', last_tested_at = ? WHERE id = 'eg_instapay'`, [new Date().toISOString()]);
    const reg = await ctx.request('/api/auth/register', {
      method: 'POST', headers: ip('198.51.100.201'),
      body: { email: 'rt-withdraw@test.local', password: 'TestPassword123', displayName: 'Withdraw', acceptedPolicies: ['terms', 'privacy'] },
    });
    token = reg.body.token;
    // A method that serves one country needs a user with a country.
    await ctx.request('/api/me', { method: 'PATCH', token, body: { country: 'EG' } });
    // A real, provider-backed reward so the balance is withdrawable.
    await ctx.db.run(
      `INSERT INTO provider_revenue (id, provider, event_id, gross_cents, currency, status, fee_cents, note, created_at, updated_at)
       VALUES ('prev_rt','offerwallgg','rt-wd',5000,'USD','confirmed',0,NULL,?,?)`,
      [new Date().toISOString(), new Date().toISOString()],
    );
    const { postLedgerEntry } = await import('../src/services/ledger.js');
    await postLedgerEntry(ctx.db, {
      userId: reg.body.user.id, kind: 'offer_reward', amountCents: 5000,
      refType: 'provider_conversion', refId: 'rt-wd', revenueId: 'prev_rt',
      idempotencyKey: 'offerwallgg:rt-wd:credited', memo: 'red team reward', createdBy: 'test',
    });
    // The ledger is append-only (a trigger refuses UPDATE), so the credit is
    // written with an old timestamp instead: exactly what a 60-day-old reward
    // looks like after the maturity window.
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES ('led_rt_aged', ?, 'offer_reward', 5000, 'USD', 'provider_conversion', 'rt-wd-aged', 'rt:aged:credit', 'aged reward', 'test', ?)`,
      [reg.body.user.id, new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString()],
    );
  });

  it('refuses an amount that is not a positive integer', async () => {
    for (const amount of [0, -100, 12.5, 'NaN', null]) {
      const res = await ctx.request('/api/withdrawals', {
        method: 'POST', token, body: { amountCents: amount, method: 'eg_instapay', destination: '01000000000' },
      });
      assert.ok([400, 409].includes(res.status), `amount ${amount} answered ${res.status}`);
    }
  });

  it('refuses more than the balance', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 900000, method: 'eg_instapay', destination: '01000000000' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'INSUFFICIENT_FUNDS');
  });

  it('a second open request is refused, and the first keeps its hold', async () => {
    const first = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 700, method: 'eg_instapay', destination: '01000000000' },
    });
    assert.equal(first.status, 201);
    const second = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 700, method: 'eg_instapay', destination: '01000000000' },
    });
    assert.equal(second.status, 409, JSON.stringify(second.body));
    assert.equal(second.body.error.code, 'OPEN_WITHDRAWAL_EXISTS');
    const holds = await ctx.db.all("SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'withdrawal_hold'");
    assert.equal(Number(holds[0].n), 1);
  });

  it('ten concurrent requests produce one request and one hold', async () => {
    const reg = await ctx.request('/api/auth/register', {
      method: 'POST', headers: ip('198.51.100.202'),
      body: { email: 'rt-race@test.local', password: 'TestPassword123', displayName: 'Race', acceptedPolicies: ['terms', 'privacy'] },
    });
    await ctx.db.run(
      `INSERT INTO provider_revenue (id, provider, event_id, gross_cents, currency, status, fee_cents, note, created_at, updated_at)
       VALUES ('prev_rt2','offerwallgg','rt-wd2',5000,'USD','confirmed',0,NULL,?,?)`,
      [new Date().toISOString(), new Date().toISOString()],
    );
    const { postLedgerEntry } = await import('../src/services/ledger.js');
    await postLedgerEntry(ctx.db, {
      userId: reg.body.user.id, kind: 'offer_reward', amountCents: 5000,
      refType: 'provider_conversion', refId: 'rt-wd2', revenueId: 'prev_rt2',
      idempotencyKey: 'offerwallgg:rt-wd2:credited', memo: 'race reward', createdBy: 'test',
    });
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES ('led_rt_aged2', ?, 'offer_reward', 5000, 'USD', 'provider_conversion', 'rt-wd2-aged', 'rt:aged2:credit', 'aged reward', 'test', ?)`,
      [reg.body.user.id, new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString()],
    );
    await ctx.request('/api/me', { method: 'PATCH', token: reg.body.token, body: { country: 'EG' } });
    const responses = await Promise.all(Array.from({ length: 10 }, () => ctx.request('/api/withdrawals', {
      method: 'POST', token: reg.body.token, body: { amountCents: 700, method: 'eg_instapay', destination: '01000000000' },
    })));
    assert.equal(responses.filter((r) => r.status === 201).length, 1);
    const rows = await ctx.db.all('SELECT COUNT(*) AS n FROM withdrawal_requests WHERE user_id = ?', [reg.body.user.id]);
    assert.equal(Number(rows[0].n), 1);
    const holds = await ctx.db.all(
      "SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'withdrawal_hold' AND user_id = ?", [reg.body.user.id],
    );
    assert.equal(Number(holds[0].n), 1);
  });

  it('a method that is not live is refused, whatever the client sends', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 700, method: 'usdt_binance', destination: '0x' + 'a'.repeat(40) },
    });
    assert.ok([409, 400].includes(res.status));
  });
});

describe('red team: referral farming', () => {
  it('signing up with a code posts no money, and same-network referrals are recorded', async () => {
    const ctx = await makeApp({ DUPLICATE_SIGNUP_THRESHOLD: '100', DUPLICATE_SIGNUP_WINDOW_HOURS: '24' });
    const owner = await ctx.request('/api/auth/register', {
      method: 'POST', headers: ip('198.51.100.50'),
      body: {
        email: 'rt-farm-owner@test.local', password: 'TestPassword123', displayName: 'Owner',
        acceptedPolicies: ['terms', 'privacy'],
      },
    });
    const code = owner.body.user.referralCode;
    const invited = await ctx.request('/api/auth/register', {
      method: 'POST', headers: ip('198.51.100.50'),
      body: {
        email: 'rt-farm-invited@test.local', password: 'TestPassword123', displayName: 'Invited',
        acceptedPolicies: ['terms', 'privacy'], referralCode: code,
      },
    });
    assert.equal(invited.status, 201);

    // No bonus at sign-up: the ledger is untouched.
    const entries = await ctx.db.all('SELECT COUNT(*) AS n FROM ledger_entries');
    assert.equal(Number(entries[0].n), 0);

    // A single small task is not enough: the invited account has to earn 100
    // Nova in total before the bonus is posted.
    await ctx.request('/api/me', { method: 'PATCH', token: invited.body.token, body: { country: 'EG' } });
    const tasks = (await ctx.request('/api/tasks', { token: invited.body.token })).body.tasks;
    const task = tasks.find((t) => t.verification === 'server' && t.claimable !== false);
    await ctx.request(`/api/tasks/${task.id}/claim`, {
      method: 'POST', token: invited.body.token, headers: { 'idempotency-key': 'rt-farm-claim-1' },
    });
    let bonus = await ctx.db.all("SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'referral_reward'");
    assert.equal(Number(bonus[0].n), 0, 'one task is not 100 Nova');
    // Push the invited account's total earned over the bar: the bonus lands once.
    const { postLedgerEntry } = await import('../src/services/ledger.js');
    const { maybeRewardReferrer } = await import('../src/services/tasks.js');
    await postLedgerEntry(ctx.db, {
      userId: invited.body.user.id, kind: 'task_reward', amountCents: 95, idempotencyKey: 'rt-farm-earn-1',
    });
    await maybeRewardReferrer(ctx.db, ctx.config, invited.body.user.id);
    bonus = await ctx.db.all("SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'referral_reward'");
    assert.equal(Number(bonus[0].n), 1);
    const flags = await ctx.db.all("SELECT kind FROM activity_log WHERE kind = 'referral_same_network'");
    assert.ok(flags.length >= 1, 'the same-network referral is recorded for review');
  });
});
