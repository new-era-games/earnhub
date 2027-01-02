// Data access. Every function takes the driver first, so the same code runs on
// node:sqlite (tests, local dev) and on Cloudflare D1 (staging/production).

import { newId } from '../core/ids.js';
import { BUCKETS } from '../core/ledger-kinds.js';

export const nowIso = () => new Date().toISOString();

/* ------------------------------- users --------------------------------- */

export async function insertUser(db, u) {
  await db.run(
    `INSERT INTO users (id, email, password_hash, display_name, country, role, status,
       referral_code, referred_by, signup_ip, email_verified, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      u.id, u.email, u.passwordHash, u.displayName, u.country ?? null, u.role ?? 'user',
      u.status ?? 'active', u.referralCode, u.referredBy ?? null, u.signupIp ?? null,
      u.emailVerified ?? 0, u.createdAt, u.updatedAt,
    ],
  );
}

export async function getUserById(db, id) {
  return db.get('SELECT * FROM users WHERE id = ?', [id]);
}

export async function getUserByEmail(db, email) {
  return db.get('SELECT * FROM users WHERE email = ?', [email]);
}

export async function getUserByReferralCode(db, code) {
  return db.get('SELECT * FROM users WHERE referral_code = ?', [code]);
}

export async function setUserStatus(db, id, status, updatedAt = nowIso()) {
  return db.run('UPDATE users SET status = ?, updated_at = ? WHERE id = ?', [status, updatedAt, id]);
}

export async function updateUserProfile(db, id, fields) {
  const sets = [];
  const params = [];
  for (const [col, value] of Object.entries(fields)) {
    sets.push(`${col} = ?`);
    params.push(value);
  }
  sets.push('updated_at = ?');
  params.push(nowIso(), id);
  return db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, params);
}

export async function markReferralRewarded(db, userId, at = nowIso()) {
  return db.run(
    'UPDATE users SET referral_rewarded_at = ?, updated_at = ? WHERE id = ? AND referral_rewarded_at IS NULL',
    [at, at, userId],
  );
}

export async function countUsers(db) {
  const row = await db.get('SELECT COUNT(*) AS n FROM users');
  return Number(row.n);
}

export async function countUsersWithRole(db, role) {
  const row = await db.get('SELECT COUNT(*) AS n FROM users WHERE role = ?', [role]);
  return Number(row.n);
}

export async function listUsers(db, { search = '', limit = 50, offset = 0 } = {}) {
  const like = `%${search.toLowerCase()}%`;
  return db.all(
    `SELECT id, email, display_name, country, role, status, risk_score, referral_code,
            referred_by, created_at
       FROM users
      WHERE (? = '' OR LOWER(email) LIKE ? OR LOWER(display_name) LIKE ? OR id LIKE ?)
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?`,
    [search, like, like, like, limit, offset],
  );
}

export async function listReferrals(db, userId) {
  return db.all(
    `SELECT id, display_name, created_at, referral_rewarded_at
       FROM users WHERE referred_by = ? ORDER BY created_at DESC`,
    [userId],
  );
}

/* ------------------------------ sessions ------------------------------- */

export async function insertSession(db, s) {
  await db.run(
    `INSERT INTO sessions (id, user_id, token_hash, ip, user_agent, created_at, expires_at)
     VALUES (?,?,?,?,?,?,?)`,
    [s.id, s.userId, s.tokenHash, s.ip ?? null, s.userAgent ?? null, s.createdAt, s.expiresAt],
  );
}

export async function getSessionByTokenHash(db, tokenHash) {
  return db.get('SELECT * FROM sessions WHERE token_hash = ?', [tokenHash]);
}

export async function revokeSession(db, id, at = nowIso()) {
  return db.run('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [at, id]);
}

export async function revokeAllSessions(db, userId, at = nowIso()) {
  return db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [at, userId]);
}

/* -------------------------------- tasks -------------------------------- */

export async function listTasks(db, { includePaused = false } = {}) {
  const where = includePaused ? '' : "WHERE status = 'active'";
  return db.all(`SELECT * FROM tasks ${where} ORDER BY sort_order ASC, created_at ASC`);
}

/** The operator's view: every task, paused ones included, with completion counts. */
export async function listTasksForAdmin(db) {
  return db.all(`SELECT t.*,
      (SELECT COUNT(*) FROM task_completions c WHERE c.task_id = t.id) AS completions,
      (SELECT COALESCE(SUM(reward_cents), 0) FROM task_completions c WHERE c.task_id = t.id) AS paid_cents
    FROM tasks t ORDER BY t.sort_order ASC, t.created_at ASC`);
}

export async function setTaskStatus(db, id, status) {
  return db.run('UPDATE tasks SET status = ? WHERE id = ?', [status, id]);
}

export async function getTask(db, id) {
  return db.get('SELECT * FROM tasks WHERE id = ? OR slug = ?', [id, id]);
}

export async function insertTask(db, t) {
  await db.run(
    `INSERT INTO tasks (id, slug, title, description, description_ar, category, reward_cents, currency,
       verification, provider, status, sort_order, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      t.id, t.slug, t.title, t.description, t.descriptionAr ?? null, t.category, t.rewardCents,
      t.currency ?? 'USD',
      t.verification, t.provider ?? null, t.status ?? 'active', t.sortOrder ?? 100, t.createdAt ?? nowIso(),
    ],
  );
}

/* ----------------------------- completions ----------------------------- */

export async function insertCompletionIfAbsent(db, c) {
  return db.run(
    `INSERT INTO task_completions (id, user_id, task_id, idempotency_key, reward_cents, created_at)
     VALUES (?,?,?,?,?,?)
     ON CONFLICT DO NOTHING`,
    [c.id, c.userId, c.taskId, c.idempotencyKey, c.rewardCents, c.createdAt],
  );
}

export async function getCompletionByKey(db, idempotencyKey) {
  return db.get('SELECT * FROM task_completions WHERE idempotency_key = ?', [idempotencyKey]);
}

export async function getCompletionForTask(db, userId, taskId) {
  return db.get('SELECT * FROM task_completions WHERE user_id = ? AND task_id = ?', [userId, taskId]);
}

export async function listCompletions(db, userId, limit = 20) {
  return db.all(
    `SELECT c.id, c.task_id, c.reward_cents, c.created_at, t.title, t.category
       FROM task_completions c JOIN tasks t ON t.id = c.task_id
      WHERE c.user_id = ? ORDER BY c.created_at DESC LIMIT ?`,
    [userId, limit],
  );
}

/* ------------------------------- offers -------------------------------- */

export async function listOffers(db, { includeDraft = false } = {}) {
  const where = includeDraft ? '' : "WHERE status = 'active'";
  return db.all(`SELECT * FROM offers ${where} ORDER BY payout_cents DESC`);
}

export async function getOffer(db, id) {
  return db.get('SELECT * FROM offers WHERE id = ? OR slug = ?', [id, id]);
}

export async function insertOffer(db, o) {
  await db.run(
    `INSERT INTO offers (id, slug, title, description, provider, payout_cents, status, requires_provider, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [o.id, o.slug, o.title, o.description, o.provider, o.payoutCents, o.status ?? 'draft',
      o.requiresProvider ?? 1, o.createdAt ?? nowIso()],
  );
}

/* --------------------------- provider events --------------------------- */

export async function insertProviderEventIfAbsent(db, e) {
  return db.run(
    `INSERT INTO provider_events (id, provider, provider_event_id, signature_valid, payload, received_at, processed, note)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT DO NOTHING`,
    [e.id, e.provider, e.providerEventId, e.signatureValid ? 1 : 0, e.payload, e.receivedAt,
      e.processed ? 1 : 0, e.note ?? null],
  );
}

export async function markProviderEventProcessed(db, provider, providerEventId, note = null) {
  return db.run(
    'UPDATE provider_events SET processed = 1, note = ? WHERE provider = ? AND provider_event_id = ?',
    [note, provider, providerEventId],
  );
}

export async function listProviderEvents(db, limit = 50) {
  return db.all(
    'SELECT provider, provider_event_id, signature_valid, received_at, processed, note FROM provider_events ORDER BY received_at DESC LIMIT ?',
    [limit],
  );
}

export async function recordProviderCallbackHash(db, { provider, hash, eventKey, seenAt }) {
  const res = await db.run(
    `INSERT INTO provider_callback_replays (provider, hash, event_key, first_seen_at)
     VALUES (?,?,?,?)
     ON CONFLICT DO NOTHING`,
    [provider, hash, eventKey, seenAt],
  );
  if (res.changes === 1) return { fresh: true, sameEvent: true, eventKey };
  const row = await db.get(
    'SELECT event_key FROM provider_callback_replays WHERE provider = ? AND hash = ?',
    [provider, hash],
  );
  return {
    fresh: false,
    sameEvent: Boolean(row && row.event_key === eventKey),
    eventKey: row ? row.event_key : null,
  };
}

/* --------------------------- provider revenue --------------------------- */

export async function insertProviderRevenueIfAbsent(db, r) {
  return db.run(
    `INSERT INTO provider_revenue
       (id, provider, event_id, gross_cents, currency, status, fee_cents, note, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (provider, event_id) DO NOTHING`,
    [r.id ?? newId('prev'), r.provider, r.eventId, r.grossCents, r.currency ?? 'USD',
      r.status ?? 'pending', r.feeCents ?? 0, r.note ?? null, r.at, r.at],
  );
}

export async function setProviderRevenueStatus(db, provider, eventId, status, at = nowIso()) {
  return db.run(
    'UPDATE provider_revenue SET status = ?, updated_at = ? WHERE provider = ? AND event_id = ?',
    [status, at, provider, eventId],
  );
}

export async function getProviderRevenue(db, provider, eventId) {
  return db.get(
    'SELECT * FROM provider_revenue WHERE provider = ? AND event_id = ?',
    [provider, eventId],
  );
}

/* ------------------------------- ledger -------------------------------- */

export async function insertLedgerEntryIfAbsent(db, e) {
  return db.run(
    `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id,
       idempotency_key, memo, created_by, created_at, revenue_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [e.id, e.userId, e.kind, e.amountCents, e.currency ?? 'USD', e.refType ?? null, e.refId ?? null,
      e.idempotencyKey, e.memo ?? null, e.createdBy ?? 'system', e.createdAt, e.revenueId ?? null],
  );
}

export async function getLedgerEntryByKey(db, idempotencyKey) {
  return db.get('SELECT * FROM ledger_entries WHERE idempotency_key = ?', [idempotencyKey]);
}

export async function getLedgerEntryById(db, id) {
  return db.get('SELECT * FROM ledger_entries WHERE id = ?', [id]);
}

export async function getBalanceCents(db, userId) {
  // Available money only: pending rewards, reserved withdrawal funds and paid
  // amounts live in their own buckets and are never spendable.
  const kinds = BUCKETS.available;
  const row = await db.get(
    `SELECT COALESCE(SUM(amount_cents), 0) AS balance FROM ledger_entries
      WHERE user_id = ? AND kind IN (${kinds.map(() => '?').join(',')})`,
    [userId, ...kinds],
  );
  return Number(row.balance);
}

export async function listLedgerEntries(db, userId, { limit = 50, offset = 0 } = {}) {
  return db.all(
    `SELECT id, kind, amount_cents, currency, ref_type, ref_id, memo, created_by, created_at
       FROM ledger_entries WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [userId, limit, offset],
  );
}

export async function listAllLedgerEntries(db, { limit = 100, kind = null } = {}) {
  const rows = kind
    ? await db.all(
      `SELECT e.id, e.user_id, u.email, e.kind, e.amount_cents, e.ref_type, e.ref_id, e.memo, e.created_by, e.created_at
         FROM ledger_entries e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.kind = ? ORDER BY e.created_at DESC, e.id DESC LIMIT ?`, [kind, limit])
    : await db.all(
      `SELECT e.id, e.user_id, u.email, e.kind, e.amount_cents, e.ref_type, e.ref_id, e.memo, e.created_by, e.created_at
         FROM ledger_entries e LEFT JOIN users u ON u.id = e.user_id
        ORDER BY e.created_at DESC, e.id DESC LIMIT ?`, [limit]);
  return rows;
}

export async function listActivityFiltered(db, { limit = 100, severity = null, kind = null } = {}) {
  const where = [];
  const params = [];
  if (severity) { where.push('severity = ?'); params.push(severity); }
  if (kind) { where.push('kind = ?'); params.push(kind); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db.all(
    `SELECT * FROM activity_log ${clause} ORDER BY created_at DESC LIMIT ?`,
    [...params, limit],
  );
}

export async function sumEarningsSince(db, userId, sinceIso) {
  const row = await db.get(
    `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries
      WHERE user_id = ? AND amount_cents > 0 AND created_at >= ?
        AND kind IN ('task_reward','offer_reward','survey_reward','ad_reward','referral_reward')`,
    [userId, sinceIso],
  );
  return Number(row.total);
}

export async function ledgerTotals(db) {
  const row = await db.get(
    `SELECT COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END), 0) AS credited,
            COALESCE(SUM(CASE WHEN amount_cents < 0 THEN -amount_cents ELSE 0 END), 0) AS debited,
            COUNT(*) AS entries
       FROM ledger_entries`,
  );
  return { credited: Number(row.credited), debited: Number(row.debited), entries: Number(row.entries) };
}

/* ---------------------------- withdrawals ------------------------------ */

export async function insertWithdrawal(db, w) {
  await db.run(
    `INSERT INTO withdrawal_requests (id, user_id, amount_cents, method, destination, status, hold_entry_id, created_at, due_at, sequence, updated_at, network, network_confirmed, network_confirmed_at, fee_cents, net_cents, fx_rate, fx_rate_at, fx_estimate_cents, fx_source, fx_fetched_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [w.id, w.userId, w.amountCents, w.method, w.destination, w.status ?? 'requested', w.holdEntryId ?? null, w.createdAt,
      w.dueAt ?? null, w.sequence ?? null, w.createdAt,
      w.network ?? null, w.networkConfirmed ? 1 : 0, w.networkConfirmedAt ?? null,
      w.feeCents ?? 0, w.netCents ?? (w.amountCents - (w.feeCents ?? 0)),
      w.fxRate == null ? null : String(w.fxRate), w.fxRateAt ?? null, w.fxEstimate ?? null,
      w.fxSource ?? null, w.fxFetchedAt ?? null],
  );
}

export async function getWithdrawal(db, id) {
  return db.get('SELECT * FROM withdrawal_requests WHERE id = ?', [id]);
}

export async function listWithdrawalsForUser(db, userId) {
  return db.all(
    'SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
    [userId],
  );
}

export async function listWithdrawals(db, { status = null, limit = 100, search = '', offset = 0 } = {}) {
  const like = `%${String(search || '').toLowerCase()}%`;
  return db.all(
    `SELECT w.*, u.email AS user_email, u.display_name AS user_name,
            p.provider_ref AS paid_reference, p.proof_type AS paid_proof_type,
            p.proof_ref AS paid_proof_ref, p.paid_at AS paid_recorded_at
       FROM withdrawal_requests w
       JOIN users u ON u.id = w.user_id
       LEFT JOIN withdrawal_payments p ON p.withdrawal_id = w.id
      WHERE (? IS NULL OR w.status = ?)
        AND (? = '' OR LOWER(u.email) LIKE ? OR LOWER(u.display_name) LIKE ? OR w.id LIKE ?)
      ORDER BY w.created_at DESC LIMIT ? OFFSET ?`,
    [status, status, search, like, like, like, limit, Math.max(0, Number(offset) || 0)],
  );
}

export async function withdrawalStatusTotals(db) {
  return db.all(
    `SELECT status, COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS cents
       FROM withdrawal_requests GROUP BY status`,
  );
}

export async function getWithdrawalDetail(db, id) {
  const request = await db.get(
    `SELECT w.*, u.email AS user_email, u.display_name AS user_name, u.country AS user_country
       FROM withdrawal_requests w JOIN users u ON u.id = w.user_id WHERE w.id = ?`,
    [id],
  );
  if (!request) return null;
  const payment = await db.get('SELECT * FROM withdrawal_payments WHERE withdrawal_id = ?', [id]);
  const entries = await db.all(
    'SELECT id, kind, amount_cents, memo, created_at FROM ledger_entries WHERE ref_type = ? AND ref_id = ? ORDER BY created_at ASC',
    ['withdrawal', id],
  );
  return { request, payment: payment ?? null, entries };
}

export async function countOpenWithdrawals(db, userId) {
  const row = await db.get(
    "SELECT COUNT(*) AS n FROM withdrawal_requests WHERE user_id = ? AND status IN ('requested','approved')",
    [userId],
  );
  return Number(row?.n ?? 0);
}

export async function insertWithdrawalPayment(db, p) {
  return db.run(
    `INSERT INTO withdrawal_payments
       (id, withdrawal_id, amount_cents, method, provider_ref, proof_type, proof_ref, note, recorded_by, idempotency_key, paid_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [p.id, p.withdrawalId, p.amountCents, p.method, p.providerRef, p.proofType ?? null, p.proofRef ?? null,
      p.note ?? null, p.recordedBy, p.idempotencyKey, p.paidAt, p.createdAt],
  );
}

export async function getWithdrawalPayment(db, withdrawalId) {
  return db.get('SELECT * FROM withdrawal_payments WHERE withdrawal_id = ?', [withdrawalId]);
}

export async function getWithdrawalPaymentByKey(db, idempotencyKey) {
  return db.get('SELECT * FROM withdrawal_payments WHERE idempotency_key = ?', [idempotencyKey]);
}

export async function listWithdrawalPayments(db, { limit = 100 } = {}) {
  return db.all(
    `SELECT p.*, w.user_id, u.email AS user_email
       FROM withdrawal_payments p
       JOIN withdrawal_requests w ON w.id = p.withdrawal_id
       LEFT JOIN users u ON u.id = w.user_id
      ORDER BY p.created_at DESC LIMIT ?`,
    [limit],
  );
}

export async function setWithdrawalDecision(db, id, { status, decisionBy, decisionAt, note }) {
  return db.run(
    'UPDATE withdrawal_requests SET status = ?, decision_by = ?, decision_at = ?, decision_note = ? WHERE id = ?',
    [status, decisionBy, decisionAt, note ?? null, id],
  );
}

/* ------------------------------- audit --------------------------------- */

export async function insertAudit(db, a) {
  await db.run(
    `INSERT INTO admin_audit_log (id, admin_user_id, action, target_type, target_id, details, ip, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [a.id, a.adminUserId, a.action, a.targetType ?? null, a.targetId ?? null,
      a.details ? JSON.stringify(a.details) : null, a.ip ?? null, a.createdAt ?? nowIso()],
  );
}

export async function listAudit(db, limit = 100) {
  return db.all(
    `SELECT a.*, u.email AS admin_email FROM admin_audit_log a
       LEFT JOIN users u ON u.id = a.admin_user_id
      ORDER BY a.created_at DESC LIMIT ?`,
    [limit],
  );
}

/* ------------------------------ activity ------------------------------- */

export async function insertActivity(db, a) {
  await db.run(
    `INSERT INTO activity_log (id, user_id, kind, severity, details, ip, created_at)
     VALUES (?,?,?,?,?,?,?)`,
    [a.id, a.userId ?? null, a.kind, a.severity ?? 'info',
      a.details ? JSON.stringify(a.details) : null, a.ip ?? null, a.createdAt ?? nowIso()],
  );
}

export async function listActivity(db, limit = 100) {
  return db.all('SELECT * FROM activity_log ORDER BY created_at DESC LIMIT ?', [limit]);
}

export async function countSignupsFromIpSince(db, ip, sinceIso) {
  const row = await db.get(
    'SELECT COUNT(*) AS n FROM users WHERE signup_ip = ? AND created_at >= ?',
    [ip, sinceIso],
  );
  return Number(row.n);
}

/* ---------------------------- rate limiting ---------------------------- */

export async function hitRateLimit(db, key, windowMs, limit, nowMs = Date.now()) {
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;
  await db.run(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start`,
    [key, windowStart],
  );
  const row = await db.get('SELECT count, window_start FROM rate_limits WHERE key = ?', [key]);
  const count = Number(row.count);
  return {
    allowed: count <= limit,
    count,
    limit,
    resetAt: new Date(windowStart + windowMs).toISOString(),
  };
}

/* ------------------------------- stats --------------------------------- */

export async function adminStats(db) {
  const users = await db.get("SELECT COUNT(*) AS total, SUM(CASE WHEN status='suspended' THEN 1 ELSE 0 END) AS suspended FROM users");
  const tasks = await db.get("SELECT COUNT(*) AS total FROM tasks WHERE status='active'");
  const completions = await db.get('SELECT COUNT(*) AS total FROM task_completions');
  const withdrawals = await db.get(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN status='pending_review' THEN 1 ELSE 0 END) AS pending FROM withdrawal_requests",
  );
  const flags = await db.get("SELECT COUNT(*) AS total FROM activity_log WHERE severity <> 'info'");
  return {
    users: Number(users.total),
    suspendedUsers: Number(users.suspended ?? 0),
    activeTasks: Number(tasks.total),
    completions: Number(completions.total),
    withdrawals: Number(withdrawals.total),
    pendingWithdrawals: Number(withdrawals.pending ?? 0),
    fraudFlags: Number(flags.total),
  };
}

/* ----------------------------- task rules ------------------------------ */

export async function totalEarnedCents(db, userId) {
  // Everything the account has earned, whatever bucket it now sits in: a
  // withdrawal or a hold does not undo earning.
  const row = await db.get(
    `SELECT COALESCE(SUM(amount_cents), 0) AS n FROM ledger_entries
      WHERE user_id = ?
        AND amount_cents > 0
        AND kind IN ('task_reward','offer_reward','survey_reward','ad_reward','reward_released')`,
    [userId],
  );
  return Number(row.n);
}

export async function countActiveReferrals(db, userId) {
  const row = await db.get(
    `SELECT COUNT(*) AS n FROM users u
      WHERE u.referred_by = ?
        AND (SELECT COALESCE(SUM(le.amount_cents), 0) FROM ledger_entries le
              WHERE le.user_id = u.id AND le.amount_cents > 0
                AND le.kind IN ('task_reward','offer_reward','survey_reward','ad_reward','reward_released')) >= ?`,
    [userId, 100],
  );
  return Number(row.n);
}

export async function setTaskDescription(db, id, { description, descriptionAr }) {
  return db.run(
    'UPDATE tasks SET description = ?, description_ar = ? WHERE id = ?',
    [description, descriptionAr, id],
  );
}

export async function setTaskReward(db, id, rewardCents) {
  const res = await db.run('UPDATE tasks SET reward_cents = ? WHERE id = ?', [rewardCents, id]);
  return res.changes;
}

export async function countTasksForUser(db, userId) {
  const row = await db.get('SELECT COUNT(*) AS n FROM task_completions WHERE user_id = ?', [userId]);
  return Number(row.n);
}

/* --------------------- email verification / resets --------------------- */

export async function insertEmailVerification(db, row) {
  await db.run(
    `INSERT INTO email_verifications (id, user_id, token_hash, expires_at, created_at)
     VALUES (?,?,?,?,?)`,
    [row.id, row.userId, row.tokenHash, row.expiresAt, row.createdAt],
  );
}

export async function getEmailVerificationByHash(db, tokenHash) {
  return db.get('SELECT * FROM email_verifications WHERE token_hash = ?', [tokenHash]);
}

export async function consumeEmailVerification(db, id, at = nowIso()) {
  return db.run('UPDATE email_verifications SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL', [at, id]);
}

export async function markEmailVerified(db, userId, at = nowIso()) {
  return db.run('UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?', [at, userId]);
}

export async function insertPasswordReset(db, row) {
  await db.run(
    `INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at)
     VALUES (?,?,?,?,?)`,
    [row.id, row.userId, row.tokenHash, row.expiresAt, row.createdAt],
  );
}

export async function getPasswordResetByHash(db, tokenHash) {
  return db.get('SELECT * FROM password_resets WHERE token_hash = ?', [tokenHash]);
}

export async function consumePasswordReset(db, id, at = nowIso()) {
  return db.run('UPDATE password_resets SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL', [at, id]);
}

export async function confirmProviderRevenue(db, { provider, from, to }) {
  return db.run(
    `UPDATE provider_revenue SET status = 'confirmed', updated_at = ?
      WHERE provider = ? AND status = 'pending' AND created_at >= ? AND created_at <= ?`,
    [nowIso(), provider, from, to],
  );
}
