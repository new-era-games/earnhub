import { errors, AppError } from '../../core/errors.js';
import { json, readJson, clientIp } from '../responses.js';
import { sendTicketReply } from '../../services/email-notifications.js';
import { pickLang, langFromHeader } from '../../services/email-templates.js';
import { emailStatus, emailServiceFor } from '../../services/email-notifications.js';
import { renderEmail } from '../../services/email-templates.js';
import { publicUser } from '../../services/auth.js';
import { getWalletSummary, getStatement, getGlobalTotals } from '../../services/ledger.js';
import { decideWithdrawal, recordPayout } from '../../services/withdrawals.js';
import { platformPosition } from '../../services/balances.js';
import { bitlabsReconciliation } from '../../services/bitlabs.js';
import { listAllTickets, getTicket, addMessage, setTicketStatus } from '../../services/support.js';
import { notify } from '../../services/notifications.js';
import { providerStatus } from '../../services/providers.js';
import { listVersions, publishVersion, acceptanceReport, reviewItems } from '../../services/policies.js';
import { postLedgerEntry } from '../../services/ledger.js';
import { reverseRewardSafely } from '../../services/rewards.js';
import { listMethods, getMethod, updateMethodConfig, setMethodState, methodEvents } from '../../services/withdrawal-methods.js';
import { getPlatformSettings, updatePlatformSettings } from '../../services/platform-settings.js';
import { listAlerts, markAlertsRead } from '../../services/admin-alerts.js';
import { recordReserveMovement, recordSettlement, financeOverview } from '../../services/finance.js';
import {
  generateTotpSecret, otpauthUri, verifyTotp, generateRecoveryCodes, hashRecoveryCode, consumeRecoveryCode,
} from '../../services/mfa.js';
import { newId } from '../../core/ids.js';
import {
  listUsers, getUserById, setUserStatus, listWithdrawals, insertAudit, listAudit,
  listActivity, adminStats, listProviderEvents, listWithdrawalPayments, nowIso,
  withdrawalStatusTotals, getWithdrawalDetail,
  listAllLedgerEntries, listActivityFiltered, getLedgerEntryById, getLedgerEntryByKey,
  listTasksForAdmin, setTaskStatus, setTaskReward, setTaskDescription, getTask, revokeAllSessions,
} from '../../db/repo.js';

/**
 * Sensitive financial actions need a second factor once the admin has enrolled.
 * The code arrives in `x-mfa-code`; a recovery code works once and is then dead.
 */
async function requireMfa(ctx, admin, request) {
  const row = await ctx.db.get('SELECT totp_secret, totp_enabled FROM users WHERE id = ?', [admin.id]);
  // An admin who has not enrolled is refused once the deployment enforces a
  // second factor: an optional factor protects only the admins who chose it.
  if (!row || !Number(row.totp_enabled)) {
    if (ctx.config.adminMfaEnforced) {
      throw new AppError(403, 'MFA_ENROLMENT_REQUIRED',
        'This deployment requires a second factor for admin actions. Enrol an authenticator in the panel first.');
    }
    return true; // not enrolled, and the deployment does not require it
  }
  const code = String(request.headers.get('x-mfa-code') ?? '').trim();
  if (!code) {
    // 401 like any other missing factor, but with its own code: the session is
    // alive and the panel must not treat this as a dead login.
    throw new AppError(401, 'MFA_REQUIRED', 'This action needs your authenticator code in x-mfa-code');
  }
  if (await verifyTotp(row.totp_secret, code)) return true;
  if (await consumeRecoveryCode(ctx.db, admin.id, code, nowIso())) return true;
  throw new AppError(401, 'MFA_INVALID', 'Invalid authenticator code');
}

import { adminOverview } from '../../services/admin-overview.js';
import { searchUsers, userProfile } from '../../services/admin-users.js';
import { financeReport } from '../../services/admin-finance.js';
import { providerPanel } from '../../services/admin-providers.js';
import { supportOverview, sendNotification, notificationReport } from '../../services/admin-support.js';
import { requireCapability, capabilitiesOf, adminRoleOf, ADMIN_ROLES, ROLE_LABELS, isAdminRole } from '../../services/admin-roles.js';

export function registerAdminRoutes(router, ctx) {
  // The panel draws itself from this: the role, its capabilities and the labels.
  router.get('/api/admin/me', async (request, { auth }) => {
    if (!auth) throw errors.unauthorized();
    if (auth.user.role !== 'admin') throw errors.forbidden('Admin access required');
    const role = adminRoleOf(auth.user);
    return json({
      role,
      roleLabel: ROLE_LABELS[role] ?? { en: role, ar: role },
      roles: ADMIN_ROLES.map((key) => ({ key, label: ROLE_LABELS[key] })),
      capabilities: capabilitiesOf(auth.user),
    });
  });

  // Roles are the one thing only a super admin hands out, and every change is
  // written to the role history and the admin audit log.
  router.get('/api/admin/roles', async (request, { auth }) => {
    requireCapability(auth, 'roles.read');
    const admins = await ctx.db.all(
      "SELECT id, email, display_name, role, admin_role, status, created_at FROM users WHERE role = 'admin' ORDER BY created_at ASC",
    );
    return json({
      admins: admins.map((row) => ({
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        adminRole: row.admin_role || 'super_admin',
        status: row.status,
        createdAt: row.created_at,
      })),
      roles: ADMIN_ROLES.map((key) => ({ key, label: ROLE_LABELS[key] })),
    });
  });

  // Granting admin access to an account that is not an admin yet. The role
  // endpoint above only moves an existing admin between roles, and bootstrap
  // only works while no admin exists, so without this an operator has no
  // supported way to make the first real account an admin.
  // Registered before /roles/:userId so "grant" is never read as a user id.
  router.post('/api/admin/roles/grant', async (request, { auth }) => {
    const actor = requireCapability(auth, 'roles.write');
    const body = await readJson(request);
    const role = String(body.adminRole || 'super_admin');
    if (!isAdminRole(role)) throw errors.badRequest(`adminRole must be one of ${ADMIN_ROLES.join(', ')}`);
    const target = body.userId
      ? await getUserById(ctx.db, String(body.userId))
      : await ctx.db.get('SELECT * FROM users WHERE lower(email) = ?', [String(body.email || '').trim().toLowerCase()]);
    if (!target) throw errors.notFound('User not found');
    if (target.id === actor.id) throw errors.badRequest('You cannot change your own admin role');
    if (target.status !== 'active') throw errors.badRequest('That account is not active');
    const before = target.role === 'admin' ? (target.admin_role || 'super_admin') : null;
    if (before === role) return json({ admin: { id: target.id, email: target.email, adminRole: role }, unchanged: true });
    await ctx.db.run('UPDATE users SET role = ?, admin_role = ?, updated_at = ? WHERE id = ?',
      ['admin', role, nowIso(), target.id]);
    await ctx.db.run(
      `INSERT INTO admin_role_events (id, user_id, from_role, to_role, actor_id, note, created_at)
       VALUES (?,?,?,?,?,?,?)`,
      [newId('are'), target.id, before, role, actor.id, body.note ? String(body.note) : null, nowIso()],
    );
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: actor.id, action: 'admin.role_granted',
      targetType: 'user', targetId: target.id,
      details: { from: before, to: role, email: target.email, note: body.note ? String(body.note) : null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ admin: { id: target.id, email: target.email, adminRole: role }, from: before });
  });

  router.post('/api/admin/roles/:userId', async (request, { auth, params }) => {
    const actor = requireCapability(auth, 'roles.write');
    const body = await readJson(request);
    const next = String(body.role || '');
    if (!isAdminRole(next)) throw errors.badRequest(`role must be one of ${ADMIN_ROLES.join(', ')}`);
    const target = await getUserById(ctx.db, params.userId);
    if (!target) throw errors.notFound('User not found');
    if (target.role !== 'admin') throw errors.badRequest('That user is not an admin');
    if (target.id === actor.id) throw errors.badRequest('You cannot change your own admin role');
    const before = target.admin_role || 'super_admin';
    if (before === next) return json({ admin: { id: target.id, adminRole: next }, unchanged: true });
    await ctx.db.run('UPDATE users SET admin_role = ?, updated_at = ? WHERE id = ?', [next, nowIso(), target.id]);
    await ctx.db.run(
      `INSERT INTO admin_role_events (id, user_id, from_role, to_role, actor_id, note, created_at)
       VALUES (?,?,?,?,?,?,?)`,
      [newId('are'), target.id, before, next, actor.id, body.note ? String(body.note) : null, nowIso()],
    );
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: actor.id, action: 'admin.role_changed',
      targetType: 'user', targetId: target.id,
      details: { from: before, to: next, note: body.note ? String(body.note) : null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ admin: { id: target.id, adminRole: next }, from: before });
  });

  // Removing an admin is not the same as suspending a user. A build creates a
  // demo admin so the panel can be exercised; before launch that account must
  // not keep a privileged row that someone could switch back on. This drops the
  // admin role, suspends the account, and ends every session it had.
  router.post('/api/admin/users/:id/revoke-admin', async (request, { auth, params }) => {
    const actor = requireCapability(auth, 'roles.write');
    const body = await readJson(request).catch(() => ({}));
    const target = await getUserById(ctx.db, params.id);
    if (!target) throw errors.notFound('User not found');
    if (target.id === actor.id) throw errors.badRequest('You cannot revoke your own admin access');
    if (target.role !== 'admin') throw errors.badRequest('That user is not an admin');
    const others = await ctx.db.get(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?", [target.id]);
    if (Number(others?.c ?? 0) === 0) {
      throw errors.conflict('LAST_ADMIN',
        'This is the only active admin: revoking it would leave nobody able to administer the platform');
    }
    await ctx.db.run(
      "UPDATE users SET role = 'user', admin_role = NULL, status = 'suspended', updated_at = ? WHERE id = ?",
      [nowIso(), target.id]);
    await revokeAllSessions(ctx.db, target.id);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: actor.id, action: 'admin.access_revoked',
      targetType: 'user', targetId: target.id,
      details: { email: target.email, note: body.note ? String(body.note).slice(0, 200) : null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ user: { id: target.id, email: target.email, role: 'user', status: 'suspended' }, sessionsRevoked: true });
  });

  // Staging-only cleanup: the accounts a test run creates stay behind, and a
  // pre-launch build must not ship with them. Every account whose address is a
  // test address is suspended and its sessions end; an admin is never touched,
  // and the ledger keeps its history (suspension, not deletion).
  router.post('/api/admin/users/purge-test-accounts', async (request, { auth }) => {
    const admin = requireCapability(auth, 'roles.write');
    if (!ctx.config.stagingTestData) {
      throw errors.conflict('STAGING_ONLY', 'Test-data cleanup is only enabled on a staging deployment');
    }
    const body = await readJson(request).catch(() => ({}));
    if (String(body.confirm || '') !== 'PURGE') {
      throw errors.badRequest('Send {"confirm":"PURGE"} to purge the test accounts');
    }
    const rows = await ctx.db.all(
      "SELECT id, email FROM users WHERE role <> 'admin' AND (email LIKE '%@test.local' OR email LIKE '%@earnhub.test')");
    for (const row of rows) {
      await setUserStatus(ctx.db, row.id, 'suspended');
      await revokeAllSessions(ctx.db, row.id);
    }
    // The tickets those accounts opened are test tickets: closing them keeps the
    // support queue honest, and a closed ticket is never deleted.
    const closed = await ctx.db.run(
      `UPDATE support_tickets SET status = 'closed', updated_at = ?
        WHERE status <> 'closed' AND user_id IN (
          SELECT id FROM users WHERE role <> 'admin' AND (email LIKE '%@test.local' OR email LIKE '%@earnhub.test'))`,
      [nowIso()]);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'users.test_accounts_purged',
      targetType: 'users', targetId: 'test-accounts',
      details: { count: rows.length, ticketsClosed: Number(closed?.changes ?? 0) }, ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ purged: rows.length, ticketsClosed: Number(closed?.changes ?? 0), emails: rows.map((r) => r.email) });
  });

  router.get('/api/admin/stats', async (request, { auth }) => {
    requireCapability(auth, 'dashboard.read');
    const stats = await adminStats(ctx.db);
    const totals = await getGlobalTotals(ctx.db);
    return json({ stats, ledger: totals, providers: Object.values(ctx.config.providers).map((p) => ({
      key: p.key, label: p.label, configured: Boolean(p.secret),
    })) });
  });

  // The dashboard's first screen: one read of the numbers the other panels own.
  router.get('/api/admin/overview', async (request, { auth }) => {
    requireCapability(auth, 'dashboard.read');
    const url = new URL(request.url);
    return json(await adminOverview(ctx.db, { range: url.searchParams.get('range') || 'daily' }));
  });

  // Task management. The operator can pause a task or bring it back; the reward
  // is not editable here on purpose, because changing what a task pays is a
  // money decision that belongs to the owner, not to a screen.
  // What an operator needs when something looks wrong and there is no server to
  // log into: which migrations this database has, how many rows each table
  // holds, when the last audited action happened, and the flags that decide
  // what the platform does. No secret and no credential is ever in this answer.
  router.get('/api/admin/system', async (request, { auth }) => {
    requireCapability(auth, 'audit.read');
    const migrations = await ctx.db.all('SELECT version, applied_at FROM schema_migrations ORDER BY version ASC');
    const tables = ['users', 'tasks', 'task_completions', 'ledger_entries', 'withdrawal_requests',
      'withdrawal_payments', 'support_tickets', 'notifications', 'provider_events', 'admin_audit_log'];
    const counts = {};
    for (const table of tables) {
      const row = await ctx.db.get(`SELECT COUNT(*) AS c FROM ${table}`);
      counts[table] = Number(row?.c ?? 0);
    }
    const lastAudit = await ctx.db.get('SELECT action, created_at FROM admin_audit_log ORDER BY created_at DESC LIMIT 1');
    const settings = await getPlatformSettings(ctx.db);
    const providers = Object.values(providerStatus(ctx.config)).map((p) => ({
      key: p.key, status: p.status, enabled: Boolean(p.enabled), live: Boolean(p.live), canCredit: Boolean(p.canCredit),
    }));
    return json({
      generatedAt: nowIso(),
      migrations: migrations.map((m) => ({ version: Number(m.version), appliedAt: m.applied_at })),
      counts,
      lastAudit: lastAudit ? { action: lastAudit.action, at: lastAudit.created_at } : null,
      settings: {
        // A stored override wins; otherwise the deployment's own value is the
        // one the platform is actually using, and that is what an operator
        // needs to see rather than a blank.
        minWithdrawalCents: settings.minWithdrawalCents ?? ctx.config.minWithdrawalCents,
        withdrawalFeeBp: settings.withdrawalFeeBp,
        rewardHoldDays: settings.rewardHoldDays ?? ctx.config.rewardMaturityDays,
        fxEgpPerUsd: settings.fxEgpPerUsd,
        fxSource: settings.fxSource,
        fxUpdatedAt: settings.fxUpdatedAt,
      },
      withdrawalsEnabled: Boolean(ctx.config.withdrawalsEnabled),
      // What an email provider would unlock, and whether one exists yet. The
      // moment a key is set this flips with no other change.
      email: emailStatus(ctx.config),
      providers,
    });
  });

  router.get('/api/admin/tasks', async (request, { auth }) => {
    requireCapability(auth, 'settings.read');
    const rows = await listTasksForAdmin(ctx.db);
    return json({
      tasks: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        description: row.description,
        descriptionAr: row.description_ar || null,
        category: row.category,
        rewardCents: Number(row.reward_cents),
        currency: row.currency,
        verification: row.verification,
        provider: row.provider,
        status: row.status,
        completions: Number(row.completions || 0),
        paidCents: Number(row.paid_cents || 0),
        claimable: row.status === 'active',
      })),
    });
  });

  // What a task pays is the owner's decision, but every change has to leave a
  // record: who changed it, from what to what, and when.
  router.post('/api/admin/tasks/:id/reward', async (request, { auth, params }) => {
    const actor = requireCapability(auth, 'settings.write');
    const body = await readJson(request);
    const cents = Number(body.rewardCents);
    if (!Number.isInteger(cents) || cents < 0 || cents > 100000) {
      throw errors.badRequest('rewardCents must be a whole number between 0 and 100000');
    }
    const task = await getTask(ctx.db, params.id);
    if (!task) throw errors.notFound('Task not found');
    const before = Number(task.rewardCents ?? task.reward_cents ?? 0);
    if (before === cents) return json({ task: { id: task.id, slug: task.slug, rewardCents: cents }, unchanged: true });
    await setTaskReward(ctx.db, task.id, cents);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: actor.id, action: 'task.reward_changed',
      targetType: 'task', targetId: task.id,
      details: { slug: task.slug, from: before, to: cents, note: body.note ? String(body.note) : null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ task: { id: task.id, slug: task.slug, rewardCents: cents, previousRewardCents: before } });
  });

  // The task copy is operator-editable in both languages the app ships, for the
  // same reason the reward is: what the platform says a task is, is the owner's
  // decision. The old and the new text both go to the audit log.
  router.post('/api/admin/tasks/:id/description', async (request, { auth, params }) => {
    const actor = requireCapability(auth, 'settings.write');
    const body = await readJson(request);
    const description = String(body.description ?? '').trim();
    const descriptionAr = String(body.descriptionAr ?? '').trim();
    if (!description) throw errors.badRequest('description is required');
    if (description.length > 600) throw errors.badRequest('description must be 600 characters or fewer');
    if (descriptionAr.length > 600) throw errors.badRequest('descriptionAr must be 600 characters or fewer');
    const task = await getTask(ctx.db, params.id);
    if (!task) throw errors.notFound('Task not found');
    const before = { en: task.description || '', ar: task.description_ar || '' };
    const after = { en: description, ar: descriptionAr };
    if (before.en === after.en && before.ar === after.ar) {
      return json({ task: { id: task.id, slug: task.slug, description: after.en, descriptionAr: after.ar }, unchanged: true });
    }
    await setTaskDescription(ctx.db, task.id, { description: after.en, descriptionAr: after.ar });
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: actor.id, action: 'task.description_changed',
      targetType: 'task', targetId: task.id,
      details: { slug: task.slug, from: before, to: after, note: body.note ? String(body.note) : null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ task: { id: task.id, slug: task.slug, description: after.en, descriptionAr: after.ar, previous: before } });
  });

  router.post('/api/admin/tasks/:id/status', async (request, { auth, params }) => {
    const actor = requireCapability(auth, 'settings.write');
    const body = await readJson(request);
    const status = String(body.status || '');
    if (!['active', 'paused'].includes(status)) throw errors.badRequest('status must be active or paused');
    const task = await getTask(ctx.db, params.id);
    if (!task) throw errors.notFound('Task not found');
    if (task.status === status) return json({ task: { id: task.id, status }, unchanged: true });
    await setTaskStatus(ctx.db, task.id, status);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: actor.id, action: status === 'paused' ? 'task.paused' : 'task.activated',
      targetType: 'task', targetId: task.id,
      details: { slug: task.slug, from: task.status, to: status, note: body.note ? String(body.note) : null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ task: { id: task.id, slug: task.slug, status } });
  });

  router.get('/api/admin/users', async (request, { auth }) => {
    requireCapability(auth, 'users.read');
    const url = new URL(request.url);
    return json(await searchUsers(ctx.db, url.searchParams));
  });

  router.get('/api/admin/users/:id', async (request, { auth, params }) => {
    requireCapability(auth, 'users.read');
    const profile = await userProfile(ctx.db, params.id);
    if (!profile) throw errors.notFound('User not found');
    return json(profile);
  });

  router.post('/api/admin/users/:id/status', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'users.write');
    const body = await readJson(request);
    const status = String(body.status || '');
    if (!['active', 'suspended'].includes(status)) throw errors.badRequest('status must be active or suspended');
    const target = await getUserById(ctx.db, params.id);
    if (!target) throw errors.notFound('User not found');
    if (target.id === admin.id) throw errors.badRequest('You cannot change your own status');
    await setUserStatus(ctx.db, target.id, status);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'user.status_changed',
      targetType: 'user', targetId: target.id,
      details: { from: target.status, to: status }, ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ user: publicUser(await getUserById(ctx.db, target.id)) });
  });

  router.post('/api/admin/adjustments', async (request, { auth }) => {
    const admin = requireCapability(auth, 'finance.write');
    const body = await readJson(request);
    const targetId = String(body.userId || '');
    const amountCents = Number(body.amountCents);
    const reason = String(body.reason || '').trim();
    const idempotencyKey = String(body.idempotencyKey || '').trim();

    if (!Number.isInteger(amountCents) || amountCents === 0) {
      throw errors.badRequest('amountCents must be a non-zero integer');
    }
    if (reason.length < 5) throw errors.badRequest('A written reason (5+ characters) is required');
    if (!idempotencyKey) throw errors.badRequest('idempotencyKey is required');

    const target = await getUserById(ctx.db, targetId);
    if (!target) throw errors.notFound('User not found');

    const { entry, duplicate } = await postLedgerEntry(ctx.db, {
      userId: target.id, kind: 'admin_adjustment', amountCents,
      refType: 'admin', refId: admin.id,
      idempotencyKey: `admin-adjustment:${idempotencyKey}`,
      memo: reason, createdBy: admin.id,
    });
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'ledger.adjustment',
      targetType: 'user', targetId: target.id,
      details: { amountCents, reason, duplicate, entryId: entry.id },
      ip: clientIp(request), createdAt: nowIso(),
    });
    const wallet = await getWalletSummary(ctx.db, target.id, ctx.config);
    return json({ entry, duplicate, balanceCents: wallet.balanceCents }, duplicate ? 200 : 201);
  });

  router.get('/api/admin/withdrawals', async (request, { auth }) => {
    requireCapability(auth, 'withdrawals.read');
    const url = new URL(request.url);
    const status = ['requested', 'approved', 'rejected', 'paid', 'cancelled'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status') : null;
    const search = (url.searchParams.get('search') || '').trim().slice(0, 120);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const [rows, totals] = await Promise.all([
      listWithdrawals(ctx.db, { status, search, limit, offset }),
      withdrawalStatusTotals(ctx.db),
    ]);
    return json({
      enabled: ctx.config.withdrawalsEnabled,
      status,
      search,
      limit,
      offset,
      withdrawals: rows,
      totals: Object.fromEntries(totals.map((row) => [row.status, { count: Number(row.count), cents: Number(row.cents) }])),
    });
  });

  router.get('/api/admin/withdrawals/payments', async (request, { auth }) => {
    requireCapability(auth, 'withdrawals.read');
    return json({ payments: await listWithdrawalPayments(ctx.db) });
  });

  router.get('/api/admin/withdrawals/:id', async (request, { auth, params }) => {
    requireCapability(auth, 'withdrawals.read');
    const detail = await getWithdrawalDetail(ctx.db, params.id);
    if (!detail) throw errors.notFound('Withdrawal request not found');
    return json(detail);
  });

  router.post('/api/admin/withdrawals/:id/decision', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'withdrawals.decide');
    const body = await readJson(request);
    const updated = await decideWithdrawal(ctx, admin, params.id, String(body.decision || ''), body.note);
    // The decision notifies the user itself, with the reason and the refund. A
    // second notification here told the same person twice about one decision.
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: `withdrawal.${body.decision}`,
      targetType: 'withdrawal', targetId: params.id,
      details: { status: updated.status, note: body.note ?? null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ withdrawal: updated, payoutExecuted: false });
  });

  // Record a payout that happened manually, outside the platform. This is a
  // record, not a payment: no provider is called and no balance moves.
  router.post('/api/admin/withdrawals/:id/payment', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'withdrawals.pay');
    await requireMfa(ctx, admin, request);
    const body = await readJson(request);
    const result = await recordPayout({ ...ctx, ip: clientIp(request) }, admin, params.id, body);
    if (!result.duplicate) {
      await insertAudit(ctx.db, {
        id: newId('aud'), adminUserId: admin.id, action: 'withdrawal.payment_recorded',
        targetType: 'withdrawal', targetId: result.payment.withdrawal_id ?? result.payment.withdrawalId,
        details: { providerRef: result.payment.provider_ref ?? result.payment.providerRef, amountCents: result.payment.amount_cents ?? result.payment.amountCents },
        ip: clientIp(request), createdAt: nowIso(),
      });
    }
    return json(result);
  });


  /* ------------------------------- email ------------------------------- */

  // Send one test message to the admin's own address. It exists so that the
  // moment a provider key is added, someone can prove the path works without
  // touching a user's inbox. With no key it refuses and says so.
  router.post('/api/admin/email/test', async (request, { auth }) => {
    const admin = requireCapability(auth, 'settings.write');
    const email = emailServiceFor(ctx);
    if (!email.configured) {
      throw errors.unavailable(
        'EMAIL_NOT_CONFIGURED',
        'No email provider is configured. Set EMAIL_TRANSPORT, EMAIL_API_KEY and EMAIL_FROM, then try again.',
        { feature: 'email' },
      );
    }
    const message = renderEmail('password_changed', {
      lang: pickLang(request.headers.get('accept-language')),
      link: new URL(request.url).origin + '/#/',
    });
    const result = await email.send({
      to: admin.email,
      subject: `[test] ${message.subject}`,
      text: `This is a test from the EarnHub admin panel. No account was changed.\n\n${message.text}`,
      html: message.html,
    });
    return json({ sent: Boolean(result?.delivered), to: admin.email, transport: ctx.config.email.transport });
  });

  /* ------------------------------- MFA -------------------------------- */

  router.get('/api/admin/mfa/status', async (request, { auth }) => {
    const admin = requireCapability(auth, 'mfa.self');
    const row = await ctx.db.get('SELECT totp_enabled, totp_confirmed_at FROM users WHERE id = ?', [admin.id]);
    const codes = await ctx.db.get('SELECT COUNT(*) AS c FROM admin_recovery_codes WHERE user_id = ? AND used_at IS NULL', [admin.id]);
    return json({
      enabled: Boolean(Number(row?.totp_enabled)),
      confirmedAt: row?.totp_confirmed_at ?? null,
      unusedRecoveryCodes: Number(codes?.c ?? 0),
    });
  });

  // Enrolment: returns the secret and the otpauth URI once. Nothing is enabled
  // until the admin proves the app works by sending back a valid code.
  // Who is enrolled and who is not, so a gradual rollout can be followed without
  // reading the database. Read-only; it cannot enrol anybody.
  router.get('/api/admin/mfa/roster', async (request, { auth }) => {
    requireCapability(auth, 'mfa.read');
    const rows = await ctx.db.all(
      `SELECT u.id, u.email, u.display_name, u.admin_role,
              u.totp_enabled, u.totp_confirmed_at,
              (SELECT COUNT(*) FROM admin_recovery_codes c WHERE c.user_id = u.id AND c.used_at IS NULL) AS unused_codes
         FROM users u WHERE u.role = 'admin' AND u.status = 'active'
        ORDER BY u.created_at`,
    );
    const admins = rows.map((r) => ({
      id: r.id, email: r.email, displayName: r.display_name, adminRole: r.admin_role || 'super_admin',
      mfaEnabled: Boolean(Number(r.totp_enabled)), confirmedAt: r.totp_confirmed_at,
      unusedRecoveryCodes: Number(r.unused_codes ?? 0),
    }));
    return json({
      admins,
      enrolled: admins.filter((a) => a.mfaEnabled).length,
      total: admins.length,
      // Enforcement is a deployment decision, not a screen: when it is on, an
      // admin without an enrolled authenticator is refused by requireMfa.
      enforced: Boolean(ctx.config.adminMfaEnforced),
    });
  });

  router.post('/api/admin/mfa/enrol', async (request, { auth }) => {
    const admin = requireCapability(auth, 'mfa.self');
    const secret = generateTotpSecret();
    await ctx.db.run('UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?', [secret, admin.id]);
    const codes = await generateRecoveryCodes(8);
    await ctx.db.run('DELETE FROM admin_recovery_codes WHERE user_id = ?', [admin.id]);
    for (const code of codes) {
      await ctx.db.run(
        'INSERT INTO admin_recovery_codes (id, user_id, code_hash, created_at) VALUES (?,?,?,?)',
        [newId('rcv'), admin.id, await hashRecoveryCode(code), nowIso()],
      );
    }
    return json({
      secret,
      otpauthUri: otpauthUri({ secret, account: admin.email }),
      recoveryCodes: codes,
      note: 'Add the secret to an authenticator app, then confirm with a code. Recovery codes are shown once.',
    });
  });

  router.post('/api/admin/mfa/confirm', async (request, { auth }) => {
    const admin = requireCapability(auth, 'mfa.self');
    const body = await readJson(request);
    const row = await ctx.db.get('SELECT totp_secret FROM users WHERE id = ?', [admin.id]);
    if (!row?.totp_secret) throw errors.conflict('MFA_NOT_STARTED', 'Start enrolment first');
    if (!(await verifyTotp(row.totp_secret, body.code))) {
      throw errors.unauthorized('That code is not valid for this secret');
    }
    await ctx.db.run('UPDATE users SET totp_enabled = 1, totp_confirmed_at = ? WHERE id = ?', [nowIso(), admin.id]);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'admin.mfa_enabled',
      targetType: 'user', targetId: admin.id, details: null, ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ enabled: true });
  });

  router.post('/api/admin/mfa/disable', async (request, { auth }) => {
    const admin = requireCapability(auth, 'mfa.self');
    await requireMfa(ctx, admin, request);
    await ctx.db.run('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_confirmed_at = NULL WHERE id = ?', [admin.id]);
    await ctx.db.run('DELETE FROM admin_recovery_codes WHERE user_id = ?', [admin.id]);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'admin.mfa_disabled',
      targetType: 'user', targetId: admin.id, details: null, ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ enabled: false });
  });

  // Reserve and settlements: the two records that turn expected money into money.
  // The finance report: five money states, revenue, expense, reserve and
  // settlements, each read from the table that owns it.
  router.get('/api/admin/finance/report', async (request, { auth }) => {
    requireCapability(auth, 'finance.read');
    const url = new URL(request.url);
    return json(await financeReport(ctx.db, { range: url.searchParams.get('range') || 'daily' }));
  });

  router.get('/api/admin/finance/overview', async (request, { auth }) => {
    requireCapability(auth, 'finance.read');
    return json(await financeOverview(ctx.db));
  });

  router.post('/api/admin/finance/reserve', async (request, { auth }) => {
    const admin = requireCapability(auth, 'finance.write');
    await requireMfa(ctx, admin, request);
    const body = await readJson(request);
    const movement = await recordReserveMovement(ctx.db, admin, body);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'finance.reserve_movement',
      targetType: 'reserve', targetId: movement.id,
      details: { amountCents: movement.amountCents, direction: movement.direction, ref: movement.ref },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json(movement);
  });

  router.post('/api/admin/finance/settlements', async (request, { auth }) => {
    const admin = requireCapability(auth, 'finance.write');
    await requireMfa(ctx, admin, request);
    const body = await readJson(request);
    const result = await recordSettlement(ctx.db, admin, body);
    if (!result.duplicate) {
      await insertAudit(ctx.db, {
        id: newId('aud'), adminUserId: admin.id, action: 'finance.settlement_recorded',
        targetType: 'settlement', targetId: result.settlement.id,
        details: { provider: result.settlement.provider, amountCents: result.settlement.amount_cents, reference: result.settlement.reference },
        ip: clientIp(request), createdAt: nowIso(),
      });
    }
    return json(result);
  });

  // Platform money settings: the withdrawal fee and the display-only FX rate.
  router.get('/api/admin/settings', async (request, { auth }) => {
    requireCapability(auth, 'settings.read');
    return json({ settings: await getPlatformSettings(ctx.db) });
  });

  router.post('/api/admin/settings', async (request, { auth }) => {
    const admin = requireCapability(auth, 'settings.write');
    await requireMfa(ctx, admin, request);
    const body = await readJson(request);
    const settings = await updatePlatformSettings(ctx.db, admin, body);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'platform_settings.updated',
      targetType: 'platform_settings', targetId: 'money',
      details: { fields: Object.keys(body) }, ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ settings });
  });

  /* ------------------------------- alerts ------------------------------ */

  // What the panel shows without opening every page: the newest alerts and how
  // many are still unread.
  router.get('/api/admin/alerts', async (request, { auth }) => {
    const admin = requireCapability(auth, 'dashboard.read');
    return json(await listAlerts(ctx.db, admin.id));
  });

  router.post('/api/admin/alerts/read', async (request, { auth }) => {
    const admin = requireCapability(auth, 'dashboard.read');
    const body = await readJson(request).catch(() => ({}));
    return json(await markAlertsRead(ctx.db, admin.id, Array.isArray(body?.ids) ? body.ids : null));
  });

  // Withdrawal methods: three states each, and only an admin moves one.
  router.get('/api/admin/withdrawal-methods', async (request, { auth }) => {
    requireCapability(auth, 'settings.read');
    const rows = await listMethods(ctx.db);
    return json({ methods: rows.map((r) => ({ ...r, events: undefined })) });
  });

  router.get('/api/admin/withdrawal-methods/:id/events', async (request, { auth, params }) => {
    requireCapability(auth, 'settings.read');
    return json({ events: await methodEvents(ctx.db, params.id) });
  });

  router.post('/api/admin/withdrawal-methods/:id/config', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'settings.write');
    const body = await readJson(request);
    const method = await updateMethodConfig(ctx.db, admin, params.id, body);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'withdrawal_method.configured',
      targetType: 'withdrawal_method', targetId: params.id,
      details: { fields: Object.keys(body) }, ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ method });
  });

  router.post('/api/admin/withdrawal-methods/:id/state', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'settings.write');
    await requireMfa(ctx, admin, request);
    const body = await readJson(request);
    const method = await setMethodState(ctx.db, admin, params.id, body);
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'withdrawal_method.state_changed',
      targetType: 'withdrawal_method', targetId: params.id,
      details: { state: body.state, testReference: body.testReference ?? null },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ method });
  });

  router.get('/api/admin/finance', async (request, { auth }) => {
    requireCapability(auth, 'finance.read');
    return json(await platformPosition(ctx.db));
  });

  // BitLabs reconciliation: revenue vs credited rewards, read-only.
  // The provider panel: activation conditions, postback outcomes and the
  // postback URL to hand a provider. Nothing here can switch a provider on.
  router.get('/api/admin/providers/panel', async (request, { auth }) => {
    requireCapability(auth, 'providers.read');
    return json(await providerPanel(ctx.db, ctx.config));
  });

  router.get('/api/admin/providers/bitlabs/reconciliation', async (request, { auth }) => {
    requireCapability(auth, 'providers.read');
    return json(await bitlabsReconciliation(ctx.db, ctx.config));
  });

  /* ---------------------------- policies -------------------------- */

  router.get('/api/admin/policies', async (request, { auth }) => {
    requireCapability(auth, 'policies.read');
    return json({
      versions: await listVersions(ctx.db),
      reviewItems: reviewItems(),
    });
  });

  router.get('/api/admin/policies/acceptances', async (request, { auth }) => {
    requireCapability(auth, 'policies.read');
    const url = new URL(request.url);
    return json({
      acceptances: await acceptanceReport(ctx.db, {
        key: url.searchParams.get('key'),
        version: url.searchParams.get('version') ? Number(url.searchParams.get('version')) : null,
      }),
    });
  });

  router.post('/api/admin/policies', async (request, { auth }) => {
    const admin = requireCapability(auth, 'policies.write');
    const body = await readJson(request);
    const result = await publishVersion(ctx.db, {
      key: body.key, lang: body.lang, title: body.title, body: body.body,
      summary: body.summary ?? null, effectiveAt: body.effectiveAt, createdBy: admin.id,
      version: body.version ?? null,
    });
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'policy.publish',
      targetType: 'policy', targetId: `${result.key}@${result.version}`,
      details: { lang: result.lang }, ip: clientIp(request), createdAt: nowIso(),
    });
    return json(result, 201);
  });

  /* --------------------------- support ---------------------------- */

  // Support queue: every ticket with its state, and the newest messages.
  router.get('/api/admin/support/overview', async (request, { auth }) => {
    requireCapability(auth, 'support.read');
    return json(await supportOverview(ctx.db));
  });

  // A notification sent here is a real row the user sees. It never promises
  // money and never moves a balance.
  router.post('/api/admin/notifications/send', async (request, { auth }) => {
    const admin = requireCapability(auth, 'notifications.write');
    const body = await readJson(request);
    const result = await sendNotification(ctx.db, admin, { ...body, ip: clientIp(request) });
    return json(result);
  });

  router.get('/api/admin/notifications/report', async (request, { auth }) => {
    requireCapability(auth, 'support.read');
    return json(await notificationReport(ctx.db));
  });

  router.get('/api/admin/support/tickets', async (request, { auth }) => {
    requireCapability(auth, 'support.read');
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    return json({ tickets: await listAllTickets(ctx.db, { status: status || null }) });
  });

  router.get('/api/admin/support/tickets/:id', async (request, { auth, params }) => {
    requireCapability(auth, 'support.read');
    return json(await getTicket(ctx.db, null, params.id, { admin: true }));
  });

  router.post('/api/admin/support/tickets/:id/messages', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'support.write');
    const body = await readJson(request);
    await getTicket(ctx.db, null, params.id, { admin: true });
    await addMessage(ctx.db, {
      ticketId: params.id, authorRole: 'admin', authorId: admin.id,
      body: body.message, notifyUser: true,
    });
    // The reply is stored and shown in the app whether or not an email could go
    // out; the answer says which of the two happened.
    const email = await sendTicketReply(ctx, {
      ticketId: params.id,
      reply: String(body.message || ''),
      lang: pickLang(body.lang || langFromHeader(request.headers.get('accept-language'))),
      origin: new URL(request.url).origin,
    });
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'support.reply',
      targetType: 'support_ticket', targetId: params.id, details: null,
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ ...(await getTicket(ctx.db, null, params.id, { admin: true })), email });
  });

  router.post('/api/admin/support/tickets/:id/status', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'support.write');
    const body = await readJson(request);
    await getTicket(ctx.db, null, params.id, { admin: true });
    const result = await setTicketStatus(ctx.db, params.id, String(body.status || ''));
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: `support.${body.status}`,
      targetType: 'support_ticket', targetId: params.id, details: null,
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json(result);
  });

  /* ------------------------ reward management --------------------- */

  router.get('/api/admin/ledger', async (request, { auth }) => {
    requireCapability(auth, 'ledger.read');
    const url = new URL(request.url);
    const kind = url.searchParams.get('kind');
    const limit = Math.min(500, Number(url.searchParams.get('limit') || 100));
    const entries = await listAllLedgerEntries(ctx.db, { limit, kind: kind || null });
    return json({
      entries: entries.map((e) => ({
        id: e.id, userId: e.user_id, email: e.email, kind: e.kind,
        amountCents: Number(e.amount_cents), refType: e.ref_type, refId: e.ref_id,
        memo: e.memo, createdBy: e.created_by, createdAt: e.created_at,
      })),
    });
  });

  // Reverse a credit with a written reason. The reversal is its own ledger
  // entry: history is never edited. The user is notified with the reason.
  router.post('/api/admin/ledger/:id/reverse', async (request, { auth, params }) => {
    const admin = requireCapability(auth, 'ledger.reverse');
    const body = await readJson(request);
    const reason = String(body.reason || '').trim();
    if (reason.length < 8) throw errors.badRequest('A written reason of at least 8 characters is required');

    const entry = await getLedgerEntryById(ctx.db, params.id);
    if (!entry) throw errors.notFound('Ledger entry not found');
    const reversible = ['task_reward', 'offer_reward', 'survey_reward', 'ad_reward', 'referral_reward'];
    if (!reversible.includes(entry.kind)) throw errors.badRequest('Only a reward credit can be reversed here');
    if (Number(entry.amount_cents) <= 0) throw errors.badRequest('This entry is not a credit');

    const existing = await getLedgerEntryByKey(ctx.db, `admin:reverse:${entry.id}`);
    if (existing) {
      return json({ reversed: false, duplicate: true, entryId: entry.id, amountCents: Number(entry.amount_cents) });
    }

    let posted;
    try {
      posted = await reverseRewardSafely(ctx.db, {
        userId: entry.user_id,
        amountCents: Number(entry.amount_cents),
        refType: 'admin_reversal',
        refId: entry.id,
        idempotencyKey: `admin:reverse:${entry.id}`,
        memo: `Reversed by admin: ${reason}`,
        createdBy: `admin:${admin.id}`,
      });
    } catch (err) {
      if (err.code === 'INSUFFICIENT_FUNDS') {
        throw errors.conflict(
          'INSUFFICIENT_FUNDS',
          'The user has already spent or withdrawn this reward, so it cannot be reversed from the balance.',
        );
      }
      throw err;
    }

    await notify(ctx.db, {
      userId: entry.user_id,
      kind: 'account',
      title: 'A reward was reversed',
      body: reason,
      link: '#/wallet',
    });
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'ledger.reverse',
      targetType: 'ledger_entry', targetId: entry.id,
      details: { reason, amountCents: Number(entry.amount_cents) },
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json({ reversed: !posted.duplicate, entryId: entry.id, amountCents: Number(entry.amount_cents) });
  });

  /* --------------------------- fraud alerts ----------------------- */

  router.get('/api/admin/fraud', async (request, { auth }) => {
    requireCapability(auth, 'fraud.read');
    const url = new URL(request.url);
    const severity = url.searchParams.get('severity');
    const kind = url.searchParams.get('kind');
    const rows = await listActivityFiltered(ctx.db, { severity: severity || null, kind: kind || null, limit: 200 });
    return json({
      alerts: rows.map((r) => ({
        id: r.id, kind: r.kind, severity: r.severity, userId: r.user_id,
        ip: r.ip, details: r.details, createdAt: r.created_at,
      })),
    });
  });

  /* ------------------------ provider monitoring ------------------- */

  router.get('/api/admin/providers', async (request, { auth }) => {
    requireCapability(auth, 'providers.read');
    const bitlabs = await bitlabsReconciliation(ctx.db, ctx.config);
    return json({
      providers: providerStatus(ctx.config),
      bitlabs,
      events: await listProviderEvents(ctx.db, 20),
    });
  });

  router.get('/api/admin/audit-log', async (request, { auth }) => {
    requireCapability(auth, 'audit.read');
    return json({ entries: await listAudit(ctx.db) });
  });

  router.get('/api/admin/activity', async (request, { auth }) => {
    requireCapability(auth, 'audit.read');
    return json({ activity: await listActivity(ctx.db), providerEvents: await listProviderEvents(ctx.db) });
  });
}
