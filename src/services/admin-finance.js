import { platformPosition } from './balances.js';
import { platformCoverage } from './coverage.js';
import { bucketExpr, rangeOf } from './admin-overview.js';
import { BUCKETS } from '../core/ledger-kinds.js';

// The finance report. Five money states, each read from the table that owns it,
// so no figure is derived twice:
//
//   earned    rewards credited to users (a cost to the platform, not revenue)
//   confirmed provider revenue a provider confirmed (still not cash)
//   collected money that actually arrived (provider settlements)
//   available what users can still withdraw (a liability)
//   paid      payouts recorded as sent
//
// Revenue is confirmed provider revenue plus platform fees. Expense is the
// rewards issued. A payout is not an expense: it settles a liability that was
// already counted when the reward was earned, so counting it again would
// double-count it.
const REWARD_KINDS = ['task_reward', 'offer_reward', 'survey_reward', 'ad_reward', 'referral_reward', 'reward_released'];
const inClause = (list) => list.map(() => '?').join(',');

export async function financeReport(db, { range = 'daily', now = new Date() } = {}) {
  const chosen = rangeOf(range);
  const ledgerBucket = bucketExpr(chosen, 'created_at');
  const revenueBucket = bucketExpr(chosen, 'created_at');
  const feeBucket = bucketExpr(chosen, 'p.created_at');
  const rewardPlaceholders = REWARD_KINDS.map(() => '?').join(',');

  const [position, coverage, revenue, settlements, reserve, fees, states, seriesRevenue, seriesFees, seriesExpense] = await Promise.all([
    platformPosition(db),
    platformCoverage(db),
    db.get(`SELECT
        COALESCE(SUM(CASE WHEN status = 'confirmed' THEN gross_cents ELSE 0 END), 0) AS confirmed,
        COALESCE(SUM(CASE WHEN status = 'pending' THEN gross_cents ELSE 0 END), 0) AS pending,
        COALESCE(SUM(CASE WHEN status = 'reversed' THEN gross_cents ELSE 0 END), 0) AS reversed,
        COUNT(*) AS events FROM provider_revenue`),
    db.get(`SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS cents FROM provider_settlements`),
    db.get(`SELECT
        COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_cents ELSE 0 END), 0) AS inCents,
        COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_cents ELSE 0 END), 0) AS outCents,
        COUNT(*) AS count FROM platform_reserve_movements`),
    db.get("SELECT COALESCE(SUM(fee_cents), 0) AS cents FROM withdrawal_requests WHERE status = 'paid'"),
    db.get(`SELECT
        COALESCE(SUM(CASE WHEN amount_cents > 0 AND kind IN (${rewardPlaceholders}) THEN amount_cents ELSE 0 END), 0) AS earned,
        COALESCE(SUM(CASE WHEN amount_cents < 0 AND kind IN (${rewardPlaceholders}) THEN -amount_cents ELSE 0 END), 0) AS reversed
      FROM ledger_entries`, [...REWARD_KINDS, ...REWARD_KINDS]),
    db.all(`SELECT ${revenueBucket} AS bucket, COALESCE(SUM(gross_cents), 0) AS cents
      FROM provider_revenue WHERE status = 'confirmed' GROUP BY bucket ORDER BY bucket DESC LIMIT 24`),
    db.all(`SELECT ${feeBucket} AS bucket, COALESCE(SUM(p.amount_cents), 0) AS cents
      FROM withdrawal_payments p JOIN withdrawal_requests r ON r.id = p.withdrawal_id AND r.status = 'paid'
      GROUP BY bucket ORDER BY bucket DESC LIMIT 24`),
    db.all(`SELECT ${ledgerBucket} AS bucket, COALESCE(SUM(amount_cents), 0) AS cents
      FROM ledger_entries WHERE amount_cents > 0 AND kind IN (${rewardPlaceholders})
      GROUP BY bucket ORDER BY bucket DESC LIMIT 24`, REWARD_KINDS),
  ]);

  // Platform fee income: the fee stored on each paid withdrawal. It is a real
  // income line, and it is not provider revenue.
  const platformFeeCents = Number(fees.cents);
  const confirmedRevenueCents = Number(revenue.confirmed);

  const map = new Map();
  const slot = (bucket) => {
    if (!map.has(bucket)) map.set(bucket, { bucket, revenueCents: 0, feeCents: 0, expenseCents: 0 });
    return map.get(bucket);
  };
  for (const row of seriesRevenue) slot(row.bucket).revenueCents = Number(row.cents);
  for (const row of seriesFees) slot(row.bucket).feeCents = Number(row.cents);
  for (const row of seriesExpense) slot(row.bucket).expenseCents = Number(row.cents);

  return {
    range: chosen,
    generatedAt: now.toISOString(),
    states: {
      earnedCents: Number(states.earned),
      reversedRewardsCents: Number(states.reversed),
      confirmedRevenueCents,
      availableCents: position.liabilities.availableCents,
      collectedCents: coverage.collectedCents,
      paidCents: position.liabilities.paidCents,
    },
    revenue: {
      providerConfirmedCents: confirmedRevenueCents,
      providerPendingCents: Number(revenue.pending),
      providerReversedCents: Number(revenue.reversed),
      platformFeesCents: platformFeeCents,
      totalConfirmedCents: confirmedRevenueCents + platformFeeCents,
      basis: Number(revenue.events) === 0
        ? 'no verified provider revenue recorded yet'
        : 'confirmed provider revenue plus platform fees',
    },
    expense: {
      rewardsIssuedCents: Number(states.earned),
      // A payout settles a liability that was counted when the reward was
      // earned, so it is reported separately and never added to expense.
      payoutsRecordedCents: position.liabilities.paidCents,
      note: 'Payouts are not an expense: they settle a liability already counted as a reward.',
    },
    reserve: {
      inCents: Number(reserve.inCents),
      outCents: Number(reserve.outCents),
      balanceCents: position.reserveCents,
      movements: Number(reserve.count),
    },
    settlements: {
      count: Number(settlements.count),
      receivedCents: Number(settlements.cents),
    },
    liabilities: {
      availableCents: position.liabilities.availableCents,
      pendingCents: position.liabilities.pendingCents,
      reservedCents: position.liabilities.reservedCents,
      totalCents: position.liabilities.totalCents,
    },
    coverage: {
      coveredCents: coverage.coveredCents,
      shortfallCents: coverage.shortfallCents,
      funded: coverage.funded,
    },
    series: [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)),
  };
}
