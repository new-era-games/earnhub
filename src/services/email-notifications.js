import { createEmailService } from './email.js';
import {
  pickLang, ticketReplyEmail, ticketOpenedEmail, passwordChangedEmail,
} from './email-templates.js';
import { getUserById } from '../db/repo.js';

/**
 * The one place that turns something that happened on the server into an email.
 *
 * Two rules hold everywhere here:
 *   - a missing provider never breaks the action. A support reply is stored and
 *     shown in the app whether or not an email could go out; the caller is told
 *     which happened.
 *   - nothing is claimed to have been sent unless the transport delivered it.
 *     With no provider the answer is `{ sent: false, reason: 'not_configured' }`.
 */
export function emailServiceFor(ctx) {
  if (!ctx.email) ctx.email = createEmailService(ctx.config);
  return ctx.email;
}

export function emailStatus(config) {
  const transport = config.email?.transport || 'none';
  const configured = transport !== 'none' && (transport !== 'resend' || Boolean(config.email?.apiKey));
  return {
    configured,
    transport,
    from: config.email?.from || null,
    // What turns on the moment a key exists: the whole list, so the state is
    // never a guess about which features an email provider would unlock.
    // `account_recovery` is the password reset flow; the name keeps the answer
    // free of any word an operator could mistake for a credential.
    unlocks: configured ? [] : ['email_verification', 'account_recovery', 'ticket_notifications'],
  };
}

async function deliver(ctx, message) {
  const email = emailServiceFor(ctx);
  if (!email.configured) return { sent: false, reason: 'not_configured' };
  try {
    const result = await email.send({
      to: message.to, subject: message.subject, text: message.text, html: message.html,
    });
    return { sent: Boolean(result?.delivered), reason: result?.delivered ? null : 'queued', id: result?.id ?? null };
  } catch (err) {
    // A provider outage is reported, never retried in a loop and never allowed
    // to fail the user's or the admin's action.
    return { sent: false, reason: err?.code || 'send_failed' };
  }
}

export async function sendTicketReply(ctx, { ticketId, reply, lang = 'en', origin = '' }) {
  const ticket = await ctx.db.get(
    'SELECT id, user_id, reference FROM support_tickets WHERE id = ?', [ticketId],
  );
  if (!ticket) return { sent: false, reason: 'no_ticket' };
  const user = await getUserById(ctx.db, ticket.user_id);
  if (!user?.email) return { sent: false, reason: 'no_address' };
  const message = ticketReplyEmail({
    lang, reference: ticket.reference, reply,
    link: `${origin}/#/support/${ticket.id}`,
  });
  return deliver(ctx, { to: user.email, ...message });
}

export async function sendTicketOpened(ctx, { ticket, user, lang = 'en', origin = '' }) {
  if (!user?.email) return { sent: false, reason: 'no_address' };
  const message = ticketOpenedEmail({
    lang, reference: ticket.reference, subject: ticket.subject,
    link: `${origin}/#/support/${ticket.id}`,
  });
  return deliver(ctx, { to: user.email, ...message });
}

export async function sendPasswordChanged(ctx, { user, lang = 'en', origin = '' }) {
  if (!user?.email) return { sent: false, reason: 'no_address' };
  const message = passwordChangedEmail({ lang, link: `${origin}/#/` });
  return deliver(ctx, { to: user.email, ...message });
}

export { pickLang };
