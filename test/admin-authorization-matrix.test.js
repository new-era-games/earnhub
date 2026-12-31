import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeApp, fundReserve } from './helpers.js';
import { CAPABILITIES, ADMIN_ROLES } from '../src/services/admin-roles.js';

// Every admin route, against every role, plus a normal user and no session.
// The expectation is not hardcoded here: it is read from the capability the
// route itself declares, so a route that forgets its check fails this test
// instead of quietly opening up.
const source = readFileSync(new URL('../src/http/routes/admin.routes.js', import.meta.url), 'utf8');

function routeTable() {
  const found = [];
  const re = /router\.(get|post|patch|delete)\('([^']+)'/g;
  let match;
  while ((match = re.exec(source))) {
    const rest = source.slice(match.index, match.index + 600);
    const nextRoute = rest.slice(4).search(/router\.(get|post|patch|delete)\(/);
    const segment = nextRoute === -1 ? rest : rest.slice(0, nextRoute + 4);
    const cap = segment.match(/requireCapability\(auth, '([^']+)'\)/);
    found.push({
      method: match[1].toUpperCase(),
      path: match[2],
      capability: cap ? cap[1] : null,
      isSelf: match[2] === '/api/admin/me',
    });
  }
  return found;
}

describe('admin authorization matrix', () => {
  let ctx; let admin; let roles = {}; let userToken; let userId; let otherUserId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'false' });
    await fundReserve(ctx.db, 100000);
    admin = await ctx.makeAdmin();
    await ctx.db.run("UPDATE users SET admin_role = 'super_admin' WHERE id = ?", [admin.user.id]);

    for (const role of ADMIN_ROLES) {
      const email = `matrix-${role}@test.local`;
      const reg = await ctx.register(email);
      await ctx.db.run("UPDATE users SET role = 'admin', admin_role = ? WHERE id = ?", [role, reg.body.user.id]);
      const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email, password: 'TestPassword123' } });
      roles[role] = login.body.token;
    }
    const u = await ctx.register('matrix-user@test.local');
    userToken = u.body.token;
    userId = u.body.user.id;
    const other = await ctx.register('matrix-other@test.local');
    otherUserId = other.body.user.id;
  });

  it('the route table is complete and every route declares a capability (or is the identity route)', () => {
    const routes = routeTable();
    assert.ok(routes.length >= 45, `found ${routes.length} admin routes`);
    const missing = routes.filter((r) => !r.capability && !r.isSelf).map((r) => `${r.method} ${r.path}`);
    assert.deepEqual(missing, [], 'a route without requireCapability is an open door');
  });

  it('no session is refused with 401 on every route', async () => {
    const failures = [];
    for (const route of routeTable()) {
      const path = route.path.replace(':id', 'x').replace(':userId', userId);
      const res = await ctx.request(path, { method: route.method, body: route.method === 'GET' ? undefined : {} });
      if (res.status !== 401) failures.push(`${route.method} ${route.path} -> ${res.status}`);
    }
    assert.deepEqual(failures, []);
  });

  it('a normal user is refused with 403 on every route', async () => {
    const failures = [];
    for (const route of routeTable()) {
      const path = route.path.replace(':id', 'x').replace(':userId', userId);
      const res = await ctx.request(path, {
        method: route.method, token: userToken, body: route.method === 'GET' ? undefined : {},
      });
      if (res.status !== 403) failures.push(`${route.method} ${route.path} -> ${res.status}`);
    }
    assert.deepEqual(failures, []);
  });

  it('each role gets exactly what its capabilities say, on every route', async () => {
    const failures = [];
    for (const route of routeTable()) {
      if (!route.capability) continue; // /api/admin/me answers for any admin
      const allowed = CAPABILITIES[route.capability];
      assert.ok(allowed, `unknown capability ${route.capability}`);
      for (const role of ADMIN_ROLES) {
        const path = route.path.replace(':id', 'x').replace(':userId', userId);
        const res = await ctx.request(path, {
          method: route.method, token: roles[role], body: route.method === 'GET' ? undefined : {},
        });
        const refused = res.status === 403;
        const shouldBeAllowed = allowed.includes(role);
        if (shouldBeAllowed && refused) failures.push(`${role} wrongly refused ${route.method} ${route.path} (${route.capability})`);
        if (!shouldBeAllowed && !refused) failures.push(`${role} reached ${route.method} ${route.path} (${route.capability}) with ${res.status}`);
      }
    }
    assert.deepEqual(failures, []);
  });

  it('a super admin is never refused by the capability check', async () => {
    const failures = [];
    for (const route of routeTable()) {
      const path = route.path.replace(':id', 'x').replace(':userId', userId);
      const res = await ctx.request(path, {
        method: route.method, token: admin.token, body: route.method === 'GET' ? undefined : {},
      });
      if (res.status === 403) failures.push(`${route.method} ${route.path} -> 403`);
    }
    assert.deepEqual(failures, []);
  });
});

describe('one account cannot read another account through the user API', () => {
  let ctx; let a; let b;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    await fundReserve(ctx.db, 100000);
    const ra = await ctx.register('idor-a@test.local');
    const rb = await ctx.register('idor-b@test.local');
    a = { token: ra.body.token, id: ra.body.user.id };
    b = { token: rb.body.token, id: rb.body.user.id };
    await ctx.db.run('UPDATE users SET country = ? WHERE id IN (?, ?)', ['EG', a.id, b.id]);
    const admin = await ctx.makeAdmin();
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: b.id, amountCents: 5000, reason: 'IDOR fixture', idempotencyKey: 'idor-fund-1' },
    });
  });

  it('a wallet, a statement and a balance belong to their owner only', async () => {
    const mine = await ctx.request('/api/wallet', { token: a.token });
    const theirs = await ctx.request('/api/wallet', { token: b.token });
    assert.equal(mine.status, 200);
    assert.equal(theirs.status, 200);
    assert.equal(mine.body.wallet.balances.availableCents, 0);
    assert.equal(theirs.body.wallet.balances.availableCents, 5000, 'the other account keeps its own money');
    assert.equal((mine.body.entries || []).length, 0, 'no entries leak across accounts');
  });

  it('another account’s ticket is not reachable by id', async () => {
    const ticket = await ctx.request('/api/support/tickets', {
      method: 'POST', token: b.token, body: { category: 'other', subject: 'Private', message: 'Private message.' },
    });
    assert.equal(ticket.status, 201);
    const id = ticket.body.ticket.id;
    const peek = await ctx.request(`/api/support/tickets/${id}`, { token: a.token });
    assert.equal(peek.status, 404, 'a ticket that is not yours does not exist');
    const reply = await ctx.request(`/api/support/tickets/${id}/messages`, {
      method: 'POST', token: a.token, body: { message: 'intrusion' },
    });
    assert.equal(reply.status, 404);
    const list = await ctx.request('/api/support/tickets', { token: a.token });
    assert.equal(list.body.tickets.some((t) => t.id === id), false);
  });

  it('another account’s withdrawal is not reachable, and its money is not touchable', async () => {
    const req = await ctx.request('/api/withdrawals', {
      method: 'POST', token: b.token, body: { amountCents: 500, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(req.status, 201);
    const id = req.body.withdrawal.id;
    const peek = await ctx.request(`/api/withdrawals/${id}`, { token: a.token });
    assert.ok([403, 404].includes(peek.status), `got ${peek.status}`);
    const mine = await ctx.request('/api/withdrawals', { token: a.token });
    assert.equal(mine.body.withdrawals.length, 0);
  });

  it('notifications are per account, and a user cannot post as another', async () => {
    const listA = await ctx.request('/api/notifications', { token: a.token });
    const listB = await ctx.request('/api/notifications', { token: b.token });
    const idsA = new Set(listA.body.notifications.map((n) => n.id));
    const idsB = listB.body.notifications.map((n) => n.id);
    assert.equal(idsB.some((id) => idsA.has(id)), false, 'no notification is shared');
    const forged = await ctx.request('/api/me', {
      method: 'PATCH', token: a.token, body: { displayName: 'A', userId: b.id },
    });
    assert.ok([200, 400].includes(forged.status), `got ${forged.status}`);
    if (forged.status === 200) {
      assert.equal(forged.body.user.id, a.id, 'the body cannot choose whose profile is written');
    }
    const victim = await ctx.request('/api/auth/me', { token: b.token });
    assert.equal(victim.body.user.displayName, 'Tester', 'the other account is untouched');
  });
});
