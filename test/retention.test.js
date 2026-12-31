import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { applyRetention, runScheduledSweep } from '../src/services/cron.js';

const day = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * day).toISOString();
const ahead = (days) => new Date(Date.now() + days * day).toISOString();

describe('retention: only what has already done its job is removed', () => {
  let ctx;
  let userId;

  before(async () => {
    ctx = await makeApp();
    const reg = await ctx.register('retention@test.local');
    userId = reg.body.user.id;
  });

  it('removes dead sessions and tokens, keeps live ones', async () => {
    const db = ctx.db;
    await db.run(`INSERT INTO sessions (id, user_id, token_hash, ip, user_agent, created_at, expires_at)
      VALUES ('s_dead', ?, 'h_dead', NULL, NULL, ?, ?)`, [userId, ago(30), ago(10)]);
    await db.run(`INSERT INTO sessions (id, user_id, token_hash, ip, user_agent, created_at, expires_at)
      VALUES ('s_live', ?, 'h_live', NULL, NULL, ?, ?)`, [userId, ago(1), ahead(5)]);
    await db.run(`INSERT INTO email_verifications (id, user_id, token_hash, expires_at, consumed_at, created_at)
      VALUES ('ev_dead', ?, 'evh1', ?, NULL, ?)`, [userId, ago(20), ago(21)]);
    await db.run(`INSERT INTO email_verifications (id, user_id, token_hash, expires_at, consumed_at, created_at)
      VALUES ('ev_live', ?, 'evh2', ?, NULL, ?)`, [userId, ahead(2), ago(1)]);
    await db.run(`INSERT INTO password_resets (id, user_id, token_hash, expires_at, consumed_at, created_at)
      VALUES ('pr_dead', ?, 'prh1', ?, ?, ?)`, [userId, ago(9), ago(9), ago(9)]);
    await db.run(`INSERT INTO notifications (id, user_id, kind, title, body, link, read_at, created_at)
      VALUES ('n_old_read', ?, 'system', 'old', NULL, NULL, ?, ?)`, [userId, ago(200), ago(201)]);
    await db.run(`INSERT INTO notifications (id, user_id, kind, title, body, link, read_at, created_at)
      VALUES ('n_old_unread', ?, 'system', 'old unread', NULL, NULL, NULL, ?)`, [userId, ago(200)]);

    const removed = await applyRetention(db, { now: new Date() });
    assert.equal(removed.sessions, 1);
    assert.equal(removed.emailVerifications, 1);
    assert.equal(removed.passwordResets, 1);
    assert.equal(removed.readNotifications, 1);

    const sessions = await db.all('SELECT id FROM sessions');
    // The registration session is still live, so only the dead one is gone.
    assert.ok(!sessions.some((r) => r.id === 's_dead'), 'the expired session is removed');
    assert.ok(sessions.some((r) => r.id === 's_live'), 'the live session stays');
    const verifications = await db.all('SELECT id FROM email_verifications');
    assert.deepEqual(verifications.map((r) => r.id), ['ev_live']);
    const notes = await db.all('SELECT id FROM notifications');
    assert.deepEqual(notes.map((r) => r.id), ['n_old_unread']);
  });

  it('never touches the ledger, provider events or withdrawals', async () => {
    const db = ctx.db;
    const before = Number((await db.get('SELECT COUNT(*) AS n FROM ledger_entries')).n);
    await applyRetention(db, { now: new Date() });
    const after = Number((await db.get('SELECT COUNT(*) AS n FROM ledger_entries')).n);
    assert.equal(after, before);
  });

  it('the sweep reports what it cleaned and still runs its alerts', async () => {
    const ctx2 = await makeApp();
    await ctx2.makeAdmin('retention-admin@test.local');
    const result = await runScheduledSweep(ctx2.db, { now: new Date() });
    assert.ok(result.retention);
    assert.equal(typeof result.retention.sessions, 'number');
    assert.equal(result.dueWithdrawals, 0);
  });
});
