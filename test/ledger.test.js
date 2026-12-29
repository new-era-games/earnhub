import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { postLedgerEntry, getBalance } from '../src/services/ledger.js';

describe('ledger: the only source of balance truth', () => {
  let ctx; let userId;
  before(async () => {
    ctx = await makeApp();
    const res = await ctx.register('ledger@test.local');
    userId = res.body.user.id;
  });

  it('starts a new account at zero', async () => {
    assert.equal(await getBalance(ctx.db, userId), 0);
  });

  it('credits the balance from a ledger entry', async () => {
    await postLedgerEntry(ctx.db, {
      userId, kind: 'task_reward', amountCents: 120, idempotencyKey: 'k-credit-1',
    });
    assert.equal(await getBalance(ctx.db, userId), 120);
  });

  it('never double-posts the same idempotency key', async () => {
    const first = await postLedgerEntry(ctx.db, {
      userId, kind: 'task_reward', amountCents: 50, idempotencyKey: 'k-dupe',
    });
    const second = await postLedgerEntry(ctx.db, {
      userId, kind: 'task_reward', amountCents: 50, idempotencyKey: 'k-dupe',
    });
    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    const count = await ctx.db.get('SELECT COUNT(*) AS n FROM ledger_entries WHERE idempotency_key = ?', ['k-dupe']);
    assert.equal(Number(count.n), 1);
    assert.equal(await getBalance(ctx.db, userId), 170);
  });

  it('keeps balance equal to the sum of entries after many postings', async () => {
    for (let i = 0; i < 5; i += 1) {
      await postLedgerEntry(ctx.db, {
        userId, kind: 'task_reward', amountCents: 10, idempotencyKey: `k-sum-${i}`,
      });
    }
    const row = await ctx.db.get('SELECT SUM(amount_cents) AS total FROM ledger_entries WHERE user_id = ?', [userId]);
    assert.equal(await getBalance(ctx.db, userId), Number(row.total));
    assert.equal(await getBalance(ctx.db, userId), 220);
  });

  it('rejects updates: the ledger is append-only', async () => {
    await assert.rejects(
      () => ctx.db.run('UPDATE ledger_entries SET amount_cents = 999999 WHERE idempotency_key = ?', ['k-credit-1']),
      /append-only/,
    );
  });

  it('rejects deletes: the ledger is append-only', async () => {
    await assert.rejects(
      () => ctx.db.run('DELETE FROM ledger_entries WHERE idempotency_key = ?', ['k-credit-1']),
      /append-only/,
    );
  });

  it('blocks an overdraft in the database itself', async () => {
    await assert.rejects(
      () => ctx.db.run(
        `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, idempotency_key, created_at)
         VALUES ('le_raw', ?, 'withdrawal_hold', -100000, 'k-overdraft', ?)`,
        [userId, new Date().toISOString()],
      ),
      /insufficient_funds/,
    );
  });

  it('maps an overdraft attempt to a 409 INSUFFICIENT_FUNDS error', async () => {
    await assert.rejects(
      () => postLedgerEntry(ctx.db, {
        userId, kind: 'withdrawal_hold', amountCents: -99999, idempotencyKey: 'k-overdraft-2',
      }),
      (err) => err.status === 409 && err.code === 'INSUFFICIENT_FUNDS',
    );
    assert.equal(await getBalance(ctx.db, userId), 220);
  });

  it('rejects a non-integer amount', async () => {
    await assert.rejects(
      () => postLedgerEntry(ctx.db, { userId, kind: 'task_reward', amountCents: 10.5, idempotencyKey: 'k-float' }),
      (err) => err.status === 400,
    );
  });

  it('rejects a zero amount', async () => {
    await assert.rejects(
      () => postLedgerEntry(ctx.db, { userId, kind: 'task_reward', amountCents: 0, idempotencyKey: 'k-zero' }),
      (err) => err.status === 400,
    );
  });

  it('rejects an unknown ledger kind', async () => {
    await assert.rejects(
      () => postLedgerEntry(ctx.db, { userId, kind: 'free_money', amountCents: 10, idempotencyKey: 'k-kind' }),
      (err) => err.status === 400,
    );
  });

  it('survives five concurrent posts of the same key with one entry', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => postLedgerEntry(ctx.db, {
      userId, kind: 'task_reward', amountCents: 7, idempotencyKey: 'k-race',
    })));
    const inserted = results.filter((r) => !r.duplicate).length;
    assert.equal(inserted, 1);
    const row = await ctx.db.get('SELECT COUNT(*) AS n FROM ledger_entries WHERE idempotency_key = ?', ['k-race']);
    assert.equal(Number(row.n), 1);
    assert.equal(await getBalance(ctx.db, userId), 227);
  });

  it('has no balance column on users (balance can never drift)', async () => {
    const cols = await ctx.db.all("PRAGMA table_info('users')");
    assert.equal(cols.some((c) => /balance/i.test(c.name)), false);
  });
});
