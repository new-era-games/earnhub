import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { insertTask } from '../src/db/repo.js';
import { newId } from '../src/core/ids.js';

// The panel had no way to see or pause a task: an operator could only change
// the database. The reward stays out of reach on purpose — what a task pays is
// the owner's decision, not a field on a screen.
describe('admin task management', () => {
  let ctx; let admin; let userToken; let readOnly; let support;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0' });
    admin = await ctx.makeAdmin();
    await ctx.db.run("UPDATE users SET admin_role = 'super_admin' WHERE id = ?", [admin.user.id]);
    const makeRole = async (email, role) => {
      const reg = await ctx.register(email);
      await ctx.db.run("UPDATE users SET role = 'admin', admin_role = ? WHERE id = ?", [role, reg.body.user.id]);
      const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email, password: 'TestPassword123' } });
      return login.body.token;
    };
    readOnly = await makeRole('ro-tasks@test.local', 'read_only');
    support = await makeRole('sup-tasks@test.local', 'support_admin');
    await insertTask(ctx.db, {
      id: newId('tsk'), slug: 'test-provider-task', title: 'Provider task fixture',
      description: 'Fixture', category: 'offer', rewardCents: 5, verification: 'provider',
      provider: 'ads', sortOrder: 90,
    });
    const u = await ctx.register('task-user@test.local');
    userToken = u.body.token;
  });

  it('lists every task with its status, reward and payout total', async () => {
    const res = await ctx.request('/api/admin/tasks', { token: admin.token });
    assert.equal(res.status, 200);
    assert.ok(res.body.tasks.length >= 3);
    const ad = res.body.tasks.find((t) => t.slug === 'test-provider-task');
    assert.equal(ad.status, 'active');
    assert.equal(ad.rewardCents, 5);
    assert.equal(ad.verification, 'provider');
    assert.equal(ad.completions, 0);
    assert.equal(ad.paidCents, 0);
  });

  it('a read-only admin can look but not pause', async () => {
    const list = await ctx.request('/api/admin/tasks', { token: readOnly });
    assert.equal(list.status, 200);
    const task = list.body.tasks[0];
    const res = await ctx.request(`/api/admin/tasks/${task.id}/status`, {
      method: 'POST', token: readOnly, body: { status: 'paused' },
    });
    assert.equal(res.status, 403);
  });

  it('a support admin cannot pause either: it is a settings capability', async () => {
    const task = (await ctx.request('/api/admin/tasks', { token: admin.token })).body.tasks[0];
    const res = await ctx.request(`/api/admin/tasks/${task.id}/status`, {
      method: 'POST', token: support, body: { status: 'paused' },
    });
    assert.equal(res.status, 403);
  });

  it('pausing a task removes it from what a user can claim, and the audit records it', async () => {
    const task = (await ctx.request('/api/admin/tasks', { token: admin.token })).body.tasks
      .find((t) => t.slug === 'test-provider-task');
    const res = await ctx.request(`/api/admin/tasks/${task.id}/status`, {
      method: 'POST', token: admin.token, body: { status: 'paused', note: 'pre-launch readiness' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.task.status, 'paused');
    const mine = await ctx.request('/api/tasks', { token: userToken });
    assert.equal(mine.body.tasks.find((t) => t.slug === 'test-provider-task'), undefined, 'a paused task is not offered');
    const audit = await ctx.db.get("SELECT * FROM admin_audit_log WHERE action = 'task.paused' AND target_id = ?", [task.id]);
    assert.ok(audit, 'the pause is in the audit log');
    const again = await ctx.request(`/api/admin/tasks/${task.id}/status`, {
      method: 'POST', token: admin.token, body: { status: 'paused' },
    });
    assert.equal(again.body.unchanged, true);
    const back = await ctx.request(`/api/admin/tasks/${task.id}/status`, {
      method: 'POST', token: admin.token, body: { status: 'active' },
    });
    assert.equal(back.body.task.status, 'active');
    const restored = await ctx.request('/api/tasks', { token: userToken });
    assert.ok(restored.body.tasks.find((t) => t.slug === 'test-provider-task'), 'and it comes back');
  });

  it('refuses an unknown status and an unknown task', async () => {
    const task = (await ctx.request('/api/admin/tasks', { token: admin.token })).body.tasks[0];
    const bad = await ctx.request(`/api/admin/tasks/${task.id}/status`, {
      method: 'POST', token: admin.token, body: { status: 'deleted' },
    });
    assert.equal(bad.status, 400);
    const missing = await ctx.request('/api/admin/tasks/tsk_nope/status', {
      method: 'POST', token: admin.token, body: { status: 'paused' },
    });
    assert.equal(missing.status, 404);
  });
});
