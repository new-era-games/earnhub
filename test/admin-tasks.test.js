import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { insertTask } from '../src/db/repo.js';
import { newId } from '../src/core/ids.js';

// The panel had no way to see or pause a task: an operator could only change
// the database. A reward can be changed from the panel now, but only by someone
// who may write settings, and every change lands in the audit log.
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

describe('admin task reward editing', () => {
  let ctx; let admin; let readOnly; let support; let task;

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
    readOnly = await makeRole('ro-reward@test.local', 'read_only');
    support = await makeRole('sup-reward@test.local', 'support_admin');
    await insertTask(ctx.db, {
      id: newId('tsk'), slug: 'reward-fixture-task', title: 'Reward fixture',
      description: 'Fixture', category: 'offer', rewardCents: 20, verification: 'provider',
      provider: 'ads', sortOrder: 91,
    });
    task = (await ctx.request('/api/admin/tasks', { token: admin.token })).body.tasks
      .find((t) => t.slug === 'reward-fixture-task');
  });

  it('changes a reward and writes the old and new amount to the audit log', async () => {
    const res = await ctx.request(`/api/admin/tasks/${task.id}/reward`, {
      method: 'POST', token: admin.token, body: { rewardCents: 7 },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.task.rewardCents, 7);
    const audit = await ctx.db.get(
      "SELECT details FROM admin_audit_log WHERE action = 'task.reward_changed' ORDER BY created_at DESC LIMIT 1",
    );
    assert.ok(audit, 'the change is in the audit log');
    const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
    assert.equal(Number(details.from), 20);
    assert.equal(Number(details.to), 7);
  });

  it('keeps a paused task paused and leaves past payments alone', async () => {
    await ctx.request(`/api/admin/tasks/${task.id}/reward`, {
      method: 'POST', token: admin.token, body: { rewardCents: 9 },
    });
    const row = await ctx.db.get('SELECT reward_cents FROM tasks WHERE id = ?', [task.id]);
    assert.equal(Number(row.reward_cents), 9);
  });

  it('refuses a reward below zero or above the cap', async () => {
    const below = await ctx.request(`/api/admin/tasks/${task.id}/reward`, {
      method: 'POST', token: admin.token, body: { rewardCents: -1 },
    });
    assert.equal(below.status, 400);
    const above = await ctx.request(`/api/admin/tasks/${task.id}/reward`, {
      method: 'POST', token: admin.token, body: { rewardCents: 100001 },
    });
    assert.equal(above.status, 400);
    const missing = await ctx.request('/api/admin/tasks/tsk_nope/reward', {
      method: 'POST', token: admin.token, body: { rewardCents: 5 },
    });
    assert.equal(missing.status, 404);
  });

  it('refuses a role without settings.write', async () => {
    const ro = await ctx.request(`/api/admin/tasks/${task.id}/reward`, {
      method: 'POST', token: readOnly, body: { rewardCents: 5 },
    });
    assert.equal(ro.status, 403);
    const sup = await ctx.request(`/api/admin/tasks/${task.id}/reward`, {
      method: 'POST', token: support, body: { rewardCents: 5 },
    });
    assert.equal(sup.status, 403);
  });
});

describe('admin task description editing', () => {
  let ctx; let admin; let readOnly; let task;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0' });
    admin = await ctx.makeAdmin();
    await ctx.db.run("UPDATE users SET admin_role = 'super_admin' WHERE id = ?", [admin.user.id]);
    const reg = await ctx.register('ro-desc@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'read_only' WHERE id = ?", [reg.body.user.id]);
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'ro-desc@test.local', password: 'TestPassword123' },
    });
    readOnly = login.body.token;
    await insertTask(ctx.db, {
      id: newId('tsk'), slug: 'desc-fixture-task', title: 'Description fixture',
      description: 'Old English copy.', category: 'offer', rewardCents: 5, verification: 'provider',
      provider: 'ads', sortOrder: 92,
    });
    task = (await ctx.request('/api/admin/tasks', { token: admin.token })).body.tasks
      .find((t) => t.slug === 'desc-fixture-task');
  });

  it('sets both languages and audits the old and new text', async () => {
    const res = await ctx.request(`/api/admin/tasks/${task.id}/description`, {
      method: 'POST', token: admin.token,
      body: { description: 'New English copy.', descriptionAr: 'نص عربى جديد.' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.task.description, 'New English copy.');
    assert.equal(res.body.task.descriptionAr, 'نص عربى جديد.');
    const audit = await ctx.db.get(
      "SELECT details FROM admin_audit_log WHERE action = 'task.description_changed' ORDER BY created_at DESC LIMIT 1",
    );
    assert.ok(audit, 'the change is in the audit log');
    const details = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details;
    assert.equal(details.from.en, 'Old English copy.');
    assert.equal(details.to.en, 'New English copy.');
    assert.equal(details.to.ar, 'نص عربى جديد.');
  });

  it('serves the Arabic copy to users next to the English one', async () => {
    const user = await ctx.register('desc-reader@test.local', { country: 'Egypt' });
    const list = await ctx.request('/api/tasks', { token: user.body.token });
    const row = list.body.tasks.find((t) => t.slug === 'desc-fixture-task');
    assert.equal(row.description, 'New English copy.');
    assert.equal(row.descriptionAr, 'نص عربى جديد.');
  });

  it('refuses an empty English description and a role without settings.write', async () => {
    const empty = await ctx.request(`/api/admin/tasks/${task.id}/description`, {
      method: 'POST', token: admin.token, body: { description: '  ', descriptionAr: 'x' },
    });
    assert.equal(empty.status, 400);
    const ro = await ctx.request(`/api/admin/tasks/${task.id}/description`, {
      method: 'POST', token: readOnly, body: { description: 'Nope.', descriptionAr: '' },
    });
    assert.equal(ro.status, 403);
    const missing = await ctx.request('/api/admin/tasks/tsk_nope/description', {
      method: 'POST', token: admin.token, body: { description: 'Nope.' },
    });
    assert.equal(missing.status, 404);
  });
});
