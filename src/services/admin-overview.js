import { platformPosition } from './balances.js';
import { platformCoverage } from './coverage.js';

// One overview for the dashboard. Every number here is read from the ledger and
// the tables that already own it; nothing is recomputed from a second place, so
// the overview can never disagree with the wallet, the finance panel or the
// ledger screen.
const REWARD_KINDS = ['task_reward', 'offer_reward', 'survey_reward', 'ad_reward', 'referral_reward', 'reward_released'];

// The bucket expression for each range. SQLite has no date_trunc, so the text
// ISO timestamps are cut down: day, ISO-ish week (year + week number), month,
// year. Every one sorts lexically, which is what the chart needs.
const RANGES = {
  daily: { expr: "substr({col}, 1, 10)", buckets: 30 },
  weekly: { expr: "substr({col}, 1, 4) || '-W' || substr('0' || (((strftime('%j', {col}) - 1) / 7) + 1), -2)", buckets: 12 },
  monthly: { expr: "substr({col}, 1, 7)", buckets: 12 },
  yearly: { expr: "substr({col}, 1, 4)", buckets: 5 },
};

/** The bucket expression for one table's timestamp column. */
export function bucketExpr(range, column) {
  const chosen = rangeOf(range);
  return RANGES[chosen].expr.replace(/\{col\}/g, column);
}

export function rangeOf(value) {
  return Object.prototype.hasOwnProperty.call(RANGES, String(value)) ? String(value) : 'daily';
}

export async function adminOverview(db, { range = 'daily', now = new Date() } = {}) {
  const chosen = rangeOf(range);
  const { buckets } = RANGES[chosen];
  const ledgerExpr = bucketExpr(chosen, 'created_at');
  const rewardPlaceholders = REWARD_KINDS.map(() => '?').join(',');
  const nowIso = now.toISOString();
  const dayStart = `${nowIso.slice(0, 10)}T00:00:00.000Z`;
  const sevenDays = new Date(now.getTime() - 7 * 86400000).toISOString();
  const thirtyDays = new Date(now.getTime() - 30 * 86400000).toISOString();

  const [users, newUsers, position, coverage, pending, byStatus, series, seriesUsers, seriesPaid] = await Promise.all([
    db.get(`SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active,
        COALESCE(SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END), 0) AS suspended,
        COALESCE(SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END), 0) AS admins
      FROM users`),
    db.get(`SELECT
        COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS today,
        COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS week,
        COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS month
      FROM users`, [dayStart, sevenDays, thirtyDays]),
    platformPosition(db),
    platformCoverage(db),
    db.get(`SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS cents
      FROM withdrawal_requests WHERE status IN ('requested','approved')`),
    db.all(`SELECT status, COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS cents
      FROM withdrawal_requests GROUP BY status`),
    db.all(`SELECT ${ledgerExpr} AS bucket,
        COALESCE(SUM(CASE WHEN amount_cents > 0 AND kind IN (${rewardPlaceholders}) THEN amount_cents ELSE 0 END), 0) AS earnedCents,
        COALESCE(SUM(CASE WHEN amount_cents < 0 AND kind IN (${rewardPlaceholders}) THEN -amount_cents ELSE 0 END), 0) AS reversedCents
      FROM ledger_entries
      GROUP BY bucket ORDER BY bucket DESC LIMIT ?`, [...REWARD_KINDS, ...REWARD_KINDS, buckets]),
    db.all(`SELECT ${bucketExpr(chosen, 'created_at')} AS bucket, COUNT(*) AS newUsers
      FROM users GROUP BY bucket ORDER BY bucket DESC LIMIT ?`, [buckets]),
    // A paid request is dated by the moment its payout was recorded, which is
    // the payment row's created_at: the request itself only knows when it was
    // asked for and when it was decided.
    db.all(`SELECT ${bucketExpr(chosen, 'p.created_at')} AS bucket,
        COALESCE(SUM(p.amount_cents), 0) AS paidCents
      FROM withdrawal_payments p
      JOIN withdrawal_requests r ON r.id = p.withdrawal_id AND r.status = 'paid'
      GROUP BY bucket ORDER BY bucket DESC LIMIT ?`, [buckets]),
  ]);

  const map = new Map();
  const slot = (bucket) => {
    if (!map.has(bucket)) map.set(bucket, { bucket, earnedCents: 0, reversedCents: 0, paidCents: 0, newUsers: 0 });
    return map.get(bucket);
  };
  for (const row of series) Object.assign(slot(row.bucket), { earnedCents: Number(row.earnedCents), reversedCents: Number(row.reversedCents) });
  for (const row of seriesUsers) slot(row.bucket).newUsers = Number(row.newUsers);
  for (const row of seriesPaid) slot(row.bucket).paidCents = Number(row.paidCents);

  const statusCounts = Object.fromEntries(byStatus.map((row) => [row.status, { count: Number(row.count), cents: Number(row.cents) }]));

  return {
    range: chosen,
    generatedAt: nowIso,
    users: {
      total: Number(users.total),
      active: Number(users.active),
      suspended: Number(users.suspended),
      admins: Number(users.admins),
      newToday: Number(newUsers.today),
      newWeek: Number(newUsers.week),
      newMonth: Number(newUsers.month),
    },
    money: {
      // Earned is what the ledger says was credited as a reward; confirmed is
      // what a provider actually confirmed and settled; withdrawable is the
      // available bucket after the coverage and maturity gates.
      earnedCents: position.rewardsIssuedCents,
      confirmedRevenueCents: position.confirmedRevenueCents,
      withdrawableCents: position.liabilities.availableCents,
      pendingCents: position.liabilities.pendingCents,
      reservedCents: position.liabilities.reservedCents,
      paidCents: position.liabilities.paidCents,
      liabilitiesCents: position.liabilities.totalCents,
      reserveCents: position.reserveCents,
      collectedCents: position.collectedCents,
      coveredCents: position.coveredCents,
      shortfallCents: coverage.shortfallCents,
      funded: coverage.funded,
      withdrawalFeesCents: position.withdrawalFeesCents,
    },
    withdrawals: {
      pendingCount: Number(pending.count),
      pendingCents: Number(pending.cents),
      byStatus: statusCounts,
    },
    series: [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)),
  };
}
