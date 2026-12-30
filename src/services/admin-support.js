import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { nowIso } from '../db/repo.js';
import { NOTIFICATION_KINDS } from './notifications.js';

// Support and notifications, for the admin panel.
//
// A notification sent from here is a real row a real user sees. It never
// promises money and it never changes a balance: it says something the server
// already knows.

export const TICKET_STATUSES = ['open', 'awaiting_user', 'resolved', 'closed'];

export async function supportOverview(db) {
  const [tickets, counts, recentMessages] = await Promise.all([
    db.all(
      `SELECT t.id, t.reference, t.category, t.subject, t.status, t.created_at, t.updated_at,
              u.email AS user_email, u.display_name AS user_name,
              (SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id = t.id) AS messages
         FROM support_tickets t JOIN users u ON u.id = t.user_id
        ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'awaiting_user' THEN 1 ELSE 2 END,
                 t.updated_at DESC
        LIMIT 100`,
    ),
    db.all('SELECT status, COUNT(*) AS count FROM support_tickets GROUP BY status'),
    db.all(
      `SELECT m.ticket_id, m.author_role, m.body, m.created_at FROM support_messages m
        ORDER BY m.created_at DESC LIMIT 20`,
    ).catch(() => []),
  ]);
  return {
    tickets,
    counts: Object.fromEntries(counts.map((row) => [row.status, Number(row.count)])),
    recentMessages,
    statuses: TICKET_STATUSES,
  };
}

/** Who a notification goes to. A named user, a country, or everyone. */
export async function resolveAudience(db, input = {}) {
  const audience = String(input.audience || 'user');
  if (audience === 'user') {
    const userId = String(input.userId || '').trim();
    if (!userId) throw errors.badRequest('userId is required for a single user');
    const user = await db.get('SELECT id FROM users WHERE id = ?', [userId]);
    if (!user) throw errors.notFound('User not found');
    return { audience, userIds: [user.id] };
  }
  if (audience === 'country') {
    const country = String(input.country || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) throw errors.badRequest('country must be a two-letter code');
    const rows = await db.all("SELECT id FROM users WHERE UPPER(country) = ? AND status = 'active'", [country]);
    return { audience, country, userIds: rows.map((row) => row.id) };
  }
  if (audience === 'all') {
    const rows = await db.all("SELECT id FROM users WHERE status = 'active'");
    return { audience, userIds: rows.map((row) => row.id) };
  }
  throw errors.badRequest('audience must be user, country or all');
}

export async function sendNotification(db, admin, input = {}) {
  const kind = String(input.kind || 'system');
  if (!NOTIFICATION_KINDS.includes(kind)) throw errors.badRequest(`kind must be one of ${NOTIFICATION_KINDS.join(', ')}`);
  const title = String(input.title || '').trim();
  if (title.length < 3 || title.length > 120) throw errors.badRequest('title must be 3-120 characters');
  const body = input.body ? String(input.body).slice(0, 500) : null;
  const link = input.link ? String(input.link).slice(0, 200) : null;
  const { audience, userIds, country } = await resolveAudience(db, input);
  if (!userIds.length) throw errors.badRequest('That audience has no active users');

  const batchId = newId('ntb');
  const createdAt = nowIso();
  for (const userId of userIds) {
    await db.run(
      `INSERT INTO notifications (id, user_id, kind, title, body, link, read_at, created_at)
       VALUES (?,?,?,?,?,?,NULL,?)`,
      [newId('ntf'), userId, kind, title, body, link, createdAt],
    );
  }
  await db.run(
    `INSERT INTO admin_audit_log (id, admin_user_id, action, target_type, target_id, details, ip, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [newId('aud'), admin.id, 'notification.sent', 'audience', batchId,
      JSON.stringify({ audience, country: country || null, recipients: userIds.length, kind, title }),
      input.ip || null, createdAt],
  );
  return { batchId, audience, country: country || null, recipients: userIds.length, kind, title };
}

export async function notificationReport(db, { limit = 25 } = {}) {
  const rows = await db.all(
    `SELECT title, kind, created_at, COUNT(*) AS recipients,
            COALESCE(SUM(CASE WHEN read_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS read_count
       FROM notifications GROUP BY title, kind, created_at
      ORDER BY created_at DESC LIMIT ?`,
    [limit],
  );
  const totals = await db.get(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN read_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS read
       FROM notifications`,
  );
  return {
    batches: rows.map((row) => ({
      title: row.title,
      kind: row.kind,
      createdAt: row.created_at,
      recipients: Number(row.recipients),
      read: Number(row.read_count),
    })),
    totals: { total: Number(totals.total), read: Number(totals.read) },
  };
}
