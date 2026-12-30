import { nowIso } from '../db/repo.js';
import { notify } from './notifications.js';
import { platformCoverage } from './coverage.js';
import { refreshFxRate, fxRefreshDue } from './platform-settings.js';

/**
 * The periodic sweep. It never moves money and never pays anything: it only
 * tells admins what needs a human decision, and it never touches a balance.
 *
 *   due        a withdrawal whose 40/10 date has arrived and is waiting for an
 *              admin to approve and pay it
 *   coverage   the platform is promising more than it has collected or reserved
 *   reversal   a provider reversed a reward after it was already paid out, so a
 *              claim is open for review
 *
 * Every alert is deduplicated per day per subject, so a fifteen-minute cron does
 * not turn into a wall of identical notifications.
 */

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

async function adminIds(db) {
  const rows = await db.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
  return rows.map((r) => r.id);
}

async function alertOnce(db, adminUserIds, { kind, title, body, link, dedupeKey }) {
  const at = dayKey();
  for (const adminId of adminUserIds) {
    const seen = await db.get(
      `SELECT id FROM notifications WHERE user_id = ? AND title = ? AND created_at >= ?`,
      [adminId, `${title} [${dedupeKey}:${at}]`, `${at}T00:00:00.000Z`],
    );
    if (seen) continue;
    await notify(db, { userId: adminId, kind, title: `${title} [${dedupeKey}:${at}]`, body, link });
  }
}

export async function runScheduledSweep(db, { now = new Date(), fetchImpl } = {}) {
  const at = now.toISOString();
  const admins = await adminIds(db);
  const result = { dueWithdrawals: 0, coverageAlert: false, openClaims: 0, admins: admins.length, fx: null };

  // The display rate refreshes once a day, not on every sweep. A failure never
  // overwrites the stored rate: it only marks it stale.
  if (await fxRefreshDue(db, { now })) {
    result.fx = await refreshFxRate(db, { fetchImpl: fetchImpl ?? globalThis.fetch, now });
  }

  if (!admins.length) return result;

  // 1. Withdrawals that have reached their due date and are still waiting.
  const due = await db.all(
    `SELECT id, user_id, amount_cents, due_at FROM withdrawal_requests
      WHERE status = 'requested' AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at LIMIT 50`,
    [at],
  );
  result.dueWithdrawals = due.length;
  for (const row of due) {
    await alertOnce(db, admins, {
      kind: 'system',
      title: 'Withdrawal is due for payout',
      body: `${row.id} · ${row.amount_cents} cents · due ${row.due_at}. Approve it, then record the transfer reference.`,
      link: '#/admin/withdrawals',
      dedupeKey: row.id,
    });
  }

  // 2. Coverage: never silent when promises exceed money.
  const coverage = await platformCoverage(db);
  if (!coverage.funded) {
    result.coverageAlert = true;
    await alertOnce(db, admins, {
      kind: 'system',
      title: 'Coverage shortfall',
      body: `Promised ${coverage.availableLiabilitiesCents + coverage.reservedLiabilitiesCents} cents, covered ${coverage.coveredCents} cents, short by ${coverage.shortfallCents}. Fund the reserve or wait for a settlement.`,
      link: '#/admin/finance',
      dedupeKey: 'coverage',
    });
  }

  // 3. Reversals after payout: a claim under review, never a debt on the user.
  const claims = await db.all(
    "SELECT id, user_id, amount_cents, transaction_id FROM provider_claims WHERE status = 'open' ORDER BY created_at LIMIT 50",
  );
  result.openClaims = claims.length;
  for (const claim of claims) {
    await alertOnce(db, admins, {
      kind: 'system',
      title: 'Provider reversed a paid reward',
      body: `${claim.transaction_id} · ${claim.amount_cents} cents · recorded as a claim, no debt on the user.`,
      link: '#/admin/finance',
      dedupeKey: claim.id,
    });
  }

  return result;
}
