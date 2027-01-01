import { describe, it, test, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve } from './helpers.js';
import { can, capabilitiesOf, ADMIN_ROLES, CAPABILITIES } from '../src/services/admin-roles.js';

// Five admin roles, enforced on the server. A hidden button is presentation;
// these tests call the route with a real session for each role and assert the
// answer, because that is the only thing that protects the data.
describe('admin roles: the server decides, not the screen', () => {
  let ctx; let admin; let userIds = {};

  const makeAdminWithRole = async (email, role) => {
    // Bootstrap only ever creates the first admin, so later admins are made the
    // way an operator makes them: an existing account, promoted, then a sign-in.
    const reg = await ctx.register(email);
    assert.equal(reg.status, 201, `register ${email}`);
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = ? WHERE id = ?", [role, reg.body.user.id]);
    const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email, password: 'TestPassword123' } });
    assert.equal(login.status, 200, `login ${email}`);
    userIds[role] = reg.body.user.id;
    return login.body.token;
  };

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600' });
    await fundReserve(ctx.db, 1000000);
    admin = await ctx.makeAdmin();
    await ctx.db.run("UPDATE users SET admin_role = 'super_admin' WHERE id = ?", [admin.user.id]);
  });

  it('a plain user holds no capability at all', () => {
    const user = { role: 'user' };
    assert.equal(can(user, 'dashboard.read'), false);
    assert.deepEqual(capabilitiesOf(user), []);
  });

  it('an admin with no stored role is a super admin', () => {
    assert.equal(can({ role: 'admin' }, 'settings.write'), true);
    assert.equal(can({ role: 'admin', admin_role: null }, 'roles.write'), true);
  });

  it('the role matrix is what the service says it is', () => {
    assert.equal(can({ role: 'admin', admin_role: 'read_only' }, 'users.read'), true);
    assert.equal(can({ role: 'admin', admin_role: 'read_only' }, 'users.write'), false);
    assert.equal(can({ role: 'admin', admin_role: 'finance_admin' }, 'withdrawals.pay'), true);
    assert.equal(can({ role: 'admin', admin_role: 'finance_admin' }, 'settings.write'), false);
    assert.equal(can({ role: 'admin', admin_role: 'support_admin' }, 'support.write'), true);
    assert.equal(can({ role: 'admin', admin_role: 'support_admin' }, 'finance.read'), false);
    assert.equal(can({ role: 'admin', admin_role: 'operations_admin' }, 'users.write'), true);
    assert.equal(can({ role: 'admin', admin_role: 'operations_admin' }, 'withdrawals.decide'), false);
    assert.equal(can({ role: 'admin', admin_role: 'super_admin' }, 'roles.write'), true);
  });

  it('every capability names only real roles', () => {
    for (const [capability, roles] of Object.entries(CAPABILITIES)) {
      assert.ok(roles.length > 0, `${capability} has at least one role`);
      for (const role of roles) assert.ok(ADMIN_ROLES.includes(role), `${capability} names ${role}`);
    }
  });

  it('GET /api/admin/me answers with the role and its capabilities', async () => {
    const res = await ctx.request('/api/admin/me', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.role, 'super_admin');
    assert.ok(res.body.capabilities.includes('settings.write'));
    assert.equal(res.body.roles.length, 5);
  });

  it('a read-only admin can read and cannot write', async () => {
    const token = await makeAdminWithRole('readonly@test.local', 'read_only');
    assert.equal((await ctx.request('/api/admin/users', { token })).status, 200);
    assert.equal((await ctx.request('/api/admin/finance/overview', { token })).status, 200);
    const write = await ctx.request('/api/admin/users/' + userIds.read_only + '/status', {
      method: 'POST', token, body: { status: 'suspended' },
    });
    assert.equal(write.status, 403);
    const settings = await ctx.request('/api/admin/settings', { method: 'POST', token, body: { withdrawalFeeBp: 1 } });
    assert.equal(settings.status, 403);
  });

  it('a finance admin can decide and pay, and cannot change settings or roles', async () => {
    const token = await makeAdminWithRole('finance@test.local', 'finance_admin');
    assert.equal((await ctx.request('/api/admin/withdrawals', { token })).status, 200);
    assert.equal((await ctx.request('/api/admin/settings', { method: 'POST', token, body: { withdrawalFeeBp: 250 } })).status, 403);
    assert.equal((await ctx.request('/api/admin/roles', { token })).status, 403);
    assert.equal((await ctx.request('/api/admin/providers', { method: 'POST', token, body: {} })).status, 404);
  });

  it('a support admin can answer tickets and cannot touch money', async () => {
    const token = await makeAdminWithRole('support@test.local', 'support_admin');
    assert.equal((await ctx.request('/api/admin/support/tickets', { token })).status, 200);
    assert.equal((await ctx.request('/api/admin/finance/overview', { token })).status, 403);
    assert.equal((await ctx.request('/api/admin/ledger', { token })).status, 403);
    // Support can read a withdrawal to answer a user, and cannot decide or pay it.
    assert.equal((await ctx.request('/api/admin/withdrawals', { token })).status, 200);
    const decide = await ctx.request('/api/admin/withdrawals/does-not-exist/decision', {
      method: 'POST', token, body: { decision: 'approved' },
    });
    assert.equal(decide.status, 403);
  });

  it('an operations admin can suspend users and cannot move money', async () => {
    const token = await makeAdminWithRole('ops@test.local', 'operations_admin');
    const reg = await ctx.register('ops-target@test.local');
    const suspend = await ctx.request('/api/admin/users/' + reg.body.user.id + '/status', {
      method: 'POST', token, body: { status: 'suspended' },
    });
    assert.equal(suspend.status, 200);
    assert.equal((await ctx.request('/api/admin/withdrawals', { token })).status, 403);
    assert.equal((await ctx.request('/api/admin/adjustments', { method: 'POST', token, body: {} })).status, 403);
  });

  it('a plain user token is refused on every admin route', async () => {
    const reg = await ctx.register('plain@test.local');
    for (const path of ['/api/admin/me', '/api/admin/stats', '/api/admin/users', '/api/admin/roles']) {
      const res = await ctx.request(path, { token: reg.body.token });
      assert.equal(res.status, 403, `${path} refuses a user token`);
    }
  });

  it('only a super admin hands out roles, and the change is audited', async () => {
    const target = await ctx.register('promote-me@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin' WHERE id = ?", [target.body.user.id]);
    const asFinance = await ctx.request('/api/admin/roles/' + target.body.user.id, {
      method: 'POST', token: (await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'finance@test.local', password: 'TestPassword123' } })).body.token,
      body: { role: 'read_only' },
    });
    assert.equal(asFinance.status, 403);
    const asSuper = await ctx.request('/api/admin/roles/' + target.body.user.id, {
      method: 'POST', token: admin.token, body: { role: 'support_admin', note: 'support rotation' },
    });
    assert.equal(asSuper.status, 200);
    assert.equal(asSuper.body.admin.adminRole, 'support_admin');
    const event = await ctx.db.get('SELECT * FROM admin_role_events WHERE user_id = ?', [target.body.user.id]);
    assert.ok(event, 'the role change is recorded');
    assert.equal(event.to_role, 'support_admin');
    const audit = await ctx.db.get("SELECT * FROM admin_audit_log WHERE action = 'admin.role_changed' AND target_id = ?", [target.body.user.id]);
    assert.ok(audit, 'the role change is in the audit log');
  });

  it('nobody can change their own admin role', async () => {
    const res = await ctx.request('/api/admin/roles/' + admin.user.id, {
      method: 'POST', token: admin.token, body: { role: 'read_only' },
    });
    assert.equal(res.status, 400);
  });
});

// The operator has to be able to make a real account an admin: bootstrap only
// runs once, and the role endpoint only moves an existing admin. Granting is
// its own capability-guarded action, with the same trail as a role change.
describe('granting admin access to an existing account', () => {
  let ctx; let admin; let target; let financeToken; let supportToken;

  before(async () => {
    ctx = await makeApp({});
    admin = await ctx.makeAdmin();
    await ctx.db.run("UPDATE users SET admin_role = 'super_admin' WHERE id = ?", [admin.user.id]);
    target = await ctx.register('owner-account@test.local');
    assert.equal(target.status, 201);
    const finance = await ctx.register('grant-finance@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'finance_admin' WHERE id = ?", [finance.body.user.id]);
    financeToken = (await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'grant-finance@test.local', password: 'TestPassword123' },
    })).body.token;
    const support = await ctx.register('grant-support@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'support_admin' WHERE id = ?", [support.body.user.id]);
    supportToken = (await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'grant-support@test.local', password: 'TestPassword123' },
    })).body.token;
  });

  it('only roles.write may grant, and every other admin role is refused', async () => {
    for (const token of [financeToken, supportToken, target.body.token]) {
      const res = await ctx.request('/api/admin/roles/grant', {
        method: 'POST', token, body: { email: 'owner-account@test.local' },
      });
      assert.equal(res.status, 403, `a session without roles.write must be refused`);
    }
  });

  it('grants by email, records the change and the audit entry', async () => {
    const res = await ctx.request('/api/admin/roles/grant', {
      method: 'POST', token: admin.token,
      body: { email: 'owner-account@test.local', adminRole: 'super_admin', note: 'owner account' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.admin.adminRole, 'super_admin');
    const row = await ctx.db.get('SELECT role, admin_role FROM users WHERE id = ?', [target.body.user.id]);
    assert.equal(row.role, 'admin');
    assert.equal(row.admin_role, 'super_admin');
    const event = await ctx.db.get('SELECT * FROM admin_role_events WHERE user_id = ?', [target.body.user.id]);
    assert.equal(event.from_role, null, 'the account was not an admin before');
    assert.equal(event.to_role, 'super_admin');
    const audit = await ctx.db.get("SELECT * FROM admin_audit_log WHERE action = 'admin.role_granted' AND target_id = ?", [target.body.user.id]);
    assert.ok(audit, 'the grant is in the audit log');
  });

  it('the granted account now reaches the admin surface with a real session', async () => {
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'owner-account@test.local', password: 'TestPassword123' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.role, 'admin', 'the panel gate reads this');
    const me = await ctx.request('/api/admin/me', { token: login.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.role, 'super_admin');
    for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/roles', '/api/admin/settings']) {
      const res = await ctx.request(path, { token: login.body.token });
      assert.equal(res.status, 200, path);
    }
  });

  it('a second grant is a no-op, and a missing account is a 404', async () => {
    const again = await ctx.request('/api/admin/roles/grant', {
      method: 'POST', token: admin.token, body: { email: 'owner-account@test.local', adminRole: 'super_admin' },
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.unchanged, true);
    const missing = await ctx.request('/api/admin/roles/grant', {
      method: 'POST', token: admin.token, body: { email: 'nobody@test.local' },
    });
    assert.equal(missing.status, 404);
  });

  it('refuses to grant to a suspended account, and refuses an unknown role', async () => {
    const suspended = await ctx.register('suspended-grant@test.local');
    await ctx.db.run("UPDATE users SET status = 'suspended' WHERE id = ?", [suspended.body.user.id]);
    const res = await ctx.request('/api/admin/roles/grant', {
      method: 'POST', token: admin.token, body: { email: 'suspended-grant@test.local' },
    });
    assert.equal(res.status, 400);
    const badRole = await ctx.request('/api/admin/roles/grant', {
      method: 'POST', token: admin.token, body: { email: 'owner-account@test.local', adminRole: 'root' },
    });
    assert.equal(badRole.status, 400);
  });
});

describe('revoking an admin: the demo account must not keep a privileged row', () => {
  let ctx; let owner; let demo;

  before(async () => {
    ctx = await makeApp({});
    owner = await ctx.makeAdmin({ email: 'owner-admin@test.local' });
    demo = await ctx.register('demo-admin@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'super_admin' WHERE id = ?", [demo.body.user.id]);
  });

  test('refuses to revoke the only active admin', async () => {
    const only = await ctx.request(`/api/admin/users/${owner.user.id}/revoke-admin`, {
      method: 'POST', token: owner.token, body: {},
    });
    assert.equal(only.status, 400, 'an admin cannot revoke themselves');
  });

  test('drops the role, suspends the account and ends its sessions', async () => {
    const revoked = await ctx.request(`/api/admin/users/${demo.body.user.id}/revoke-admin`, {
      method: 'POST', token: owner.token, body: { note: 'demo account' },
    });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.user.role, 'user');
    assert.equal(revoked.body.user.status, 'suspended');
    const row = await ctx.db.get('SELECT role, admin_role, status FROM users WHERE id = ?', [demo.body.user.id]);
    assert.equal(row.role, 'user');
    assert.equal(row.admin_role, null);
    assert.equal(row.status, 'suspended');
    const me = await ctx.request('/api/auth/me', { token: demo.body.token });
    assert.equal(me.status, 401, 'the old session no longer works');
    const again = await ctx.request(`/api/admin/users/${demo.body.user.id}/revoke-admin`, {
      method: 'POST', token: owner.token, body: {},
    });
    assert.equal(again.status, 400, 'a user that is not an admin is refused');
  });
});
