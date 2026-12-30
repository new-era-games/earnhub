import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { nowIso } from '../db/repo.js';
import { collectedCents, reserveCents, platformCoverage } from './coverage.js';

/**
 * The two records that turn "we expect money" into "money exists":
 *
 *   reserve movements   the owner putting money in (or taking it back out)
 *   settlements         a provider actually paying us, with its reference
 *
 * Both are append-only and both demand a written reason and a reference, so a
 * balance can always be traced to a real transfer. Neither invents an amount:
 * the admin types what actually moved.
 */

const DIRECTIONS = ['in', 'out'];
const SOURCES = ['bank_transfer', 'wise', 'paypal', 'crypto', 'other'];

function requireText(value, field, min = 3) {
  const str = String(value ?? '').trim();
  if (str.length < min) throw errors.badRequest(`${field} is required (at least ${min} characters)`);
  return str;
}

function requireCents(value, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw errors.badRequest(`${field} must be a whole number of cents above zero`);
  return n;
}

export async function listReserveMovements(db, limit = 100) {
  return db.all('SELECT * FROM platform_reserve_movements ORDER BY created_at DESC LIMIT ?', [limit]);
}

export async function listSettlements(db, limit = 100) {
  return db.all('SELECT * FROM provider_settlements ORDER BY received_at DESC LIMIT ?', [limit]);
}

/**
 * Money the owner puts into (or takes out of) the reserve. An outflow cannot
 * take the reserve below zero: the reserve is the only thing backing payouts
 * that the provider has not settled yet.
 */
export async function recordReserveMovement(db, admin, input = {}) {
  const amountCents = requireCents(input.amountCents, 'amountCents');
  const direction = String(input.direction ?? '').trim();
  if (!DIRECTIONS.includes(direction)) throw errors.badRequest('direction must be "in" or "out"');
  const reason = requireText(input.reason, 'A written reason');
  const ref = String(input.ref ?? '').trim() || null;

  if (direction === 'out') {
    const current = await reserveCents(db);
    if (amountCents > current) {
      throw errors.conflict('RESERVE_TOO_LOW',
        'The reserve cannot go below zero: this payout would leave less than nothing behind',
        { reserveCents: current, requestedCents: amountCents });
    }
  }

  const id = newId('res');
  await db.run(
    `INSERT INTO platform_reserve_movements (id, amount_cents, direction, reason, ref, created_by, created_at)
     VALUES (?,?,?,?,?,?,?)`,
    [id, amountCents, direction, reason, ref, admin.id, nowIso()],
  );
  return { id, amountCents, direction, reason, ref, reserveCents: await reserveCents(db) };
}

/**
 * A provider settlement: money that actually arrived, with the reference of the
 * transfer. Recording it is what makes revenue "collected"; nothing else does.
 */
export async function recordSettlement(db, admin, input = {}) {
  const provider = requireText(input.provider, 'provider', 2).toLowerCase();
  const amountCents = requireCents(input.amountCents, 'amountCents');
  const reference = requireText(input.reference, 'The transfer reference');
  const source = String(input.source ?? 'bank_transfer').trim();
  if (!SOURCES.includes(source)) throw errors.badRequest(`source must be one of ${SOURCES.join(', ')}`);
  const receivedAt = String(input.receivedAt ?? nowIso());
  if (Number.isNaN(Date.parse(receivedAt))) throw errors.badRequest('receivedAt must be a date');
  const idempotencyKey = String(input.idempotencyKey ?? `settle:${provider}:${reference}:${amountCents}`);

  const existing = await db.get('SELECT * FROM provider_settlements WHERE idempotency_key = ?', [idempotencyKey]);
  if (existing) return { settlement: existing, duplicate: true, collectedCents: await collectedCents(db) };

  const id = newId('set');
  await db.run(
    `INSERT INTO provider_settlements
       (id, provider, period_start, period_end, amount_cents, received_at, reference, source, note, idempotency_key, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, provider, input.periodStart ?? null, input.periodEnd ?? null, amountCents, receivedAt, reference, source,
      input.note ? String(input.note).slice(0, 500) : null, idempotencyKey, admin.id, nowIso()],
  );
  return {
    settlement: await db.get('SELECT * FROM provider_settlements WHERE id = ?', [id]),
    duplicate: false,
    collectedCents: await collectedCents(db),
    coverage: await platformCoverage(db),
  };
}

/** The finance picture an admin screen shows: what is covered and what is not. */
export async function financeOverview(db) {
  const [coverage, reserve, collected] = await Promise.all([
    platformCoverage(db),
    reserveCents(db),
    collectedCents(db),
  ]);
  return {
    coverage,
    reserveCents: reserve,
    collectedCents: collected,
    reserveMovements: await listReserveMovements(db, 20),
    settlements: await listSettlements(db, 20),
  };
}
