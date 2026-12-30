import { platformCoverage, confirmedRevenueCents } from './coverage.js';
import { BUCKETS } from '../core/ledger-kinds.js';
import { formatMoney } from '../core/money.js';

const inClause = (kinds) => kinds.map(() => '?').join(',');

export async function computeBalances(db, userId) {
  const row = await db.get(
    `SELECT
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.available)}) THEN amount_cents ELSE 0 END), 0) AS available,
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.pending)}) THEN amount_cents ELSE 0 END), 0) AS pending,
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.reserved)}) THEN amount_cents ELSE 0 END), 0) AS reserved,
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.paid)}) THEN amount_cents ELSE 0 END), 0) AS paid,
       COALESCE(SUM(amount_cents), 0) AS total
     FROM ledger_entries WHERE user_id = ?`,
    [...BUCKETS.available, ...BUCKETS.pending, ...BUCKETS.reserved, ...BUCKETS.paid, userId],
  );
  const balances = {
    pendingCents: Number(row.pending),
    availableCents: Number(row.available),
    reservedCents: Number(row.reserved),
    paidCents: Number(row.paid),
  };
  // Invariant: the four buckets must add up to the raw ledger sum.
  balances.balanced = balances.pendingCents + balances.availableCents + balances.reservedCents + balances.paidCents
    === Number(row.total);
  return balances;
}

export function formatBalances(balances, currency = 'USD') {
  return {
    pending: formatMoney(balances.pendingCents, currency),
    available: formatMoney(balances.availableCents, currency),
    reserved: formatMoney(balances.reservedCents, currency),
    paid: formatMoney(balances.paidCents, currency),
  };
}

// Platform-wide financial position. Everything is derived from the ledger and
// from recorded provider revenue; nothing here is estimated unless it says so.
export async function platformPosition(db) {
  const row = await db.get(
    `SELECT
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.available)}) THEN amount_cents ELSE 0 END), 0) AS available,
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.pending)}) THEN amount_cents ELSE 0 END), 0) AS pending,
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.reserved)}) THEN amount_cents ELSE 0 END), 0) AS reserved,
       COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.paid)}) THEN amount_cents ELSE 0 END), 0) AS paid
     FROM ledger_entries`,
    [...BUCKETS.available, ...BUCKETS.pending, ...BUCKETS.reserved, ...BUCKETS.paid],
  );
  const revenue = await db.get(
    `SELECT COALESCE(SUM(CASE WHEN status = 'confirmed' THEN gross_cents ELSE 0 END), 0) AS confirmed,
            COALESCE(SUM(CASE WHEN status = 'pending' THEN gross_cents ELSE 0 END), 0) AS pending,
            COUNT(*) AS events
       FROM provider_revenue`,
  ).catch(() => ({ confirmed: 0, pending: 0, events: 0 }));
  const rewards = await db.get(
    `SELECT COALESCE(SUM(CASE WHEN amount_cents > 0 AND kind IN ('task_reward','offer_reward','survey_reward','ad_reward','referral_reward','reward_released') THEN amount_cents ELSE 0 END), 0) AS issued
       FROM ledger_entries`,
  );
  const liabilities = {
    availableCents: Number(row.available),
    pendingCents: Number(row.pending),
    reservedCents: Number(row.reserved),
    paidCents: Number(row.paid),
  };
  liabilities.totalCents = liabilities.availableCents + liabilities.pendingCents + liabilities.reservedCents;
  const coverage = await platformCoverage(db);
  const fees = await db.get(
    "SELECT COALESCE(SUM(fee_cents),0) AS c FROM withdrawal_requests WHERE status = 'paid'",
  ).catch(() => ({ c: 0 }));
  return {
    liabilities,
    // Real money only: a settlement row or the owner's own reserve. Expected
    // provider revenue is reported separately and never as collected.
    // Platform fee income: the fee stored on each paid withdrawal. It is not
    // provider revenue and never counts as collected provider money.
    withdrawalFeesCents: Number(fees.c),
    collectedCents: coverage.collectedCents,
    reserveCents: coverage.reserveCents,
    coveredCents: coverage.coveredCents,
    confirmedRevenueCents: await confirmedRevenueCents(db),
    shortfallCents: coverage.shortfallCents,
    funded: coverage.funded,
    revenue: {
      confirmedCents: Number(revenue.confirmed),
      pendingCents: Number(revenue.pending),
      events: Number(revenue.events),
      // No provider is live, so revenue is zero until a real postback arrives.
      basis: Number(revenue.events) === 0 ? 'no verified provider revenue recorded yet' : 'recorded provider revenue',
    },
    rewardsIssuedCents: Number(rewards.issued),
    margin: Number(revenue.confirmed) === 0
      ? { available: false, reason: 'No confirmed provider revenue yet: margin cannot be computed without real revenue.' }
      : { available: true, grossMarginCents: Number(revenue.confirmed) - Number(rewards.issued) },
  };
}
