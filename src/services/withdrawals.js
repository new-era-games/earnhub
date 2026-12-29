import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { insertWithdrawal, getBalanceCents, getWithdrawal, setWithdrawalDecision, nowIso } from '../db/repo.js';
import { postLedgerEntry } from './ledger.js';
import { flagActivity } from './fraud.js';

/**
 * Withdrawals are gated behind an explicit feature flag AND a payout provider.
 * In Phase 1 no payout provider exists, so the endpoint refuses and writes
 * nothing: there is no way to simulate a payment.
 */
export async function createWithdrawal(ctx, user, input) {
  const { db, config } = ctx;
  if (!config.withdrawalsEnabled) {
    throw errors.conflict(
      'WITHDRAWALS_DISABLED',
      'Withdrawals are not enabled yet: no payout provider is connected. No request was created and no money moved.',
    );
  }
  const amountCents = Number(input.amountCents);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw errors.badRequest('amountCents must be a positive integer');
  }
  if (amountCents < config.minWithdrawalCents) {
    throw errors.badRequest(`Minimum withdrawal is ${config.minWithdrawalCents} cents`);
  }
  const method = String(input.method || '').trim();
  const destination = String(input.destination || '').trim();
  if (method.length < 3 || destination.length < 4) {
    throw errors.badRequest('Payout method and destination are required');
  }

  const balance = await getBalanceCents(db, user.id);
  if (amountCents > balance) {
    throw errors.conflict('INSUFFICIENT_FUNDS', 'Withdrawal is larger than the available balance', {
      balanceCents: balance,
    });
  }

  const id = newId('wd');
  const createdAt = nowIso();
  // Reserve the funds immediately with an append-only debit.
  const { entry } = await postLedgerEntry(db, {
    userId: user.id,
    kind: 'withdrawal_hold',
    amountCents: -amountCents,
    refType: 'withdrawal',
    refId: id,
    idempotencyKey: `withdrawal:${id}`,
    memo: 'Withdrawal request hold',
  });
  await insertWithdrawal(db, {
    id, userId: user.id, amountCents, method, destination,
    status: 'pending_review', holdEntryId: entry.id, createdAt,
  });
  await flagActivity(db, {
    userId: user.id, kind: 'withdrawal_requested', severity: 'info',
    details: { withdrawalId: id, amountCents }, ip: ctx.ip ?? null,
  });
  return getWithdrawal(db, id);
}

/**
 * An admin can approve a request for manual payout or reject it.
 * Approving NEVER moves money: it only marks the request as awaiting a payout
 * the platform cannot perform yet. Rejecting releases the hold through the ledger.
 */
export async function decideWithdrawal(ctx, admin, withdrawalId, decision, note) {
  const { db } = ctx;
  const request = await getWithdrawal(db, withdrawalId);
  if (!request) throw errors.notFound('Withdrawal request not found');
  if (request.status !== 'pending_review') {
    throw errors.conflict('ALREADY_DECIDED', 'This request has already been decided', { status: request.status });
  }
  if (!['approve', 'reject'].includes(decision)) throw errors.badRequest('decision must be approve or reject');

  if (decision === 'approve') {
    await setWithdrawalDecision(db, withdrawalId, {
      status: 'approved_pending_payout',
      decisionBy: admin.id,
      decisionAt: nowIso(),
      note: note || 'Approved for manual payout (no payout provider connected)',
    });
  } else {
    await postLedgerEntry(db, {
      userId: request.user_id,
      kind: 'withdrawal_reversal',
      amountCents: Number(request.amount_cents),
      refType: 'withdrawal',
      refId: withdrawalId,
      idempotencyKey: `withdrawal-reversal:${withdrawalId}`,
      memo: 'Withdrawal rejected: hold released',
      createdBy: admin.id,
    });
    await setWithdrawalDecision(db, withdrawalId, {
      status: 'rejected',
      decisionBy: admin.id,
      decisionAt: nowIso(),
      note: note || 'Rejected',
    });
  }
  return getWithdrawal(db, withdrawalId);
}
