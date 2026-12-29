import { errors } from '../../core/errors.js';
import { json, readJson, clientIp } from '../responses.js';
import { publicUser } from '../../services/auth.js';
import { getWalletSummary, getStatement, getGlobalTotals } from '../../services/ledger.js';
import { decideWithdrawal, recordPayout } from '../../services/withdrawals.js';
import { platformPosition } from '../../services/balances.js';
import { bitlabsReconciliation } from '../../services/bitlabs.js';
import { listAllTickets, getTicket, addMessage, setTicketStatus } from '../../services/support.js';
import { notify } from '../../services/notifications.js';
import { postLedgerEntry } from '../../services/ledger.js';
import { newId } from '../../core/ids.js';
import {
  listUsers, getUserById, setUserStatus, listWithdrawals, insertAudit, listAudit,
  listActivity, adminStats, listProviderEvents, listWithdrawalPayments, nowIso,
} from '../../db/repo.js';

function requireAdmin(auth) {
  if (!auth) throw errors.unauthorized();
  if (auth.user.role !== 'admin') {
    throw errors.forbidden('Admin access required');
  }
  return auth.user;
}

export function registerAdminRoutes(router, ctx) {
  router.get('/api/admin/stats', async (request, { auth }) => {
    requireAdmin(auth);
    const stats = await adminStats(ctx.db);
    const totals = await getGlobalTotals(ctx.db);
    return json({ stats, ledger: totals, providers: Object.values(ctx.config.providers).map((p) => ({
      key: p.key, label: p.label, configured: Boolean(p.secret),
    })) });
  });

  router.get('/api/admin/users', async (request, { auth }) => {
    requireAdmin(auth);
    const url = new URL(request.url);
    const search = url.searchParams.get('search') || '';
    const limit = Math.min(100, Number(url.searchParams.get('limit') || 50));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const users = await listUsers(ctx.db, { search, limit, offset });
    const withBalances = [];
    for (const u of users) {
      const wallet = await getWalletSummary(ctx.db, u.id, ctx.config);
      withBalances.push({ ...publicUser(u), riskScore: u.risk_score, balanceCents: wallet.balanceCents });
    }
    return json({ users: withBalances });
  });

  router.get('/api/admin/users/:id', async (request, { auth, params }) => {
    requireAdmin(auth);
    const user = await getUserById(ctx.db, params.id);
    if (!user) throw errors.notFound('User not found');
    const wallet = await getWalletSummary(ctx.db, user.id, ctx.config);
    const statement = await getStatement(ctx.db, user.id, { limit: 100 });
    return json({
      user: { ...publicUser(user), riskScore: user.risk_score, signupIp: user.signup_ip },
      wallet,
      entries: statement.entries,
    });
  });

  router.post('/api/admin/users/:id/status', async (request, { auth, params }) => {
    const admin = requireAdmin(auth);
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
    const admin = requireAdmin(auth);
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
    requireAdmin(auth);
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    return json({
      enabled: ctx.config.withdrawalsEnabled,
      withdrawals: await listWithdrawals(ctx.db, { status }),
    });
  });

  router.post('/api/admin/withdrawals/:id/decision', async (request, { auth, params }) => {
    const admin = requireAdmin(auth);
    const body = await readJson(request);
    const updated = await decideWithdrawal(ctx, admin, params.id, String(body.decision || ''), body.note);
    await notify(ctx.db, {
      userId: updated.user_id,
      kind: 'withdrawal',
      title: `Withdrawal ${updated.status}`,
      body: body.note ? String(body.note).slice(0, 200) : 'Your withdrawal request was reviewed.',
      link: '#/wallet',
    });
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
    const admin = requireAdmin(auth);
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

  router.get('/api/admin/withdrawals/payments', async (request, { auth }) => {
    requireAdmin(auth);
    return json({ payments: await listWithdrawalPayments(ctx.db) });
  });

  router.get('/api/admin/finance', async (request, { auth }) => {
    requireAdmin(auth);
    return json(await platformPosition(ctx.db));
  });

  // BitLabs reconciliation: revenue vs credited rewards, read-only.
  router.get('/api/admin/providers/bitlabs/reconciliation', async (request, { auth }) => {
    requireAdmin(auth);
    return json(await bitlabsReconciliation(ctx.db, ctx.config));
  });

  /* --------------------------- support ---------------------------- */

  router.get('/api/admin/support/tickets', async (request, { auth }) => {
    requireAdmin(auth);
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    return json({ tickets: await listAllTickets(ctx.db, { status: status || null }) });
  });

  router.get('/api/admin/support/tickets/:id', async (request, { auth, params }) => {
    requireAdmin(auth);
    return json(await getTicket(ctx.db, null, params.id, { admin: true }));
  });

  router.post('/api/admin/support/tickets/:id/messages', async (request, { auth, params }) => {
    const admin = requireAdmin(auth);
    const body = await readJson(request);
    await getTicket(ctx.db, null, params.id, { admin: true });
    await addMessage(ctx.db, {
      ticketId: params.id, authorRole: 'admin', authorId: admin.id,
      body: body.message, notifyUser: true,
    });
    await insertAudit(ctx.db, {
      id: newId('aud'), adminUserId: admin.id, action: 'support.reply',
      targetType: 'support_ticket', targetId: params.id, details: null,
      ip: clientIp(request), createdAt: nowIso(),
    });
    return json(await getTicket(ctx.db, null, params.id, { admin: true }));
  });

  router.post('/api/admin/support/tickets/:id/status', async (request, { auth, params }) => {
    const admin = requireAdmin(auth);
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

  router.get('/api/admin/audit-log', async (request, { auth }) => {
    requireAdmin(auth);
    return json({ entries: await listAudit(ctx.db) });
  });

  router.get('/api/admin/activity', async (request, { auth }) => {
    requireAdmin(auth);
    return json({ activity: await listActivity(ctx.db), providerEvents: await listProviderEvents(ctx.db) });
  });
}
