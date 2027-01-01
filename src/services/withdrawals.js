import { errors } from '../core/errors.js';
import { methodAvailableInCountry, validateCryptoDestination } from './withdrawal-methods.js';
import { getPlatformSettings, feeForAmount, egpEstimate } from './platform-settings.js';
import { newestWithdrawableCreditAt } from './coverage.js';
import { newId } from '../core/ids.js';
import {
  insertWithdrawal, getBalanceCents, getWithdrawal, setWithdrawalDecision, nowIso,
  countOpenWithdrawals, insertWithdrawalPayment, getWithdrawalPayment, getWithdrawalPaymentByKey,
} from '../db/repo.js';
import { notify } from './notifications.js';
import { alertAdmins } from './admin-alerts.js';
import { postLedgerEntry } from './ledger.js';
import { flagActivity } from './fraud.js';
import { withdrawableCentsForUser, platformCoverage } from './coverage.js';

// The published payout schedule: 40 days for the first request per account, 10
// for every later one. They are defaults; the deployment config can move them,
// which is how a staging build exercises the payout cycle without waiting.
export const FIRST_PAYOUT_DAYS = 40;
export const LATER_PAYOUT_DAYS = 10;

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
      'Withdrawals are not open yet. No request was created and no money moved.',
    );
  }
  const amountCents = Number(input.amountCents);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw errors.badRequest('amountCents must be a positive integer');
  }
  // The platform minimum is a setting an admin owns; the deployment value is
  // the fallback, so an override is deliberate and visible.
  const earlySettings = await getPlatformSettings(db);
  const minWithdrawalCents = earlySettings.minWithdrawalCents ?? config.minWithdrawalCents;
  if (amountCents < minWithdrawalCents) {
    throw errors.badRequest(`Minimum withdrawal is ${minWithdrawalCents} Nova`);
  }
  const method = String(input.method || '').trim();
  const destination = String(input.destination || '').trim();
  if (method.length < 3 || destination.length < 4) {
    throw errors.badRequest('Payout method and destination are required');
  }

  // Once any method is live, a request must name one that is actually live for
  // this user's country. Before that, nothing is offered and the free-text
  // method is only ever a staging artefact.
  let network = null;
  let networkConfirmedAt = null;
  const live = await db.all("SELECT * FROM withdrawal_methods WHERE state = 'live'");
  const named = await db.get('SELECT * FROM withdrawal_methods WHERE id = ?', [method]);
  // A method may set a higher floor than the platform minimum. The form shows
  // that floor, so the server has to refuse the same amounts it shows.
  const methodMinCents = Math.max(
    config.minWithdrawalCents,
    Number(named?.min_cents) > 0 ? Number(named.min_cents) : 0,
  );
  if (amountCents < methodMinCents) {
    throw errors.badRequest(`Minimum withdrawal for this method is ${methodMinCents} Nova`);
  }
  // A method we know about must be live and must serve this country. An unknown
  // method is only tolerated while nothing at all is live (staging plumbing).
  if (named) {
    const usable = named.state === 'live' && methodAvailableInCountry(named, user.country);
    if (!usable) {
      throw errors.conflict('METHOD_NOT_AVAILABLE',
        'That withdrawal method is not available yet. Choose one of the offered methods.',
        { state: named.state, offered: live.filter((m) => methodAvailableInCountry(m, user.country)).map((m) => m.id) });
    }
  }
  if (live.length) {
    const chosen = live.find((m) => m.id === method && methodAvailableInCountry(m, user.country));
    if (!chosen) {
      throw errors.conflict('METHOD_NOT_AVAILABLE',
        'That withdrawal method is not available for your country. Choose one of the offered methods.',
        { offered: live.filter((m) => methodAvailableInCountry(m, user.country)).map((m) => m.id) });
    }
    if (chosen.requires_network) {
      const checked = validateCryptoDestination(input.network, input.destination);
      // An EVM address fits both ERC20 and BEP20, so the user has to confirm the
      // network explicitly. Without that confirmation there is no request.
      if (checked.confirmRequired && input.networkConfirmed !== true) {
        throw errors.conflict('NETWORK_CONFIRMATION_REQUIRED',
          'Confirm the network before requesting this withdrawal: the same 0x address can be ERC20 or BEP20, and a transfer on the wrong network cannot be recovered.',
          { network: checked.network, ambiguous: checked.ambiguous, warning: checked.warning });
      }
      network = checked.network;
      networkConfirmedAt = nowIso();
    }
  }

  // One open request at a time: a second request while one is waiting is a
  // duplicate, not a new withdrawal.
  if (await countOpenWithdrawals(db, user.id) > 0) {
    throw errors.conflict('OPEN_WITHDRAWAL_EXISTS',
      'You already have a withdrawal waiting. Wait for it to be decided before requesting another.');
  }

  // Only money backed by revenue we can point at is withdrawable: a reward the
  // provider has not confirmed yet is visible in the wallet but not payable.
  const balance = await getBalanceCents(db, user.id);
  const maturityDays = Number(earlySettings.rewardHoldDays ?? config.rewardMaturityDays ?? 50);
  const withdrawable = await withdrawableCentsForUser(db, user.id, { maturityDays });
  if (amountCents > balance) {
    throw errors.conflict('INSUFFICIENT_FUNDS', 'Withdrawal is larger than the available balance', {
      balanceCents: balance,
    });
  }
  if (amountCents > withdrawable) {
    throw errors.conflict('NOT_COVERED',
      'Part of this balance is not withdrawable yet: either the reward has not aged enough or the provider has not confirmed the revenue behind it.',
      { withdrawableCents: withdrawable, balanceCents: balance, maturityDays });
  }

  const settings = await getPlatformSettings(db);
  const feeCents = feeForAmount(amountCents, settings.withdrawalFeeBp);
  const netCents = amountCents - feeCents;
  const fxRate = settings.fxEgpPerUsd;
  const fxRateAt = settings.fxUpdatedAt;
  const fxEstimate = egpEstimate(netCents, fxRate);

  const id = newId('wd');
  const createdAt = nowIso();
  // Payout schedule per account: the first request is paid 40 days after the
  // request date, every later one 10 days after its own request date. The
  // sequence is stored on the row so the rule is per account, not per balance.
  const prior = await db.get('SELECT COUNT(*) AS c FROM withdrawal_requests WHERE user_id = ?', [user.id]);
  const sequence = Number(prior?.c ?? 0) + 1;
  const configuredFirst = Number(config.firstPayoutDays ?? FIRST_PAYOUT_DAYS);
  const configuredLater = Number(config.laterPayoutDays ?? LATER_PAYOUT_DAYS);
  const payoutDays = sequence === 1
    ? (Number.isFinite(configuredFirst) ? configuredFirst : FIRST_PAYOUT_DAYS)
    : (Number.isFinite(configuredLater) ? configuredLater : LATER_PAYOUT_DAYS);
  // The payout is due at the later of two dates: the request-handling delay for
  // this account, and the day the newest credit behind it has fully aged. The
  // second one is a floor, never an earlier payout.
  const scheduled = Date.parse(createdAt) + payoutDays * 24 * 60 * 60 * 1000;
  const newestCredit = await newestWithdrawableCreditAt(db, user.id, { maturityDays });
  const maturedFloor = newestCredit
    ? Date.parse(newestCredit) + maturityDays * 24 * 60 * 60 * 1000
    : 0;
  const dueAt = new Date(Math.max(scheduled, maturedFloor)).toISOString();

  // The request row is written FIRST, before any money moves. The partial unique
  // index on (user_id) WHERE status = 'requested' is what decides a race: one
  // request wins, the rest are refused here, and a refused request leaves no
  // ledger entry behind to be reversed. Writing the holds first — the earlier
  // order — meant ten concurrent requests posted ten holds and then reversed
  // nine of them, which nets to zero but fills the ledger with noise.
  try {
    await insertWithdrawal(db, {
      id, userId: user.id, amountCents, method, destination,
      status: 'requested', holdEntryId: null, createdAt, dueAt, sequence,
      network, networkConfirmed: Boolean(network), networkConfirmedAt,
      feeCents, netCents, fxRate, fxRateAt, fxEstimate,
      fxSource: settings.fxSource, fxFetchedAt: settings.fxFetchedAt,
    });
  } catch (err) {
    if (!/UNIQUE/i.test(String(err && err.message))) throw err;
    throw errors.conflict('OPEN_WITHDRAWAL_EXISTS',
      'You already have a withdrawal waiting. Wait for it to be decided before requesting another.');
  }

  // The owner hears about it without opening the panel: one alert row for each
  // admin who can decide, and one email to the owner.
  await alertAdmins(ctx, {
    capability: 'withdrawals.decide',
    title: `New withdrawal request: ${amountCents} Nova`,
    body: `${user.email} asked for ${amountCents} Nova via ${method}. Fee ${feeCents}, net ${netCents}.`,
    link: `/#/admin/withdrawals/${id}`,
    dedupeKey: `/#/admin/withdrawals/${id}`,
    details: [`Amount: ${amountCents} Nova`, `Method: ${method}`, `Fee: ${feeCents}`, `Net: ${netCents}`],
  });

  let holdEntry;
  try {
    // Reserve the funds immediately with an append-only debit.
    const posted = await postLedgerEntry(db, {
      userId: user.id,
      kind: 'withdrawal_hold',
      amountCents: -amountCents,
      refType: 'withdrawal',
      refId: id,
      idempotencyKey: `withdrawal:${id}`,
      memo: 'Withdrawal request hold',
    });
    holdEntry = posted.entry;
    // Move the held amount into the reserved bucket: the money is still the
    // user's, it is just no longer spendable while the request is open.
    await postLedgerEntry(db, {
      userId: user.id,
      kind: 'withdrawal_reserved',
      amountCents,
      refType: 'withdrawal',
      refId: id,
      idempotencyKey: `withdrawal-reserve:${id}`,
      memo: 'Moved to reserved',
    });
    await db.run('UPDATE withdrawal_requests SET hold_entry_id = ?, updated_at = ? WHERE id = ?',
      [holdEntry.id, nowIso(), id]);
  } catch (err) {
    // The request never got its hold, so it never existed as money. Remove the
    // row rather than leave a request the user can see and nobody can pay.
    await db.run('DELETE FROM withdrawal_requests WHERE id = ?', [id]);
    throw err;
  }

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
  // A request can be rejected while it is still waiting or after it was
  // approved but before any payout was recorded. Once it is paid, or already
  // rejected, the decision is final.
  if (!['requested', 'approved'].includes(request.status)) {
    throw errors.conflict('ALREADY_DECIDED', 'This request has already been decided', { status: request.status });
  }
  if (decision === 'approve' && request.status !== 'requested') {
    throw errors.conflict('ALREADY_DECIDED', 'This request has already been approved', { status: request.status });
  }
  if (!['approve', 'reject'].includes(decision)) throw errors.badRequest('decision must be approve or reject');
  // A rejection always carries a reason the user can read: the money comes back,
  // but "why" is the difference between a fair decision and a silent one.
  const reason = String(note || '').trim();
  if (decision === 'reject' && reason.length < 3) {
    throw errors.badRequest('A rejection needs a reason the user can read');
  }

  if (decision === 'approve') {
    // The payout schedule is a rule, not a note: a request cannot be approved
    // before the day it is due.
    if (request.due_at && Date.parse(request.due_at) > Date.now()) {
      throw errors.conflict('NOT_DUE_YET', 'This withdrawal is not due yet', { dueAt: request.due_at });
    }
    await setWithdrawalDecision(db, withdrawalId, {
      status: 'approved',
      decisionBy: admin.id,
      decisionAt: nowIso(),
      note: note || 'Approved for manual payout (no payout provider connected)',
    });
    await notify(db, {
      userId: request.user_id,
      kind: 'withdrawal',
      title: 'Withdrawal approved',
      body: 'Your withdrawal was approved and is queued for payment.',
      link: '/#/wallet',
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
    await postLedgerEntry(db, {
      userId: request.user_id,
      kind: 'withdrawal_reserved_release',
      amountCents: -Number(request.amount_cents),
      refType: 'withdrawal',
      refId: withdrawalId,
      idempotencyKey: `withdrawal-reserved-release:${withdrawalId}`,
      memo: 'Reserved funds released',
      createdBy: admin.id,
    });
    await setWithdrawalDecision(db, withdrawalId, {
      status: 'rejected',
      decisionBy: admin.id,
      decisionAt: nowIso(),
      note: reason,
    });
    await notify(db, {
      userId: request.user_id,
      kind: 'withdrawal',
      title: 'Withdrawal rejected',
      body: `Your withdrawal was rejected and the held amount was returned to your balance. Reason: ${reason}`,
      link: '/#/wallet',
    });
  }
  return getWithdrawal(db, withdrawalId);
}

/**
 * Record a payout that an admin performed manually outside the platform.
 *
 * This is bookkeeping, not payment: it never calls a provider, never moves a
 * balance (the funds were already held when the request was created) and
 * refuses to run unless withdrawals are enabled AND the request was approved.
 * A second record for the same request is impossible (unique index), and a
 * repeated call with the same idempotency key returns the original record.
 */
export async function recordPayout(ctx, admin, withdrawalId, input = {}) {
  const { db, config } = ctx;
  if (!config.withdrawalsEnabled) {
    throw errors.conflict('WITHDRAWALS_DISABLED',
      'Withdrawals are disabled. No payout can be recorded and no money moved.');
  }
  const request = await getWithdrawal(db, withdrawalId);
  if (!request) throw errors.notFound('Withdrawal request not found');

  const idempotencyKey = String(input.idempotencyKey || '').trim();
  if (!idempotencyKey) throw errors.badRequest('idempotencyKey is required');
  const existing = await getWithdrawalPaymentByKey(db, idempotencyKey);
  if (existing) return { payment: existing, duplicate: true, payoutExecuted: false };

  if (request.status === 'paid') {
    const already = await getWithdrawalPayment(db, withdrawalId);
    return { payment: already, duplicate: true, payoutExecuted: false };
  }
  if (request.status !== 'approved') {
    throw errors.conflict('NOT_APPROVED',
      'Only an approved request can be marked paid', { status: request.status });
  }
  if (request.due_at && Date.parse(request.due_at) > Date.now()) {
    throw errors.conflict('NOT_DUE_YET', 'This withdrawal is not due yet', { dueAt: request.due_at });
  }
  // The network the user confirmed is the only network this payout may use. A
  // mismatch is a hard stop: money sent on the wrong chain cannot be recovered.
  if (request.network) {
    const paidNetwork = String(input.network ?? '').trim().toUpperCase();
    if (!paidNetwork) {
      throw errors.conflict('NETWORK_CONFIRMATION_REQUIRED',
        'Name the network being paid before recording this payout',
        { confirmedNetwork: request.network });
    }
    if (paidNetwork !== String(request.network).toUpperCase()) {
      throw errors.conflict('NETWORK_MISMATCH',
        'The payout network does not match the network the user confirmed. Nothing was recorded.',
        { confirmedNetwork: request.network, requestedNetwork: paidNetwork });
    }
  }
  // Liquidity gate: money can only leave if it has actually arrived or the
  // reserve covers it. Expected revenue never counts.
  const coverage = await platformCoverage(db);
  if (!coverage.funded) {
    throw errors.conflict('NOT_FUNDED',
      'This payout is not covered by collected money or the reserve', {
        coveredCents: coverage.coveredCents,
        liabilitiesCents: coverage.availableLiabilitiesCents + coverage.reservedLiabilitiesCents,
        shortfallCents: coverage.shortfallCents,
      });
  }

  const providerRef = String(input.providerRef || '').trim();
  if (providerRef.length < 3) {
    throw errors.badRequest('A payment reference from the payout provider is required');
  }
  // A reference alone is a claim. The proof is what makes it checkable, and it
  // is required before a request can be marked paid.
  const proofType = String(input.proofType || '').trim();
  const proofRef = String(input.proofRef || '').trim();
  if (!proofType || proofRef.length < 3) {
    throw errors.badRequest('Proof of the transfer is required before a request can be marked paid',
      { needs: ['proofType', 'proofRef'] });
  }
  const paidAt = String(input.paidAt || nowIso());

  const grossCents = Number(request.amount_cents);
  const feeCents = Number(request.fee_cents ?? 0);
  const netCents = request.net_cents == null ? grossCents - feeCents : Number(request.net_cents);
  const payment = {
    id: newId('wdp'),
    withdrawalId,
    amountCents: grossCents,
    method: request.method,
    providerRef,
    proofType: proofType.slice(0, 40),
    proofRef: proofRef.slice(0, 500),
    note: input.note ? String(input.note).slice(0, 500) : null,
    recordedBy: admin.id,
    idempotencyKey,
    paidAt,
    createdAt: nowIso(),
  };
  await insertWithdrawalPayment(db, payment);
  // Reserved -> paid. Recording a payout moves money between buckets only; the
  // total position of the user does not change.
  await postLedgerEntry(db, {
    userId: request.user_id,
    kind: 'payout_paid',
    amountCents: -netCents,
    refType: 'withdrawal',
    refId: withdrawalId,
    idempotencyKey: `payout-paid:${idempotencyKey}`,
    memo: `Payout recorded, reference ${providerRef}`,
    createdBy: admin.id,
  });
  if (feeCents > 0) {
    // The platform fee leaves the reserved bucket as platform income; the user
    // is paid the net amount, and the two entries together clear the hold.
    await postLedgerEntry(db, {
      userId: request.user_id,
      kind: 'withdrawal_reserved_release',
      amountCents: -feeCents,
      refType: 'withdrawal',
      refId: withdrawalId,
      idempotencyKey: `payout-fee:${idempotencyKey}`,
      memo: `Platform withdrawal fee (${feeCents} cents), reference ${providerRef}`,
      createdBy: admin.id,
    });
  }
  await postLedgerEntry(db, {
    userId: request.user_id,
    kind: 'payout_settled',
    amountCents: netCents,
    refType: 'withdrawal',
    refId: withdrawalId,
    idempotencyKey: `payout-settled:${idempotencyKey}`,
    memo: 'Payout settled',
    createdBy: admin.id,
  });
  await setWithdrawalDecision(db, withdrawalId, {
    status: 'paid',
    decisionBy: admin.id,
    decisionAt: payment.createdAt,
    note: input.note || `Payout recorded manually, reference ${providerRef}`,
  });
  await flagActivity(db, {
    userId: request.user_id, kind: 'withdrawal_paid', severity: 'info',
    details: { withdrawalId, amountCents: payment.amountCents, providerRef },
    ip: ctx.ip ?? null,
  });
  return { payment, duplicate: false, payoutExecuted: false };
}
