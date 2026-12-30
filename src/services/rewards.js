import { errors } from '../core/errors.js';
import { postLedgerEntry } from './ledger.js';
import { flagActivity } from './fraud.js';
import { nowIso } from '../db/repo.js';

/**
 * Reward reversals and the money they depend on.
 *
 * Rewards are spendable as soon as they are confirmed, so the delay the owner
 * asked for sits on the payout, not on the reward. That makes one case
 * dangerous: a provider can reverse a conversion after the user has already
 * asked to withdraw the money it paid for.
 *
 * The rule here: a reversal is taken from the available balance, and if the
 * balance is short because funds are reserved in a queued withdrawal, that
 * withdrawal is reduced (or cancelled) first so the money it depended on is no
 * longer promised. The available balance is never left silently negative.
 */
export async function debitRewardCredit(db, {
  creditEntry, amountCents, idempotencyKey, refType = 'reward_reversal', refId = null,
  memo = null, createdBy = 'system',
}) {
  return postLedgerEntry(db, {
    userId: creditEntry.user_id,
    kind: 'reward_reversal',
    amountCents: -Math.abs(amountCents),
    refType,
    refId: refId ?? creditEntry.id,
    idempotencyKey,
    memo,
    createdBy,
  });
}

const OPEN_STATUSES = ['requested', 'pending_review', 'approved'];

/**
 * Free up reserved funds by reducing or cancelling queued withdrawals until the
 * available balance can absorb `amountCents`. Returns what it changed.
 */
export async function makeRoomForReversal(db, userId, amountCents) {
  const open = await db.all(
    `SELECT * FROM withdrawal_requests WHERE user_id = ? AND status IN (${OPEN_STATUSES.map(() => '?').join(',')})
      ORDER BY created_at ASC`, [userId, ...OPEN_STATUSES],
  );
  const changes = [];
  let freed = 0;
  for (const w of open) {
    if (freed >= amountCents) break;
    const need = amountCents - freed;
    const cut = Math.min(need, Number(w.amount_cents));
    if (cut <= 0) continue;
    await postLedgerEntry(db, {
      userId,
      kind: 'withdrawal_reserved_release',
      amountCents: -cut,
      refType: 'withdrawal_reduction',
      refId: w.id,
      idempotencyKey: `wd-reduce-reserved:${w.id}:${cut}`,
      memo: 'Reserved funds released because a provider reversed the reward behind them',
    });
    await postLedgerEntry(db, {
      userId,
      kind: 'withdrawal_hold',
      amountCents: cut,
      refType: 'withdrawal_reduction',
      refId: w.id,
      idempotencyKey: `wd-reduce-hold:${w.id}:${cut}`,
      memo: 'Withdrawal hold released for a provider reversal',
    });
    const remaining = Number(w.amount_cents) - cut;
    // amount_cents has a CHECK (> 0): a fully cancelled request keeps its
    // original figure for the record and its status says it was cancelled. The
    // ledger, not this row, is the truth about money.
    if (remaining === 0) {
      await db.run('UPDATE withdrawal_requests SET status = ?, decision_note = ?, updated_at = ? WHERE id = ?',
        ['cancelled', 'Cancelled: a provider reversed the reward this request depended on', nowIso(), w.id]);
    } else {
      await db.run('UPDATE withdrawal_requests SET amount_cents = ?, updated_at = ? WHERE id = ?',
        [remaining, nowIso(), w.id]);
    }
    await flagActivity(db, {
      userId, kind: 'withdrawal_reduced_for_reversal', severity: 'high',
      details: { withdrawalId: w.id, reducedBy: cut, remaining },
    });
    changes.push({ withdrawalId: w.id, reducedBy: cut, remaining });
    freed += cut;
  }
  return { freed, changes };
}

/**
 * Take a reversed reward back safely: make room in the balance first, then
 * debit. If even after cancelling every queued withdrawal the balance is short,
 * the debit is capped at what the user actually has and the shortfall is
 * recorded for manual review instead of creating a silent negative balance.
 */
export async function reverseRewardSafely(db, { userId, amountCents, idempotencyKey, refType, refId, memo, createdBy }) {
  const room = await makeRoomForReversal(db, userId, Math.abs(amountCents));
  const row = await db.get('SELECT 1 AS ok');
  const balance = Number((await db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS c FROM ledger_entries WHERE user_id = ?
      AND kind IN ('task_reward','offer_reward','survey_reward','ad_reward','referral_reward',
                   'admin_adjustment','reward_released','reward_reversal','withdrawal_reversal','withdrawal_hold')`,
    [userId])).c);
  const wanted = Math.abs(amountCents);
  const debit = Math.min(wanted, Math.max(0, balance));
  if (debit === 0) {
    await flagActivity(db, {
      userId, kind: 'reversal_shortfall', severity: 'high',
      details: { wanted, balance, refId, note: 'nothing left to take; needs manual review' },
    });
    return { debited: 0, shortfall: wanted, room };
  }
  const entry = await postLedgerEntry(db, {
    userId, kind: 'reward_reversal', amountCents: -debit,
    refType, refId, idempotencyKey, memo, createdBy,
  });
  if (debit < wanted) {
    await flagActivity(db, {
      userId, kind: 'reversal_shortfall', severity: 'high',
      details: { wanted, debited: debit, shortfall: wanted - debit, refId, note: 'manual review required' },
    });
  }
  return { debited: debit, shortfall: Math.max(0, wanted - debit), entryId: entry?.id ?? null, room };
}
