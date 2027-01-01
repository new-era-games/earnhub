import { newId } from '../core/ids.js';
import { insertAudit, nowIso } from '../db/repo.js';
import { notify } from './notifications.js';
import { can } from './admin-roles.js';
import { emailServiceFor } from './email-notifications.js';
import { renderEmail } from './email-templates.js';

/**
 * Alerts for the people who run the platform.
 *
 * Two channels, because they answer two different questions:
 *   - the in-panel notification is the record, with an unread count;
 *   - the email is what reaches the owner when the panel is closed.
 *
 * An alert never decides anything and never moves money. It says that
 * something happened and where to look.
 */

/** Every admin who holds this capability, as user rows. */
export async function adminsFor(db, capability) {
  const rows = await db.all("SELECT * FROM users WHERE role = 'admin' ORDER BY created_at");
  return rows.filter((row) => can({ role: 'admin', admin_role: row.admin_role }, capability));
}

/**
 * Record an alert for the admins who can act on it, and email the owner once.
 * The email goes to the first super admin with an address, so a request never
 * lands in nobody's inbox.
 */
export async function alertAdmins(ctx, { capability, title, body = null, link = '/admin', details = [], dedupeKey = null } = {}) {
  const { db, config } = ctx;
  const admins = await adminsFor(db, capability);
  let skipped = 0;
  for (const admin of admins) {
    // One alert per thing, per admin: a retried request or a redelivered event
    // must not turn into a second notification. The key is the link, which
    // names the exact record the alert is about.
    if (dedupeKey) {
      const seen = await db.get(
        'SELECT id FROM notifications WHERE user_id = ? AND link = ? LIMIT 1', [admin.id, dedupeKey],
      );
      if (seen) { skipped += 1; continue; }
    }
    await notify(db, { userId: admin.id, kind: 'withdrawal', title, body, link: dedupeKey || link });
  }
  const owner = admins.find((a) => a.email) || null;
  const email = emailServiceFor(ctx);
  let emailed = false;
  if (owner && email.configured) {
    try {
      const message = renderEmail('admin_alert', { lang: 'en', link: absoluteLink(config, link), details });
      const result = await email.send({
        to: owner.email, subject: message.subject, text: message.text, html: message.html,
      });
      emailed = Boolean(result?.delivered);
    } catch {
      // A mail failure never fails the action that raised the alert.
      emailed = false;
    }
  }
  // Success and failure are both written down, so "did the owner hear about it"
  // has an answer later instead of being a guess.
  await insertAudit(db, {
    id: newId('aud'),
    adminUserId: 'system',
    action: emailed ? 'admin_alert.sent' : 'admin_alert.failed',
    targetType: 'notification',
    targetId: dedupeKey || link,
    details: { capability, title, admins: admins.length, skipped, emailed, owner: owner?.email ?? null },
  });
  return { admins: admins.length, skipped, emailed, owner: owner?.email ?? null, at: nowIso() };
}

function absoluteLink(config, link) {
  const origin = String(config.allowedOrigins?.[0] || config.clientOrigin || '').split(',')[0].trim()
    || 'https://earnhub-admin.pages.dev';
  return `${origin.replace(/\/+$/, '')}${link.startsWith('/') ? '' : '/'}${link}`;
}

/** The panel's list: newest first, with the unread count on top. */
export async function listAlerts(db, adminId, { limit = 30 } = {}) {
  const rows = await db.all(
    `SELECT id, kind, title, body, link, read_at, created_at
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    [adminId, limit],
  );
  const unread = await db.get(
    'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [adminId],
  );
  return { unread: Number(unread?.n ?? 0), alerts: rows };
}

export async function markAlertsRead(db, adminId, ids = null) {
  const at = nowIso();
  if (Array.isArray(ids) && ids.length) {
    for (const id of ids) {
      await db.run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL', [at, id, adminId]);
    }
    return { marked: ids.length };
  }
  const res = await db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [at, adminId]);
  return { marked: res?.changes ?? 0 };
}

export const ALERT_KINDS = ['withdrawal'];
export { newId };
