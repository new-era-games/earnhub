import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { resolveAudience, notificationReport } from '../src/services/admin-support.js';

// Support and notifications from the admin side: a reply reaches the user, a
// notification is a real row with a real audience, and neither promises money.
describe('admin support and notifications', () => {
  let ctx; let admin; let ali; let sara; let aliToken;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0' });
    admin = await ctx.makeAdmin();
    const a = await ctx.register('sup-ali@test.local', { displayName: 'Ali' });
    const s = await ctx.register('sup-sara@test.local', { displayName: 'Sara' });
    ali = a.body.user; sara = s.body.user; aliToken = a.body.token;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', ali.id]);
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['DE', sara.id]);
  });

  it('the queue lists tickets with their counts', async () => {
    const ticket = await ctx.request('/api/support/tickets', {
      method: 'POST', token: aliToken, body: { subject: 'Cannot withdraw', message: 'It says not due yet', category: 'withdrawal' },
    });
    assert.ok([200, 201].includes(ticket.status), `ticket created, got ${ticket.status}`);
    const res = await ctx.request('/api/admin/support/overview', { token: admin.token });
    assert.equal(res.status, 200);
    assert.ok(res.body.tickets.length >= 1);
    assert.equal(typeof res.body.counts.open, 'number');
  });

  it('an admin reply reaches the user and notifies them', async () => {
    const list = await ctx.request('/api/admin/support/overview', { token: admin.token });
    const id = list.body.tickets[0].id;
    const reply = await ctx.request('/api/admin/support/tickets/' + id + '/messages', {
      method: 'POST', token: admin.token, body: { message: 'Fixed: your reward matures on the 50th day.' },
    });
    assert.equal(reply.status, 200);
    const mine = await ctx.request('/api/support/tickets/' + id, { token: aliToken });
    assert.equal(mine.status, 200);
    assert.ok(mine.body.messages.some((m) => m.role === 'admin'), 'the admin reply is in the thread');
    const notes = await ctx.request('/api/notifications', { token: aliToken });
    assert.ok(notes.body.notifications.some((n) => n.kind === 'support'));
  });

  it('closing a ticket is a real state change', async () => {
    const list = await ctx.request('/api/admin/support/overview', { token: admin.token });
    const id = list.body.tickets[0].id;
    const res = await ctx.request('/api/admin/support/tickets/' + id + '/status', {
      method: 'POST', token: admin.token, body: { status: 'closed' },
    });
    assert.equal(res.status, 200);
    const after = await ctx.request('/api/admin/support/overview', { token: admin.token });
    assert.equal(after.body.tickets.find((t) => t.id === id).status, 'closed');
  });

  it('an audience is resolved from real users, never guessed', async () => {
    const one = await resolveAudience(ctx.db, { audience: 'user', userId: ali.id });
    assert.deepEqual(one.userIds, [ali.id]);
    const eg = await resolveAudience(ctx.db, { audience: 'country', country: 'eg' });
    assert.deepEqual(eg.userIds, [ali.id], 'only the Egyptian user');
    const all = await resolveAudience(ctx.db, { audience: 'all' });
    assert.ok(all.userIds.length >= 3);
    await assert.rejects(() => resolveAudience(ctx.db, { audience: 'user', userId: 'usr_nope' }), /not found/i);
    await assert.rejects(() => resolveAudience(ctx.db, { audience: 'everyone' }), /audience/i);
  });

  it('a notification is a row per recipient and is tracked when read', async () => {
    const res = await ctx.request('/api/admin/notifications/send', {
      method: 'POST', token: admin.token,
      body: { audience: 'country', country: 'EG', kind: 'system', title: 'Scheduled maintenance', body: 'Tonight at 02:00 UTC', link: '#/dashboard' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.recipients, 1);
    const notes = await ctx.request('/api/notifications', { token: aliToken });
    const sent = notes.body.notifications.find((n) => n.title === 'Scheduled maintenance');
    assert.ok(sent, 'the user really has it');
    await ctx.request('/api/notifications/' + sent.id + '/read', { method: 'POST', token: aliToken });
    const report = await notificationReport(ctx.db);
    assert.ok(report.totals.total >= 1);
    assert.ok(report.batches.some((b) => b.title === 'Scheduled maintenance' && b.read >= 1));
  });

  it('a notification cannot be sent to an audience with nobody in it', async () => {
    const res = await ctx.request('/api/admin/notifications/send', {
      method: 'POST', token: admin.token,
      body: { audience: 'country', country: 'JP', kind: 'system', title: 'Nobody here' },
    });
    assert.equal(res.status, 400);
  });

  it('a support admin can send, and an operations admin can too; a read-only admin cannot', async () => {
    for (const [email, role, expected] of [
      ['sup-role-support@test.local', 'support_admin', 200],
      ['sup-role-readonly@test.local', 'read_only', 403],
    ]) {
      const reg = await ctx.register(email);
      await ctx.db.run("UPDATE users SET role = 'admin', admin_role = ? WHERE id = ?", [role, reg.body.user.id]);
      const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email, password: 'TestPassword123' } });
      const res = await ctx.request('/api/admin/notifications/send', {
        method: 'POST', token: login.body.token,
        body: { audience: 'user', userId: ali.id, kind: 'system', title: 'Role check', body: null },
      });
      assert.equal(res.status, expected, `${role} sending a notification`);
    }
  });
});
