import { errors } from '../../core/errors.js';
import { json, readJson, clientIp } from '../responses.js';
import { newId, newToken, sha256 } from '../../core/ids.js';
import { hashPassword, passwordProblems } from '../../core/password.js';
import { publicUser } from '../../services/auth.js';
import { createEmailService } from '../../services/email.js';
import { verificationEmail, passwordResetEmail, langFromHeader, pickLang } from '../../services/email-templates.js';
import { sendPasswordChanged } from '../../services/email-notifications.js';
import { flagActivity } from '../../services/fraud.js';
import { getWalletSummary, getStatement } from '../../services/ledger.js';
import { getSettings } from '../../services/settings.js';
import { listTickets } from '../../services/support.js';
import { listNotifications } from '../../services/notifications.js';
import {
  listCompletions, listWithdrawalsForUser, listReferrals,
} from '../../db/repo.js';
import {
  getUserById, getUserByEmail, insertEmailVerification, getEmailVerificationByHash,
  consumeEmailVerification, markEmailVerified, insertPasswordReset, getPasswordResetByHash,
  consumePasswordReset, updateUserProfile, revokeAllSessions, nowIso,
} from '../../db/repo.js';

const requireUser = (auth) => {
  if (!auth) throw errors.unauthorized();
  return auth.user;
};

/**
 * Email verification and password recovery are wired end to end, but with no
 * email provider configured every send returns 503 EMAIL_NOT_CONFIGURED and
 * nothing is pretended to have been delivered.
 */
export function registerAccountRoutes(router, ctx) {
  const email = ctx.email || createEmailService(ctx.config);
  ctx.email = email;

  // Everything the platform holds about the signed-in user, in one answer. The
  // privacy page says a person can get their data; this is how. It is read-only
  // and scoped to the caller: no other account can appear in it.
  router.get('/api/account/export', async (request, { auth }) => {
    const user = requireUser(auth);
    const db = ctx.db;
    const [wallet, statement, settings, tickets, notifications, completions, withdrawals, referrals, acceptances] =
      await Promise.all([
        getWalletSummary(db, user.id, ctx.config),
        getStatement(db, user.id, { limit: 1000 }),
        getSettings(db, user.id),
        listTickets(db, user.id, { limit: 100 }),
        listNotifications(db, user.id, { limit: 500 }),
        listCompletions(db, user.id, 1000),
        listWithdrawalsForUser(db, user.id),
        listReferrals(db, user.id),
        db.all('SELECT doc_key, version, accepted_at FROM policy_acceptances WHERE user_id = ? ORDER BY accepted_at', [user.id]),
      ]);
    return json({
      exportedAt: nowIso(),
      format: 'earnhub-account-export/1',
      account: publicUser(user),
      settings,
      wallet,
      ledger: statement.entries,
      completions,
      withdrawals,
      referrals,
      tickets: await Promise.all(tickets.map(async (t) => ({
        reference: t.reference, category: t.category, subject: t.subject, status: t.status,
        createdAt: t.createdAt, updatedAt: t.updatedAt,
        messages: await db.all(
          'SELECT author_role, body, created_at FROM support_messages WHERE ticket_id = ? ORDER BY created_at',
          [t.id],
        ),
      }))),
      notifications,
      acceptedPolicies: acceptances,
    });
  });

  router.post('/api/auth/verify-email/request', async (request, { auth }) => {
    const user = requireUser(auth);
    if (user.email_verified) return json({ ok: true, alreadyVerified: true });
    if (!email.configured) {
      throw errors.unavailable(
        'EMAIL_NOT_CONFIGURED',
        'Email verification needs an email provider. No message was sent and no token was created.',
        { feature: 'email_verification' },
      );
    }
    const token = newToken();
    await insertEmailVerification(ctx.db, {
      id: newId('ev'), userId: user.id, tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + ctx.config.email.verifyTtlHours * 3600 * 1000).toISOString(),
      createdAt: nowIso(),
    });
    const link = `${new URL(request.url).origin}/#/verify-email?token=${token}`;
    const message = verificationEmail({
      lang: langFromHeader(request.headers.get('accept-language')),
      link,
      ttlHours: ctx.config.email.verifyTtlHours,
    });
    await email.send({ to: user.email, subject: message.subject, text: message.text, html: message.html });
    return json({ ok: true, sent: true });
  });

  router.post('/api/auth/verify-email/confirm', async (request) => {
    const body = await readJson(request);
    const token = String(body.token || '').trim();
    if (!token) throw errors.badRequest('A verification token is required');
    const row = await getEmailVerificationByHash(ctx.db, sha256(token));
    if (!row || row.consumed_at || new Date(row.expires_at).getTime() <= Date.now()) {
      throw errors.badRequest('This verification link is invalid or has expired');
    }
    const consumed = await consumeEmailVerification(ctx.db, row.id);
    if (consumed.changes !== 1) throw errors.conflict('ALREADY_USED', 'This verification link was already used');
    await markEmailVerified(ctx.db, row.user_id);
    const user = await getUserById(ctx.db, row.user_id);
    return json({ ok: true, user: publicUser(user) });
  });

  router.post('/api/auth/password-reset/request', async (request) => {
    const body = await readJson(request);
    const address = String(body.email || '').trim().toLowerCase();
    if (!address) throw errors.badRequest('An email address is required');
    if (!email.configured) {
      throw errors.unavailable(
        'EMAIL_NOT_CONFIGURED',
        'Password recovery needs an email provider. No message was sent and no reset token was created.',
        { feature: 'password_reset' },
      );
    }
    const user = await getUserByEmail(ctx.db, address);
    if (user) {
      const token = newToken();
      await insertPasswordReset(ctx.db, {
        id: newId('pr'), userId: user.id, tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + ctx.config.email.resetTtlMinutes * 60 * 1000).toISOString(),
        createdAt: nowIso(),
      });
      const message = passwordResetEmail({
        lang: langFromHeader(request.headers.get('accept-language')),
        link: `${new URL(request.url).origin}/#/reset-password?token=${token}`,
        ttlMinutes: ctx.config.email.resetTtlMinutes,
      });
      await email.send({ to: user.email, subject: message.subject, text: message.text, html: message.html });
      await flagActivity(ctx.db, { userId: user.id, kind: 'password_reset_requested', severity: 'info', ip: clientIp(request) });
    }
    // Same response whether or not the account exists (no account enumeration).
    return json({ ok: true, message: 'If that address has an account, a reset link has been sent.' });
  });

  router.post('/api/auth/password-reset/confirm', async (request) => {
    const body = await readJson(request);
    const token = String(body.token || '').trim();
    const problems = passwordProblems(String(body.newPassword || ''));
    if (!token) throw errors.badRequest('A reset token is required');
    if (problems.length) throw errors.badRequest(problems.join('. '), { problems });

    const row = await getPasswordResetByHash(ctx.db, sha256(token));
    if (!row || row.consumed_at || new Date(row.expires_at).getTime() <= Date.now()) {
      throw errors.badRequest('This reset link is invalid or has expired');
    }
    const consumed = await consumePasswordReset(ctx.db, row.id);
    if (consumed.changes !== 1) throw errors.conflict('ALREADY_USED', 'This reset link was already used');

    await updateUserProfile(ctx.db, row.user_id, {
      password_hash: await hashPassword(String(body.newPassword), ctx.config.passwordCost),
    });
    await revokeAllSessions(ctx.db, row.user_id);
    // Tell the account owner, in their language, that this happened. A missing
    // provider never turns a completed reset into an error.
    const owner = await getUserById(ctx.db, row.user_id);
    const notice = await sendPasswordChanged(ctx, {
      user: owner,
      lang: pickLang(body.lang || langFromHeader(request.headers.get('accept-language'))),
      origin: new URL(request.url).origin,
    });
    return json({ ok: true, message: 'Password updated. Please sign in again.', email: notice });
  });
}
