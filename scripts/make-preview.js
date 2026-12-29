/**
 * Builds docs/preview/snapshot.json by driving the REAL API in-process.
 * The deployed static preview is therefore a read-only snapshot of a working
 * server, clearly labelled in the UI, never a hand-written mock.
 */
import { writeFileSync } from 'node:fs';
import { SqliteDriver } from '../src/db/sqlite-driver.js';
import { migrate } from '../src/db/migrate.js';
import { loadConfig } from '../src/config.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/http/app.js';

const config = loadConfig({
  PASSWORD_ITERATIONS: '1000',
  BOOTSTRAP_SECRET: 'preview-bootstrap',
  CLIENT_ORIGIN: 'https://new-era-games.github.io',
  COOKIE_SECURE: 'false',
});
const db = new SqliteDriver(':memory:');
await migrate(db);
await seed({ db, config, quiet: true });
const app = createApp({ config, db });

const call = async (path, { method = 'GET', body, token, headers = {} } = {}) => {
  const res = await app.fetch(new Request(`http://preview.local${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  }));
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json;
};

// Admin account
const admin = await call('/api/bootstrap', {
  method: 'POST',
  body: { email: 'admin@earnhub.app', password: 'PreviewAdmin123', displayName: 'Ziad (owner)' },
  headers: { 'x-bootstrap-secret': 'preview-bootstrap' },
});
const adminLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@earnhub.app', password: 'PreviewAdmin123' } });
const adminToken = adminLogin.token;

// Inviting account
const inviter = await call('/api/auth/register', {
  method: 'POST',
  body: { email: 'ziad@example.com', password: 'PreviewPass123', displayName: 'Ziad', country: 'Egypt' },
});
const inviterToken = inviter.token;
await call('/api/tasks/profile-country/claim', {
  method: 'POST', token: inviterToken, headers: { 'idempotency-key': 'preview-claim-0001' },
});

// Invited account that completes its first verified task
const invited = await call('/api/auth/register', {
  method: 'POST',
  body: { email: 'mona@example.com', password: 'PreviewPass123', displayName: 'Mona', country: 'Egypt', referralCode: inviter.user.referralCode },
});
await call('/api/tasks/profile-country/claim', {
  method: 'POST', token: invited.token, headers: { 'idempotency-key': 'preview-claim-0002' },
});

// A small audited admin action so the audit log is not empty
const usersList = await call('/api/admin/users', { token: adminToken });
const invitedRow = usersList.users.find((u) => u.email === 'mona@example.com');
await call('/api/admin/adjustments', {
  method: 'POST', token: adminToken,
  body: { userId: invitedRow.id, amountCents: 25, reason: 'Support goodwill credit', idempotencyKey: 'preview-adjust-1' },
});
await call(`/api/admin/users/${invitedRow.id}/status`, { method: 'POST', token: adminToken, body: { status: 'active' } });

const snapshot = {
  generatedAt: new Date().toISOString(),
  note: 'Read-only snapshot produced by scripts/make-preview.js from the real EarnHub server. Sample data only.',
  user: inviter.user,
  adminUser: adminLogin.user,
  dashboard: await call('/api/dashboard', { token: inviterToken }),
  tasks: await call('/api/tasks', { token: inviterToken }),
  wallet: await call('/api/wallet', { token: inviterToken }),
  referrals: await call('/api/referrals', { token: inviterToken }),
  providers: await call('/api/providers'),
  offers: await call('/api/offers', { token: inviterToken }),
  withdrawals: await call('/api/withdrawals', { token: inviterToken }),
  completions: await call('/api/me/completions', { token: inviterToken }),
  adminStats: await call('/api/admin/stats', { token: adminToken }),
  adminUsers: await call('/api/admin/users', { token: adminToken }),
  adminWithdrawals: await call('/api/admin/withdrawals', { token: adminToken }),
  adminAudit: await call('/api/admin/audit-log', { token: adminToken }),
  adminActivity: await call('/api/admin/activity', { token: adminToken }),
};

writeFileSync(new URL('../docs/preview/snapshot.json', import.meta.url), JSON.stringify(snapshot, null, 2));
console.log('wrote docs/preview/snapshot.json');
console.log('user balance:', snapshot.wallet.wallet.balanceCents, 'cents');
console.log('admin users:', snapshot.adminUsers.users.length);
console.log('audit entries:', snapshot.adminAudit.entries.length);
