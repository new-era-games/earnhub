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
