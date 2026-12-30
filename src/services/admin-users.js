import { BUCKETS } from '../core/ledger-kinds.js';
import { publicUser } from './auth.js';

const inClause = (list) => list.map(() => '?').join(',');

// The users screen: one page of users with the filters an operator actually
// asks for, the balances for that page in a single query (not one per row), and
// a profile that gathers the history the other panels already keep.
export const USER_SORTS = {
  newest: 'created_at DESC',
  oldest: 'created_at ASC',
  email: 'email ASC',
  balance: 'available_cents DESC',
};

export function normalizeUserQuery(params = {}) {
  const get = (key) => (params.get ? params.get(key) : params[key]);
  const status = String(get('status') || '').trim();
  const role = String(get('role') || '').trim();
  const country = String(get('country') || '').trim().toUpperCase();
  const sort = USER_SORTS[String(get('sort') || '')] ? String(get('sort')) : 'newest';
  const search = String(get('search') || '').trim().slice(0, 120);
  const limit = Math.min(100, Math.max(1, Number(get('limit') || 25)));
  const offset = Math.max(0, Number(get('offset') || 0));
  return {
    search,
    status: ['active', 'suspended'].includes(status) ? status : '',
    role: ['user', 'admin'].includes(role) ? role : '',
    country: /^[A-Z]{2}$/.test(country) ? country : '',
    sort,
    limit,
    offset,
  };
}

export async function searchUsers(db, query) {
  const q = normalizeUserQuery(query);
  const like = `%${q.search.toLowerCase()}%`;
  const where = ['1 = 1'];
  const args = [];
  if (q.search) {
    where.push('(LOWER(email) LIKE ? OR LOWER(display_name) LIKE ? OR id LIKE ? OR referral_code LIKE ?)');
    args.push(like, like, like, like);
  }
  if (q.status) { where.push('status = ?'); args.push(q.status); }
  if (q.role) { where.push('role = ?'); args.push(q.role); }
  if (q.country) { where.push('UPPER(country) = ?'); args.push(q.country); }
  const whereSql = where.join(' AND ');

  const rows = await db.all(
    `SELECT id, email, display_name, country, role, admin_role, status, risk_score, referral_code,
            referred_by, created_at,
            (SELECT COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.available)}) THEN amount_cents ELSE 0 END), 0)
               FROM ledger_entries WHERE user_id = users.id) AS available_cents
       FROM users WHERE ${whereSql}
      ORDER BY ${USER_SORTS[q.sort]}
      LIMIT ? OFFSET ?`,
    [...BUCKETS.available, ...args, q.limit, q.offset],
  );
  const total = await db.get(`SELECT COUNT(*) AS c FROM users WHERE ${whereSql}`, args);

  // One query for every balance on the page, keyed by user id.
  const ids = rows.map((row) => row.id);
  const balances = new Map();
  if (ids.length) {
    const rows2 = await db.all(
      `SELECT user_id,
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.available)}) THEN amount_cents ELSE 0 END), 0) AS available,
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.pending)}) THEN amount_cents ELSE 0 END), 0) AS pending,
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.reserved)}) THEN amount_cents ELSE 0 END), 0) AS reserved,
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.paid)}) THEN amount_cents ELSE 0 END), 0) AS paid,
         COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END), 0) AS earned
       FROM ledger_entries WHERE user_id IN (${ids.map(() => '?').join(',')})
       GROUP BY user_id`,
      [...BUCKETS.available, ...BUCKETS.pending, ...BUCKETS.reserved, ...BUCKETS.paid, ...ids],
    );
    for (const row of rows2) {
      balances.set(row.user_id, {
        availableCents: Number(row.available),
        pendingCents: Number(row.pending),
        reservedCents: Number(row.reserved),
        paidCents: Number(row.paid),
        earnedCents: Number(row.earned),
      });
    }
  }

  const countries = await db.all(
    "SELECT DISTINCT UPPER(country) AS country FROM users WHERE country IS NOT NULL AND country <> '' ORDER BY country",
  );

  return {
    users: rows.map((row) => ({
      ...publicUser(row),
      riskScore: row.risk_score,
      balances: balances.get(row.id) ?? { availableCents: 0, pendingCents: 0, reservedCents: 0, paidCents: 0, earnedCents: 0 },
      balanceCents: (balances.get(row.id)?.availableCents) ?? 0,
    })),
    total: Number(total.c),
    limit: q.limit,
    offset: q.offset,
    sort: q.sort,
    filters: { search: q.search, status: q.status, role: q.role, country: q.country },
    countries: countries.map((row) => row.country),
  };
}

/** Everything the profile screen shows, gathered from the tables that own it. */
export async function userProfile(db, userId) {
  const user = await db.get('SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) return null;
  const [balances, entries, withdrawals, referrals, activity, completions, referralsCount, tickets] = await Promise.all([
    db.get(
      `SELECT
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.available)}) THEN amount_cents ELSE 0 END), 0) AS available,
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.pending)}) THEN amount_cents ELSE 0 END), 0) AS pending,
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.reserved)}) THEN amount_cents ELSE 0 END), 0) AS reserved,
         COALESCE(SUM(CASE WHEN kind IN (${inClause(BUCKETS.paid)}) THEN amount_cents ELSE 0 END), 0) AS paid,
         COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END), 0) AS earned
       FROM ledger_entries WHERE user_id = ?`,
      [...BUCKETS.available, ...BUCKETS.pending, ...BUCKETS.reserved, ...BUCKETS.paid, userId],
    ),
    db.all(
      `SELECT id, kind, amount_cents, memo, ref_type, ref_id, created_at FROM ledger_entries
        WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
      [userId],
    ),
    db.all(
      `SELECT id, amount_cents, method, status, created_at, decision_at, fee_cents, net_cents
         FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`,
      [userId],
    ).catch(() => []),
    db.all(
      `SELECT id, display_name, created_at, referral_rewarded_at FROM users
        WHERE referred_by = ? ORDER BY created_at DESC LIMIT 50`,
      [userId],
    ),
    db.all(
      `SELECT id, kind, severity, details, ip, created_at FROM activity_log
        WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`,
      [userId],
    ).catch(() => []),
    db.get('SELECT COUNT(*) AS c FROM task_completions WHERE user_id = ?', [userId]).catch(() => ({ c: 0 })),
    db.get('SELECT COUNT(*) AS c FROM users WHERE referred_by = ?', [userId]).catch(() => ({ c: 0 })),
    db.get("SELECT COUNT(*) AS c FROM support_tickets WHERE user_id = ?", [userId]).catch(() => ({ c: 0 })),
  ]);

  return {
    user: { ...publicUser(user), riskScore: user.risk_score, signupIp: user.signup_ip },
    balances: {
      availableCents: Number(balances.available),
      pendingCents: Number(balances.pending),
      reservedCents: Number(balances.reserved),
      paidCents: Number(balances.paid),
      earnedCents: Number(balances.earned),
      // The withdrawable balance, under the name the wallet uses.
      balanceCents: Number(balances.available),
    },
    entries,
    withdrawals,
    referrals: {
      count: Number(referralsCount.c),
      rewarded: referrals.filter((row) => row.referral_rewarded_at).length,
      users: referrals,
    },
    activity,
    counts: {
      completions: Number(completions.c),
      referrals: Number(referralsCount.c),
      tickets: Number(tickets.c),
    },
  };
}
