import { SqliteDriver } from '../src/db/sqlite-driver.js';
import { migrate } from '../src/db/migrate.js';
import { loadConfig } from '../src/config.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/http/app.js';
import { computeBalances } from '../src/services/balances.js';

export async function makeApp(overrides = {}) {
  const db = new SqliteDriver(':memory:');
  await migrate(db);
  const config = loadConfig({
    PASSWORD_ITERATIONS: '1000',
    BOOTSTRAP_SECRET: 'test-bootstrap-secret',
    COOKIE_SECURE: 'false',
    CLIENT_ORIGIN: 'http://test.local',
    ...overrides,
  });
  await seed({ db, config, quiet: true });
  const app = createApp({ config, db });

  const request = async (path, { method = 'GET', body, token, headers = {}, raw = false } = {}) => {
    const res = await app.fetch(new Request(`http://test.local${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: raw ? body : body === undefined ? undefined : JSON.stringify(body),
    }));
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, body: json, headers: res.headers, text };
  };

  // Registration now requires accepting the current Terms and Privacy Policy,
  // so every test sign-up sends the consent the real client sends.
  const register = (email, extra = {}) => request('/api/auth/register', {
    method: 'POST',
    body: {
      email, password: 'TestPassword123', displayName: extra.displayName || 'Tester',
      acceptedPolicies: ['terms', 'privacy'], ...extra,
    },
  });

  const makeAdmin = async (email = 'admin@test.local', password = 'AdminPassword123') => {
    const res = await request('/api/bootstrap', {
      method: 'POST',
      body: { email, password, displayName: 'Admin' },
      headers: { 'x-bootstrap-secret': 'test-bootstrap-secret' },
    });
    const login = await request('/api/auth/login', { method: 'POST', body: { email, password } });
    return { bootstrap: res, token: login.body.token, user: login.body.user };
  };

  return { app, db, config, request, register, makeAdmin };
}

export const ip = (address) => ({ 'x-forwarded-for': address });

/** Rewards now land in the pending bucket under the hold policy. */
export async function getPendingBalance(db, userId) {
  return (await computeBalances(db, userId)).pendingCents;
}

/** Put real money in the platform reserve (owner funds), for coverage tests. */
export async function fundReserve(db, amountCents, reason = 'test funding') {
  await db.run(
    `INSERT INTO platform_reserve_movements (id, amount_cents, direction, reason, ref, created_by, created_at)
     VALUES (?,?,?,?,?,?,?)`,
    [`res_${Math.random().toString(36).slice(2, 10)}`, amountCents, 'in', reason, null, 'test', new Date().toISOString()],
  );
}

/** Confirm the provider revenue behind a conversion and record the settlement. */
export async function confirmRevenue(db, { provider = 'offerwallgg', transactionId, amountCents }) {
  await db.run(
    "UPDATE provider_revenue SET status = 'confirmed', updated_at = ? WHERE provider = ? AND event_id = ?",
    [new Date().toISOString(), provider, transactionId],
  );
  await db.run(
    `INSERT INTO provider_settlements (id, provider, period_start, period_end, amount_cents, received_at, reference, source, note, idempotency_key, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [`set_${Math.random().toString(36).slice(2, 10)}`, provider, null, null, amountCents,
      new Date().toISOString(), `REF-${transactionId}`, 'bank_transfer', 'test settlement',
      `settle:${provider}:${transactionId}:${amountCents}`, 'test', new Date().toISOString()],
  );
}

/** Make a withdrawal due now, for tests that exercise the payout path. */
export async function makeDueNow(db, withdrawalId) {
  await db.run('UPDATE withdrawal_requests SET due_at = ? WHERE id = ?', [new Date(Date.now() - 86400000).toISOString(), withdrawalId]);
}

/** Suites that assert gross == paid turn the platform fee off explicitly; the
 *  fee itself is covered by test/fees-fx.test.js. */
export async function noPlatformFee(db) {
  await db.run("INSERT INTO platform_settings (key, value, updated_at) VALUES ('withdrawal_fee_bp','0',?) ON CONFLICT (key) DO UPDATE SET value='0'", [new Date().toISOString()]);
}
