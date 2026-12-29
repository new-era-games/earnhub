import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { nowIso } from '../db/repo.js';
import { notify } from './notifications.js';

// Support tickets with a reference number the user can quote, and a message
// thread per ticket. Users only ever see their own tickets.
export const SUPPORT_CATEGORIES = ['missing_reward', 'rejected_survey', 'account', 'withdrawal', 'privacy', 'other'];
const MAX_BODY = 4000;

function reference() {
  const id = newId('').replace(/[^0-9a-zA-Z]/g, '').toUpperCase();
  return `EH-${id.slice(0, 6)}`;
}

export async function createTicket(db, user, { category, subject, message }) {
  if (!SUPPORT_CATEGORIES.includes(category)) throw errors.badRequest(`Unknown category: ${category}`);
  const text = String(subject || '').trim();
  const body = String(message || '').trim();
  if (text.length < 4 || text.length > 160) throw errors.badRequest('Subject must be between 4 and 160 characters');
  if (body.length < 10 || body.length > MAX_BODY) throw errors.badRequest(`Message must be between 10 and ${MAX_BODY} characters`);

  const now = nowIso();
  const ticket = {
    id: newId('tkt'), reference: reference(), userId: user.id,
    category, subject: text, status: 'open', createdAt: now, updatedAt: now,
  };
  await db.run(
    `INSERT INTO support_tickets (id, reference, user_id, category, subject, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [ticket.id, ticket.reference, ticket.userId, ticket.category, ticket.subject, ticket.status, ticket.createdAt, ticket.updatedAt],
  );
  await db.run(
    `INSERT INTO support_messages (id, ticket_id, author_role, author_id, body, created_at)
     VALUES (?,?,?,?,?,?)`,
    [newId('msg'), ticket.id, 'user', user.id, body, now],
  );
  return ticket;
}

export async function listTickets(db, userId, { limit = 50 } = {}) {
  const rows = await db.all(
    `SELECT id, reference, category, subject, status, created_at, updated_at
       FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    [userId, limit],
  );
  return rows.map((r) => ({
    id: r.id, reference: r.reference, category: r.category, subject: r.subject,
    status: r.status, createdAt: r.created_at, updatedAt: r.updated_at,
  }));
}

export async function getTicket(db, userId, ticketId, { admin = false } = {}) {
  const ticket = await db.get(
    `SELECT id, reference, user_id, category, subject, status, created_at, updated_at
       FROM support_tickets WHERE id = ?`,
    [ticketId],
  );
  if (!ticket) throw errors.notFound('Ticket not found');
  if (!admin && ticket.user_id !== userId) throw errors.notFound('Ticket not found');
  const messages = await db.all(
    `SELECT id, author_role, body, created_at FROM support_messages
      WHERE ticket_id = ? ORDER BY created_at`,
    [ticketId],
  );
  return {
    ticket: {
      id: ticket.id, reference: ticket.reference, userId: ticket.user_id, category: ticket.category,
      subject: ticket.subject, status: ticket.status, createdAt: ticket.created_at, updatedAt: ticket.updated_at,
    },
    messages: messages.map((m) => ({ id: m.id, role: m.author_role, body: m.body, createdAt: m.created_at })),
  };
}

export async function addMessage(db, { ticketId, authorRole, authorId, body, notifyUser = false }) {
  const text = String(body || '').trim();
  if (text.length < 1 || text.length > MAX_BODY) throw errors.badRequest(`Message must be between 1 and ${MAX_BODY} characters`);
  const now = nowIso();
  await db.run(
    `INSERT INTO support_messages (id, ticket_id, author_role, author_id, body, created_at)
     VALUES (?,?,?,?,?,?)`,
    [newId('msg'), ticketId, authorRole, authorId, text, now],
  );
  await db.run(
    'UPDATE support_tickets SET updated_at = ?, status = ? WHERE id = ?',
    [now, authorRole === 'admin' ? 'awaiting_user' : 'open', ticketId],
  );
  if (notifyUser) {
    const ticket = await db.get('SELECT user_id, reference FROM support_tickets WHERE id = ?', [ticketId]);
    if (ticket) {
      await notify(db, {
        userId: ticket.user_id,
        kind: 'support',
        title: `Support replied to ${ticket.reference}`,
        body: text.slice(0, 200),
        link: `#/support/${ticketId}`,
      });
    }
  }
  return { ok: true };
}

export async function setTicketStatus(db, ticketId, status) {
  if (!['open', 'awaiting_user', 'resolved', 'closed'].includes(status)) throw errors.badRequest('Unknown status');
  await db.run('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?', [status, nowIso(), ticketId]);
  return { ok: true, status };
}

export async function listAllTickets(db, { limit = 100, status = null } = {}) {
  const rows = status
    ? await db.all(
      `SELECT t.id, t.reference, t.category, t.subject, t.status, t.created_at, u.email
         FROM support_tickets t JOIN users u ON u.id = t.user_id
        WHERE t.status = ? ORDER BY t.created_at DESC LIMIT ?`, [status, limit])
    : await db.all(
      `SELECT t.id, t.reference, t.category, t.subject, t.status, t.created_at, u.email
         FROM support_tickets t JOIN users u ON u.id = t.user_id
        ORDER BY t.created_at DESC LIMIT ?`, [limit]);
  return rows.map((r) => ({
    id: r.id, reference: r.reference, category: r.category, subject: r.subject,
    status: r.status, createdAt: r.created_at, email: r.email,
  }));
}
