import { BUCKETS } from '../core/ledger-kinds.js';

/**
 * Credits that are the platform's own promise rather than provider revenue:
 * they are payable only up to what the owner has actually put in the reserve.
 * A returned hold (withdrawal_reversal) is in here too: it came out of a
 * balance that was already covered, and capping at the available balance keeps
 * it from being counted twice.
 */
export const PLATFORM_ISSUED_KINDS = ['task_reward', 'offer_reward', 'survey_reward', 'ad_reward',
  'referral_reward', 'admin_adjustment', 'reward_released', 'withdrawal_reversal'];

/**
 * The five money states, as one place that answers "is this covered?".
 *
 *   1. earned            a reward credit exists on the user's ledger
 *   2. provider-confirmed the provider revenue row behind that credit is confirmed
 *   3. withdrawable      min(available balance, the part backed by confirmed revenue
 *                        or by owner money)
 *   4. collected         money that actually arrived: settlement rows plus reserve
 *   5. paid              withdrawal_payments rows
 *
 * Nothing here counts expected revenue as collected: only a settlement row or a
 * confirmed revenue row moves a number.
 */
export async function reserveCents(db) {
  const row = await db.get(`SELECT
      COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_cents ELSE 0 END),0) AS inflow,
      COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_cents ELSE 0 END),0) AS outflow
    FROM platform_reserve_movements`);
  return Number(row.inflow) - Number(row.outflow);
}

export async function collectedCents(db) {
  const settlements = await db.get('SELECT COALESCE(SUM(amount_cents),0) AS c FROM provider_settlements');
  return Number(settlements.c);
}

export async function confirmedRevenueCents(db) {
  const row = await db.get("SELECT COALESCE(SUM(gross_cents),0) AS c FROM provider_revenue WHERE status = 'confirmed'");
  return Number(row.c);
}

/** The part of a user's balance that is backed by money we can point at. */
export async function coveredCentsForUser(db, userId) {
  const row = await db.get(`
    SELECT COALESCE(SUM(CASE WHEN e.amount_cents > 0 AND (
             e.revenue_id IS NOT NULL AND r.status = 'confirmed'
           ) THEN e.amount_cents ELSE 0 END),0) AS covered,
           COALESCE(SUM(CASE WHEN e.amount_cents > 0 AND e.revenue_id IS NOT NULL AND r.status = 'confirmed'
                        THEN e.amount_cents ELSE 0 END),0) AS from_revenue,
           COALESCE(SUM(CASE WHEN e.amount_cents > 0 AND e.revenue_id IS NULL
                          AND e.kind IN (${PLATFORM_ISSUED_KINDS.map(() => '?').join(',')})
                          THEN e.amount_cents ELSE 0 END),0) AS platform_issued
      FROM ledger_entries e LEFT JOIN provider_revenue r ON r.id = e.revenue_id
     WHERE e.user_id = ?`, [...PLATFORM_ISSUED_KINDS, userId]);
  const reserve = Math.max(0, await reserveCents(db));
  const platformCovered = Math.min(Number(row.platform_issued), reserve);
  return {
    covered: Number(row.from_revenue) + platformCovered,
    fromRevenue: Number(row.from_revenue),
    fromReserve: platformCovered,
    reserveCents: reserve,
  };
}

export async function availableCentsForUser(db, userId) {
  const row = await db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS c FROM ledger_entries WHERE user_id = ?
      AND kind IN (${BUCKETS.available.map(() => '?').join(',')})`,
    [userId, ...BUCKETS.available],
  );
  return Number(row.c);
}

/** How much this user may request right now. */
export async function withdrawableCentsForUser(db, userId) {
  const available = await availableCentsForUser(db, userId);
  const row = await db.get(`
    SELECT COALESCE(SUM(CASE WHEN e.amount_cents > 0 AND e.revenue_id IS NOT NULL AND r.status = 'confirmed'
                          THEN e.amount_cents ELSE 0 END),0) AS provider_covered,
           COALESCE(SUM(CASE WHEN e.amount_cents > 0 AND e.revenue_id IS NULL
                          AND e.kind IN (${PLATFORM_ISSUED_KINDS.map(() => '?').join(',')})
                          THEN e.amount_cents ELSE 0 END),0) AS platform_issued
      FROM ledger_entries e LEFT JOIN provider_revenue r ON r.id = e.revenue_id
     WHERE e.user_id = ?`, [...PLATFORM_ISSUED_KINDS, userId]);
  // Provider money counts once the provider confirmed it; platform-issued
  // rewards count up to what the owner has actually put in the reserve.
  const reserve = Math.max(0, await reserveCents(db));
  const providerPending = await db.get(`
    SELECT COALESCE(SUM(CASE WHEN e.amount_cents > 0 AND e.revenue_id IS NOT NULL AND r.status <> 'confirmed'
                          THEN e.amount_cents ELSE 0 END),0) AS c
      FROM ledger_entries e JOIN provider_revenue r ON r.id = e.revenue_id
     WHERE e.user_id = ?`, [userId]);
  // Money the owner has actually put in the reserve is what lets a reward be
  // paid before the provider settles it. Confirmed revenue covers itself.
  const ownerBacked = Math.min(Number(row.platform_issued) + Number(providerPending.c), reserve);
  const covered = Number(row.provider_covered) + ownerBacked;
  return Math.max(0, Math.min(available, covered));
}

/** Platform-level position: can we pay what we promise? */
export async function platformCoverage(db) {
  const liabilities = await db.get(`
    SELECT COALESCE(SUM(CASE WHEN kind IN (${BUCKETS.available.map(() => '?').join(',')}) THEN amount_cents ELSE 0 END),0) AS available,
           COALESCE(SUM(CASE WHEN kind IN (${BUCKETS.reserved.map(() => '?').join(',')}) THEN amount_cents ELSE 0 END),0) AS reserved
      FROM ledger_entries`, [...BUCKETS.available, ...BUCKETS.reserved]);
  const [collected, reserve] = await Promise.all([collectedCents(db), reserveCents(db)]);
  const covered = collected + reserve;
  return {
    collectedCents: collected,
    reserveCents: reserve,
    coveredCents: covered,
    availableLiabilitiesCents: Number(liabilities.available),
    reservedLiabilitiesCents: Number(liabilities.reserved),
    shortfallCents: Math.max(0, Number(liabilities.available) + Number(liabilities.reserved) - covered),
    funded: covered >= Number(liabilities.available) + Number(liabilities.reserved),
  };
}
