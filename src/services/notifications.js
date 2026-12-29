import { newId } from '../core/ids.js';
import { nowIso } from '../db/repo.js';
import { errors } from '../core/errors.js';

// In-app notifications. They record something that really happened on the
// server (a reward was posted, a withdrawal decision was recorded, support
// replied). Nothing here creates money or promises a reward.
export const NOTIFICATION_KINDS = ['reward', 'withdrawal', 'support', 'account', 'system'];

export async function notify(db, { userId, kind, title, body = null, link = null }) {
  if (!NOTIFICATION_KINDS.includes(kind)) throw errors.badRequest(`Unknown notification kind: ${kind}`);
  const row = { id: newId('ntf'), userId, kind, title, body, link, createdAt: nowIso() };
  await db.run(
    `INSERT INTO notifications (id, user_id, kind, title, body, link, read_at, created_at)
     VALUES (?,?,?,?,?,?,NULL,?)`,
    [row.id, row.userId, row.kind, row.title, row.body, row.link, row.createdAt],
  );
  return row;
}

export async function listNotifications(db, userId, { limit = 50 } = {}) {
  const rows = await db.all(
    `SELECT id, kind, title, body, link, read_at, created_at FROM notifications
      WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    [userId, limit],
  );
  return rows.map((r) => ({
    id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link,
    readAt: r.read_at, createdAt: r.created_at,
  }));
}

export async function unreadCount(db, userId) {
  const row = await db.get(
    'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL',
    [userId],
  );
  return Number(row.n);
}

export async function markRead(db, userId, notificationId) {
  const res = await db.run(
    'UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL',
    [nowIso(), notificationId, userId],
  );
  if (res.changes === 0) {
    const existing = await db.get('SELECT id FROM notifications WHERE id = ? AND user_id = ?', [notificationId, userId]);
    if (!existing) throw errors.notFound('Notification not found');
  }
  return { ok: true, id: notificationId };
}

export async function markAllRead(db, userId) {
  const res = await db.run(
    'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
    [nowIso(), userId],
  );
  return { ok: true, updated: res.changes };
}
