import { errors } from '../../core/errors.js';
import { json, readJson, clientIp } from '../responses.js';
import { publicUser } from '../../services/auth.js';
import { getWalletSummary, getStatement } from '../../services/ledger.js';
import { listAvailableTasks, claimTask } from '../../services/tasks.js';
import { createWithdrawal } from '../../services/withdrawals.js';
import { listMethodsForUser } from '../../services/withdrawal-methods.js';
import { providerStatus } from '../../services/providers.js';
import { moonetixWallUrl } from '../../providers/moonetix-postback.js';
import { listOffers, listWithdrawalsForUser, listReferrals, listCompletions, updateUserProfile, getUserById } from '../../db/repo.js';
import { hashPassword, verifyPassword, passwordProblems } from '../../core/password.js';
import { revokeAllSessions } from '../../db/repo.js';
import { listNotifications, unreadCount, markRead, markAllRead, notify } from '../../services/notifications.js';
import { sendTicketOpened, sendPasswordChanged } from '../../services/email-notifications.js';
import { pickLang, langFromHeader } from '../../services/email-templates.js';
import { createTicket, listTickets, getTicket, addMessage } from '../../services/support.js';
import { getSettings, updateSettings } from '../../services/settings.js';
import { faqFor } from '../../content/faq.js';
import { listDocuments, getDocument, consentStatus, recordAcceptances } from '../../services/policies.js';

const requireUser = (auth) => {
  if (!auth) throw errors.unauthorized();
  return auth.user;
};

export function registerUserRoutes(router, ctx) {
  router.get('/api/dashboard', async (request, { auth }) => {
    const user = requireUser(auth);
    const wallet = await getWalletSummary(ctx.db, user.id, ctx.config);
    const tasks = await listAvailableTasks(ctx.db, user.id);
    const statement = await getStatement(ctx.db, user.id, { limit: 5 });
    const referrals = await listReferrals(ctx.db, user.id);
    const withdrawals = await listWithdrawalsForUser(ctx.db, user.id);
    return json({
      user: publicUser(user),
      wallet,
      tasks: {
        available: tasks.filter((t) => !t.completed).length,
        completed: tasks.filter((t) => t.completed).length,
      },
      recentTransactions: statement.entries,
      referrals: {
        code: user.referral_code,
        invited: referrals.length,
        rewarded: referrals.filter((r) => r.referral_rewarded_at).length,
      },
      withdrawals: {
        enabled: ctx.config.withdrawalsEnabled,
        pending: withdrawals.filter((w) => w.status === 'pending_review').length,
      },
      providers: providerStatus(ctx.config),
      limits: {
        dailyEarningCapCents: ctx.config.dailyEarningCapCents,
        minWithdrawalCents: ctx.config.minWithdrawalCents,
      },
    });
  });

  router.get('/api/tasks', async (request, { auth }) => {
    const user = requireUser(auth);
    return json({ tasks: await listAvailableTasks(ctx.db, user.id) });
  });

  router.post('/api/tasks/:id/claim', async (request, { auth, params }) => {
    const user = requireUser(auth);
    const body = await readJson(request);
    const idempotencyKey = request.headers.get('idempotency-key') || body.idempotencyKey;
    const result = await claimTask(ctx, user, params.id, idempotencyKey, clientIp(request));
    if (!result.duplicate) {
      await notify(ctx.db, {
        userId: user.id,
        kind: 'reward',
        title: 'Reward posted to your ledger',
        body: `+${(Number(result.completion.reward_cents) / 100).toFixed(2)} USD for "${result.task?.title ?? 'a task'}"`,
        link: '#/wallet',
      });
    }
    return json({
      ok: true,
      duplicate: result.duplicate,
      completionId: result.completion.id,
      rewardCents: Number(result.completion.reward_cents),
      balanceCents: result.balanceCents,
      completedAt: result.completion.created_at,
    }, result.duplicate ? 200 : 201);
  });

  router.get('/api/offers', async (request, { auth }) => {
    requireUser(auth);
    const offers = await listOffers(ctx.db);
    return json({
      offers: offers.map((o) => ({
        id: o.id, title: o.title, description: o.description, provider: o.provider,
        payoutCents: Number(o.payout_cents), status: o.status,
        enabled: Boolean(ctx.config.providers[o.provider]?.secret),
      })),
      note: 'Nothing is published in EarnHub\'s own offer catalogue right now. The partner offer wall is the live source: its rewards are credited only by a signed provider callback from the partner.',
    });
  });

  // The offer wall belongs to the provider, and the link that opens it is signed
  // here: the salt never reaches the browser, and a user cannot change the id in
  // the URL to earn into somebody else's account.
  router.get('/api/earn/wall', async (request, { auth }) => {
    const user = requireUser(auth);
    const m = ctx.config.moonetix || {};
    if (!(m.enabled && m.live && m.secret && m.linkSalt && m.appId)) {
      return json({ available: false, provider: 'moonetix', reason: 'not_active' });
    }
    const url = moonetixWallUrl({ appId: m.appId, userId: user.id, salt: m.linkSalt });
    if (!url) return json({ available: false, provider: 'moonetix', reason: 'not_configured' });
    return json({ available: true, provider: 'moonetix', label: 'Moonetix', url });
  });

  router.post('/api/offers/:id/start', async (request, { auth, params }) => {
    requireUser(auth);
    const provider = String(params.id).split('-')[0];
    if (!ctx.config.providers[provider]?.secret) {
      throw errors.conflict(
        'PROVIDER_NOT_CONFIGURED',
        'This offer needs an external provider that is not connected yet. No reward can be earned from it.',
        { provider },
      );
    }
    throw errors.conflict('OFFER_NOT_AVAILABLE', 'Offer launch is not implemented until the provider is connected');
  });

  router.get('/api/wallet', async (request, { auth }) => {
    const user = requireUser(auth);
    const wallet = await getWalletSummary(ctx.db, user.id, ctx.config);
    const statement = await getStatement(ctx.db, user.id, { limit: 50 });
    return json({ wallet, entries: statement.entries });
  });

  router.get('/api/wallet/transactions', async (request, { auth }) => {
    const user = requireUser(auth);
    const url = new URL(request.url);
    const limit = Math.min(100, Number(url.searchParams.get('limit') || 50));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    return json(await getStatement(ctx.db, user.id, { limit, offset }));
  });

  router.post('/api/withdrawals', async (request, { auth }) => {
    const user = requireUser(auth);
    const body = await readJson(request);
    const request_ = await createWithdrawal(ctx, user, body);
    return json({ withdrawal: request_ }, 201);
  });

  router.get('/api/withdrawals', async (request, { auth }) => {
    const user = requireUser(auth);
    return json({
      enabled: ctx.config.withdrawalsEnabled,
      withdrawals: await listWithdrawalsForUser(ctx.db, user.id),
    });
  });

  router.get('/api/referrals', async (request, { auth }) => {
    const user = requireUser(auth);
    const invited = await listReferrals(ctx.db, user.id);
    return json({
      code: user.referral_code,
      invitedCount: invited.length,
      rewardedCount: invited.filter((r) => r.referral_rewarded_at).length,
      invited: invited.map((r) => ({
        displayName: r.display_name, joinedAt: r.created_at, rewarded: Boolean(r.referral_rewarded_at),
      })),
      rule: 'The bonus is posted to the ledger only after the invited account completes its first server-verified task.',
    });
  });

  router.get('/api/providers', async () => json({ providers: providerStatus(ctx.config) }));

  // Withdrawal methods valid for this user's country. A method is listed only
  // once an admin has configured it, and it is selectable only when it is live.
  router.get('/api/withdrawal-methods', async (request, { auth }) => {
    const user = requireUser(auth);
    return json(await listMethodsForUser(ctx.db, user, ctx.config));
  });

  router.patch('/api/me', async (request, { auth }) => {
    const user = requireUser(auth);
    const body = await readJson(request);
    const fields = {};
    if (body.displayName !== undefined) {
      const name = String(body.displayName).trim();
      if (name.length < 2 || name.length > 60) throw errors.badRequest('Display name must be 2-60 characters');
      fields.display_name = name;
    }
    if (body.country !== undefined) fields.country = String(body.country).trim().slice(0, 60);
    if (!Object.keys(fields).length) throw errors.badRequest('Nothing to update');
    await updateUserProfile(ctx.db, user.id, fields);
    return json({ user: publicUser(await getUserById(ctx.db, user.id)) });
  });

  router.post('/api/me/password', async (request, { auth }) => {
    const user = requireUser(auth);
    const body = await readJson(request);
    if (!(await verifyPassword(String(body.currentPassword || ''), user.password_hash))) {
      throw errors.forbidden('Current password is wrong');
    }
    const problems = passwordProblems(String(body.newPassword || ''));
    if (problems.length) throw errors.badRequest(problems.join('. '), { problems });
    await updateUserProfile(ctx.db, user.id, {
      password_hash: await hashPassword(String(body.newPassword), ctx.config.passwordCost),
    });
    await revokeAllSessions(ctx.db, user.id);
    // The reader is told their password changed, so a change they did not make
    // is visible. A mail failure never fails the change itself.
    await sendPasswordChanged(ctx, {
      user,
      lang: langFromHeader(request.headers.get('accept-language')),
      origin: new URL(request.url).origin,
    });
    return json({ ok: true, message: 'Password changed. Please sign in again.' });
  });

  router.get('/api/me/completions', async (request, { auth }) => {
    const user = requireUser(auth);
    return json({ completions: await listCompletions(ctx.db, user.id) });
  });

  /* ------------------------- notifications ------------------------- */

  router.get('/api/notifications', async (request, { auth }) => {
    const user = requireUser(auth);
    return json({
      notifications: await listNotifications(ctx.db, user.id),
      unread: await unreadCount(ctx.db, user.id),
    });
  });

  router.get('/api/notifications/unread-count', async (request, { auth }) => {
    const user = requireUser(auth);
    return json({ unread: await unreadCount(ctx.db, user.id) });
  });

  router.post('/api/notifications/:id/read', async (request, { auth, params }) => {
    const user = requireUser(auth);
    const result = await markRead(ctx.db, user.id, params.id);
    return json({ ...result, unread: await unreadCount(ctx.db, user.id) });
  });

  router.post('/api/notifications/read-all', async (request, { auth }) => {
    const user = requireUser(auth);
    const result = await markAllRead(ctx.db, user.id);
    return json({ ...result, unread: 0 });
  });

  /* ----------------------------- support --------------------------- */

  router.get('/api/support/tickets', async (request, { auth }) => {
    const user = requireUser(auth);
    return json({ tickets: await listTickets(ctx.db, user.id) });
  });

  router.post('/api/support/tickets', async (request, { auth }) => {
    const user = requireUser(auth);
    const body = await readJson(request);
    const ticket = await createTicket(ctx.db, user, body);
    // A confirmation the moment a provider key exists; never a reason to fail
    // the ticket itself.
    const email = await sendTicketOpened(ctx, {
      ticket: { id: ticket.id, reference: ticket.reference, subject: ticket.subject },
      user,
      lang: pickLang(body.lang || langFromHeader(request.headers.get('accept-language'))),
      origin: new URL(request.url).origin,
    });
    return json({ ticket, email }, 201);
  });

  router.get('/api/support/tickets/:id', async (request, { auth, params }) => {
    const user = requireUser(auth);
    return json(await getTicket(ctx.db, user.id, params.id));
  });

  router.post('/api/support/tickets/:id/messages', async (request, { auth, params }) => {
    const user = requireUser(auth);
    await getTicket(ctx.db, user.id, params.id); // ownership check
    const body = await readJson(request);
    await addMessage(ctx.db, {
      ticketId: params.id, authorRole: 'user', authorId: user.id, body: body.message,
    });
    return json(await getTicket(ctx.db, user.id, params.id));
  });

  /* ---------------------------- settings --------------------------- */

  router.get('/api/settings', async (request, { auth }) => {
    const user = requireUser(auth);
    return json({ settings: await getSettings(ctx.db, user.id) });
  });

  router.patch('/api/settings', async (request, { auth }) => {
    const user = requireUser(auth);
    const body = await readJson(request);
    return json({ settings: await updateSettings(ctx.db, user.id, body) });
  });

  /* ---------------------------- policies --------------------------- */

  router.get('/api/policies', async (request) => {
    const url = new URL(request.url);
    const lang = url.searchParams.get('lang') || 'en';
    return json({ language: lang === 'ar' ? 'ar' : 'en', documents: await listDocuments(ctx.db, lang) });
  });

  router.get('/api/policies/status', async (request, { auth }) => {
    const user = requireUser(auth);
    const url = new URL(request.url);
    return json(await consentStatus(ctx.db, user.id, url.searchParams.get('lang') || 'en', ctx.config.policies?.extraRequired ?? []));
  });

  router.get('/api/policies/:key', async (request, { params }) => {
    const url = new URL(request.url);
    return json({ document: await getDocument(ctx.db, params.key, url.searchParams.get('lang') || 'en') });
  });

  router.post('/api/policies/accept', async (request, { auth }) => {
    const user = requireUser(auth);
    const body = await readJson(request);
    const recorded = await recordAcceptances(ctx.db, user, body.keys, {
      ip: clientIp(request), userAgent: request.headers.get('user-agent'),
      // The language on screen when the box was ticked, so the record can show
      // which of the two texts was accepted.
      lang: body.lang === 'ar' ? 'ar' : 'en',
    });
    return json({ recorded, status: await consentStatus(ctx.db, user.id, 'en', ctx.config.policies?.extraRequired ?? []) });
  });

  /* ------------------------------- faq ----------------------------- */

  router.get('/api/faq', async (request) => {
    const url = new URL(request.url);
    const lang = url.searchParams.get('lang') || 'en';
    return json({ language: lang === 'ar' ? 'ar' : 'en', entries: faqFor(lang) });
  });
}
