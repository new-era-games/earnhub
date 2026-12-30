import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { nowIso } from '../db/repo.js';
import { postLedgerEntry } from './ledger.js';
import { flagActivity } from './fraud.js';

/**
 * Pending -> available for provider rewards.
 *
 * A provider conversion is held in the pending bucket when it arrives. Offerwall.GG
 * settles NET30 after the month closes, and offers on longer terms are held up to
 * 62 days after the month ends, so 62 days is the earliest a reward can be treated
 * as settled. It is not a guarantee of collection: a reversal can still arrive
 * later and is deducted then, which is why a released reward can be cancelled
 * afterwards and a balance may go negative.
 *
 * The rules this enforces:
 *   - only a provider credit still sitting in pending is released;
 *   - a conversion with a reversal, a failed/unknown provider event, or any
 *     fraud flag on the user is left alone and reported for manual review;
 *   - the release is two ledger entries (out of pending, into available) with
 *     their own idempotency keys, so running the job twice releases once;
 *   - every release is an append-only entry: nothing is edited or deleted.
 */
// Fallback only. The live value comes from config.pendingHoldDays
// (PENDING_HOLD_DAYS), so the hold can change without touching this file.
export const DEFAULT_HOLD_DAYS = 62;

function cutoffIso(days, now = new Date()) {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** Everything that makes a pending reward unsafe to release automatically. */
export async function rewardReviewReason(db, entry) {
  const reversal = await db.get(
    `SELECT id FROM ledger_entries WHERE user_id = ? AND ref_id = ? AND kind IN ('reward_reversal','reward_pending') AND amount_cents < 0`,
    [entry.user_id, entry.ref_id],
  );
  if (reversal) return 'reversed';
  const failedEvent = await db.get(
    `SELECT id FROM provider_events WHERE provider_event_id LIKE ? AND processed = 0`,
    [`${entry.ref_id}:%`],
  );
  if (failedEvent) return 'unsettled-provider-event';
  const flagged = await db.get(
    `SELECT id FROM fraud_flags WHERE user_id = ? AND resolved = 0 LIMIT 1`, [entry.user_id],
  ).catch(() => null);
  if (flagged) return 'open-fraud-flag';
  const released = await db.get('SELECT id FROM ledger_entries WHERE idempotency_key = ?', [`release:${entry.id}:available`]);
  if (released) return 'already-released';
  return null;
}

async function moveToAvailable(db, entry, { createdBy }) {
  await postLedgerEntry(db, {
    userId: entry.user_id,
    kind: 'reward_release',
    amountCents: -Math.abs(entry.amount_cents),
    refType: 'reward_release',
    refId: entry.id,
    idempotencyKey: `release:${entry.id}:pending`,
    memo: `Pending reward released (conversion ${entry.ref_id ?? entry.id})`,
    createdBy,
  });
  return postLedgerEntry(db, {
    userId: entry.user_id,
    kind: 'reward_released',
    amountCents: Math.abs(entry.amount_cents),
    refType: 'reward_release',
    refId: entry.id,
    idempotencyKey: `release:${entry.id}:available`,
    memo: 'Reward available after the pending hold',
    createdBy,
  });
}

/**
 * Take a reward back the way it was given: out of pending while it is still
 * held, out of available once it has been released. Debits are never posted to
 * the wrong bucket, so a reversal can never create a negative available balance
 * from a reward the user could not spend yet.
 */
export async function debitRewardCredit(db, {
  creditEntry, amountCents, idempotencyKey, refType = 'reward_reversal', refId = null,
  memo = null, createdBy = 'system',
}) {
  const released = await db.get(
    'SELECT id FROM ledger_entries WHERE idempotency_key = ?', [`release:${creditEntry.id}:available`],
  );
  return postLedgerEntry(db, {
    userId: creditEntry.user_id,
    kind: released ? 'reward_reversal' : 'reward_pending',
    amountCents: -Math.abs(amountCents),
    refType,
    refId: refId ?? creditEntry.id,
    idempotencyKey,
    memo,
    createdBy,
  });
}

export async function releaseMatureRewards(db, { now = new Date(), olderThanDays = DEFAULT_HOLD_DAYS, limit = 200, createdBy = 'scheduler' } = {}) {
  if (!Number.isFinite(olderThanDays) || olderThanDays < 0) throw errors.badRequest('olderThanDays must be a non-negative number');
  const cutoff = cutoffIso(olderThanDays, now);
  const rows = await db.all(
    `SELECT * FROM ledger_entries
      WHERE kind = 'reward_pending' AND amount_cents > 0 AND created_at <= ?
      ORDER BY created_at LIMIT ?`, [cutoff, limit],
  );
  const released = [];
  const skipped = [];
  for (const entry of rows) {
    const reason = await rewardReviewReason(db, entry);
    if (reason) { skipped.push({ entryId: entry.id, refId: entry.ref_id, reason }); continue; }
    const out = await moveToAvailable(db, entry, { createdBy });
    released.push({ entryId: entry.id, refId: entry.ref_id, userId: entry.user_id, amountCents: Math.abs(entry.amount_cents), availableEntryId: out?.id ?? null });
  }
  return { cutoff, examined: rows.length, released, skipped };
}

export async function releaseOneReward(db, entryId, { createdBy = 'admin' } = {}) {
  const entry = await db.get(`SELECT * FROM ledger_entries WHERE id = ? AND kind = 'reward_pending' AND amount_cents > 0`, [entryId]);
  if (!entry) throw errors.notFound('No pending reward with that id');
  const reason = await rewardReviewReason(db, entry);
  if (reason && reason !== 'already-released') throw errors.conflict('REWARD_NOT_RELEASABLE', `This reward cannot be released: ${reason}`, { reason });
  if (reason === 'already-released') return { released: false, reason };
  const out = await moveToAvailable(db, entry, { createdBy });
  return { released: true, entryId, availableEntryId: out?.id ?? null };
}

/** Cancel a reward: out of pending if it is still held, otherwise out of available. */
export async function cancelReward(db, entryId, { createdBy = 'admin', reason = null } = {}) {
  const entry = await db.get(`SELECT * FROM ledger_entries WHERE id = ? AND kind = 'reward_pending' AND amount_cents > 0`, [entryId]);
  if (!entry) throw errors.notFound('No pending reward with that id');
  const released = await db.get('SELECT id FROM ledger_entries WHERE idempotency_key = ?', [`release:${entry.id}:available`]);
  const already = await db.get('SELECT id FROM ledger_entries WHERE idempotency_key = ?', [`cancel:${entry.id}`]);
  if (already) return { cancelled: false, reason: 'already-cancelled' };
  await postLedgerEntry(db, {
    userId: entry.user_id,
    kind: released ? 'reward_reversal' : 'reward_pending',
    amountCents: -Math.abs(entry.amount_cents),
    refType: 'reward_cancel',
    refId: entry.ref_id ?? entry.id,
    idempotencyKey: `cancel:${entry.id}`,
    memo: reason ? `Reward cancelled: ${reason}` : 'Reward cancelled by an admin',
    createdBy,
  });
  await flagActivity(db, { userId: entry.user_id, kind: 'reward_cancelled', severity: 'info', details: { entryId, reason } });
  return { cancelled: true, entryId, from: released ? 'available' : 'pending' };
}
