import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

describe('user platform: notifications, support, settings, FAQ', () => {
  let ctx; let token; let admin;

  before(async () => {
    ctx = await makeApp({});
    const reg = await ctx.register('platform@test.local');
    token = reg.body.token;
    admin = await ctx.makeAdmin();
  });

  const auth = () => ({ token });

  it('starts with no notifications', async () => {
    const res = await ctx.request('/api/notifications', auth());
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.notifications, []);
    assert.equal(res.body.unread, 0);
  });

  it('notifies the user when a reward is really posted', async () => {
    // The onboarding task needs a country before it can be claimed.
    const profile = await ctx.request('/api/me', { method: 'PATCH', token, body: { country: 'Egypt' } });
    assert.equal(profile.status, 200);
    const tasks = await ctx.request('/api/tasks', auth());
    const task = tasks.body.tasks.find((t) => !t.completed && t.verification === 'server');
    const claim = await ctx.request(`/api/tasks/${task.id}/claim`, {
      method: 'POST', token, body: { idempotencyKey: 'ntf-key-0001' },
    });
    assert.equal(claim.status, 201);

    const res = await ctx.request('/api/notifications', auth());
    assert.equal(res.body.unread, 1);
    assert.equal(res.body.notifications[0].kind, 'reward');
    assert.match(res.body.notifications[0].title, /Reward posted/);
  });

  it('does not notify twice for the same claim', async () => {
    const tasks = await ctx.request('/api/tasks', auth());
    const task = tasks.body.tasks.find((t) => t.completed);
    await ctx.request(`/api/tasks/${task.id}/claim`, {
      method: 'POST', token, body: { idempotencyKey: 'ntf-key-0001' },
    });
    const res = await ctx.request('/api/notifications', auth());
    assert.equal(res.body.unread, 1);
  });

  it('marks one notification read and then all of them', async () => {
    const list = await ctx.request('/api/notifications', auth());
    const id = list.body.notifications[0].id;
    const read = await ctx.request(`/api/notifications/${id}/read`, { method: 'POST', token });
    assert.equal(read.status, 200);
    assert.equal(read.body.unread, 0);
    const all = await ctx.request('/api/notifications/read-all', { method: 'POST', token });
    assert.equal(all.body.unread, 0);
  });

  it('keeps notifications private to their user', async () => {
    const other = await ctx.register('other@test.local');
    const res = await ctx.request('/api/notifications', { token: other.body.token });
    assert.equal(res.body.notifications.length, 0);
  });

  it('opens a support ticket with a reference number', async () => {
    const res = await ctx.request('/api/support/tickets', {
      method: 'POST', token,
      body: { category: 'missing_reward', subject: 'Missing survey reward', message: 'I finished survey 123 but nothing was credited.' },
    });
    assert.equal(res.status, 201);
    assert.match(res.body.ticket.reference, /^EH-[A-Z0-9]{6}$/);
    assert.equal(res.body.ticket.status, 'open');
  });

  it('rejects a ticket with a bad category or short message', async () => {
    const bad = await ctx.request('/api/support/tickets', {
      method: 'POST', token, body: { category: 'nonsense', subject: 'Hello there', message: 'long enough message' },
    });
    assert.equal(bad.status, 400);
    const short = await ctx.request('/api/support/tickets', {
      method: 'POST', token, body: { category: 'other', subject: 'Hello there', message: 'short' },
    });
    assert.equal(short.status, 400);
  });

  it('lets the user add a follow-up message', async () => {
    const list = await ctx.request('/api/support/tickets', auth());
    const ticketId = list.body.tickets[0].id;
    const res = await ctx.request(`/api/support/tickets/${ticketId}/messages`, {
      method: 'POST', token, body: { message: 'Adding the offer id: 4321' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.messages.length, 2);
  });

  it('hides another user ticket', async () => {
    const other = await ctx.register('nosy@test.local');
    const list = await ctx.request('/api/support/tickets', auth());
    const ticketId = list.body.tickets[0].id;
    const res = await ctx.request(`/api/support/tickets/${ticketId}`, { token: other.body.token });
    assert.equal(res.status, 404);
  });

  it('lets an admin reply and notifies the user', async () => {
    const list = await ctx.request('/api/support/tickets', auth());
    const ticketId = list.body.tickets[0].id;
    const before = await ctx.request('/api/notifications', auth());

    const forbidden = await ctx.request(`/api/admin/support/tickets/${ticketId}/messages`, {
      method: 'POST', token, body: { message: 'not allowed' },
    });
    assert.equal(forbidden.status, 403);

    const res = await ctx.request(`/api/admin/support/tickets/${ticketId}/messages`, {
      method: 'POST', token: admin.token, body: { message: 'We checked the provider callback; the reward is pending.' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ticket.status, 'awaiting_user');

    const after = await ctx.request('/api/notifications', auth());
    assert.equal(after.body.unread, before.body.unread + 1);
    assert.equal(after.body.notifications[0].kind, 'support');
  });

  it('lets an admin list and resolve tickets', async () => {
    const list = await ctx.request('/api/admin/support/tickets', { token: admin.token });
    assert.equal(list.status, 200);
    assert.ok(list.body.tickets.length >= 1);
    const id = list.body.tickets[0].id;
    const closed = await ctx.request(`/api/admin/support/tickets/${id}/status`, {
      method: 'POST', token: admin.token, body: { status: 'resolved' },
    });
    assert.equal(closed.body.status, 'resolved');
  });

  it('defaults settings to English, account notifications on, marketing consent off', async () => {
    const res = await ctx.request('/api/settings', auth());
    assert.deepEqual(res.body.settings, {
      language: 'en', emailNotifications: true, marketingConsent: false, updatedAt: null,
    });
  });

  it('updates language and keeps marketing consent separate', async () => {
    const res = await ctx.request('/api/settings', {
      method: 'PATCH', token, body: { language: 'ar' },
    });
    assert.equal(res.body.settings.language, 'ar');
    assert.equal(res.body.settings.marketingConsent, false);

    const opted = await ctx.request('/api/settings', {
      method: 'PATCH', token, body: { marketingConsent: true },
    });
    assert.equal(opted.body.settings.marketingConsent, true);
    assert.equal(opted.body.settings.language, 'ar');
  });

  it('refuses an unknown language', async () => {
    const res = await ctx.request('/api/settings', {
      method: 'PATCH', token, body: { language: 'fr' },
    });
    assert.equal(res.status, 400);
  });

  it('serves the FAQ in both languages with the same entries', async () => {
    const en = await ctx.request('/api/faq?lang=en');
    const ar = await ctx.request('/api/faq?lang=ar');
    assert.equal(en.status, 200);
    assert.ok(en.body.entries.length >= 6);
    assert.deepEqual(en.body.entries.map((e) => e.id), ar.body.entries.map((e) => e.id));
    assert.match(ar.body.entries[0].question, /[\u0600-\u06FF]/);
    assert.equal(/[\u0600-\u06FF]/.test(en.body.entries[0].question), false);
  });

  it('requires a session for the private endpoints', async () => {
    for (const path of ['/api/notifications', '/api/support/tickets', '/api/settings']) {
      const res = await ctx.request(path);
      assert.equal(res.status, 401, path);
    }
  });
});
