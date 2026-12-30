import { errors } from '../core/errors.js';
import { computeBalances } from './balances.js';
import { newId } from '../core/ids.js';
import { formatMoney } from '../core/money.js';
import {
  insertLedgerEntryIfAbsent, getLedgerEntryByKey, getBalanceCents, listLedgerEntries,
  sumEarningsSince, ledgerTotals, nowIso,
} from '../db/repo.js';

import { CREDIT_KINDS as CREDIT_KINDS_SHARED, ALL_KINDS as ALL_KINDS_SHARED, BUCKETS } from '../core/ledger-kinds.js';

export const CREDIT_KINDS = CREDIT_KINDS_SHARED;
export const ALL_KINDS = ALL_KINDS_SHARED;

/**
 * The only way money enters or leaves the system.
 * Idempotency is enforced by the UNIQUE index on ledger_entries.idempotency_key:
 * posting the same key twice returns the original entry and never adds a second row.
 */
export async function postLedgerEntry(db, input) {
  const {
    userId, kind, amountCents, currency = 'USD', refType = null, refId = null,
    idempotencyKey, memo = null, createdBy = 'system', revenueId = null,
  } = input;

  if (!Number.isInteger(amountCents)) throw errors.badRequest('amountCents must be an integer');
  if (amountCents === 0) throw errors.badRequest('amountCents must not be zero');
  if (!ALL_KINDS.includes(kind)) throw errors.badRequest(`Unknown ledger kind: ${kind}`);
  if (!idempotencyKey) throw errors.badRequest('idempotencyKey is required');

  const entry = {
    id: newId('le'), userId, kind, amountCents, currency, refType, refId,
    idempotencyKey, memo, createdBy, createdAt: nowIso(), revenueId,
  };

  let result;
  try {
    result = await insertLedgerEntryIfAbsent(db, entry);
  } catch (err) {
    if (String(err.message).includes('insufficient_funds')) {
      throw errors.conflict('INSUFFICIENT_FUNDS', 'This debit would take the balance below zero');
    }
    throw err;
  }

  if (result.changes === 1) return { entry, duplicate: false };

  const existing = await getLedgerEntryByKey(db, idempotencyKey);
  return { entry: existing, duplicate: true };
}

export async function getBalance(db, userId) {
  return getBalanceCents(db, userId);
}

export async function getWalletSummary(db, userId, config) {
  const balances = await computeBalances(db, userId);
  const balanceCents = balances.availableCents;
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const earnedTodayCents = await sumEarningsSince(db, userId, startOfDay.toISOString());
  return {
    currency: config.currency,
    balances: {
      pendingCents: balances.pendingCents,
      availableCents: balances.availableCents,
      reservedCents: balances.reservedCents,
      paidCents: balances.paidCents,
      pendingFormatted: formatMoney(balances.pendingCents, config.currency),
      availableFormatted: formatMoney(balances.availableCents, config.currency),
      reservedFormatted: formatMoney(balances.reservedCents, config.currency),
      paidFormatted: formatMoney(balances.paidCents, config.currency),
    },
    balanceCents,
    balanceFormatted: formatMoney(balanceCents, config.currency),
    earnedTodayCents,
    dailyCapCents: config.dailyEarningCapCents,
    dailyCapRemainingCents: Math.max(0, config.dailyEarningCapCents - earnedTodayCents),
    withdrawalsEnabled: config.withdrawalsEnabled,
    minWithdrawalCents: config.minWithdrawalCents,
  };
}

export async function getStatement(db, userId, { limit = 50, offset = 0 } = {}) {
  const entries = await listLedgerEntries(db, userId, { limit, offset });
  const balanceCents = await getBalanceCents(db, userId);
  return {
    balanceCents,
    balanceFormatted: formatMoney(balanceCents),
    entries: entries.map((e) => ({
      id: e.id,
      kind: e.kind,
      amountCents: Number(e.amount_cents),
      amountFormatted: formatMoney(Number(e.amount_cents)),
      refType: e.ref_type,
      refId: e.ref_id,
      memo: e.memo,
      createdAt: e.created_at,
    })),
  };
}

export async function getGlobalTotals(db) {
  return ledgerTotals(db);
}
