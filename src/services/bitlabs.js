import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { formatMoney } from '../core/money.js';
import {
  getUserById, insertProviderEventIfAbsent, markProviderEventProcessed, getLedgerEntryByKey,
  recordProviderCallbackHash, insertProviderRevenueIfAbsent, setProviderRevenueStatus, nowIso,
} from '../db/repo.js';
import { postLedgerEntry } from './ledger.js';
import { rewardReferralIfQualified } from './tasks.js';
import { flagActivity } from './fraud.js';
import { bitlabsPostbackAdapter } from '../providers/bitlabs-postback.js';

/**
 * BitLabs server-to-server callbacks.
 *
 * One callback can only do one of four things:
 *   complete  -> credit the user (or release a reward that was pending)
 *   pending   -> hold the reward in the pending bucket, no spendable balance
 *   reconcile -> reverse a reward that was already credited
 *   ignored   -> no money moves (screenout, start bonus, unknown activity)
 *
 * Every callback is verified against the HMAC-SHA1 hash before anything is
 * read, every (transaction, decision) pair is stored once in provider_events,
 * and every ledger movement carries its own unique idempotency key. A replay
 * therefore can never credit twice, and a reconciliation can never reverse the
 * same reward twice.
 *
 * Nothing here runs while BITLABS_ENABLED is false: the provider is off until
 * the publisher app is approved and the owner turns it on.
 */
export const BITLABS_MAX_CENTS = 5000;

function money(amountCents) {
  return formatMoney(amountCents);
}

export async function handleBitLabsPostback(ctx, { rawUrl, query, ip = null }) {
  const { db, config } = ctx;
  const settings = config.bitlabs || {};

  if (!settings.enabled) {
    throw errors.unavailable(
      'PROVIDER_DISABLED',
      'BitLabs is disabled (BITLABS_ENABLED=false). No credit can be posted.',
      { provider: 'bitlabs' },
    );
  }
  if (!settings.secret) {
    throw errors.unavailable(
      'PROVIDER_NOT_CONFIGURED',
      'BitLabs is not configured. Add BITLABS_SECRET as a Worker secret to enable this callback.',
      { provider: 'bitlabs' },
    );
  }

  const verdict = bitlabsPostbackAdapter.verify({ config, rawUrl, query });
  if (!verdict.ok) {
    await flagActivity(db, {
      kind: 'bitlabs_bad_signature', severity: 'high',
      details: { reason: verdict.reason }, ip,
    });
    throw errors.unauthorized(`Invalid BitLabs callback: ${verdict.reason}`);
  }

  const parsed = bitlabsPostbackAdapter.parse({ config, query });
  const { tx, externalUserId: userId, decision } = parsed;
  if (!tx) throw errors.badRequest('BitLabs callback is missing the transaction id');
  if (!userId) throw errors.badRequest('BitLabs callback is missing the user id');

  const hash = String(query?.hash ?? '').trim().toLowerCase();
  const eventKey = `${tx}:${decision}`;
  const replay = await recordProviderCallbackHash(db, {
    provider: 'bitlabs', hash, eventKey, seenAt: nowIso(),
  });
  if (!replay.fresh && !replay.sameEvent) {
    await flagActivity(db, {
      kind: 'bitlabs_callback_replay', severity: 'high',
      details: { tx, eventKey, previousEvent: replay.eventKey }, ip,
    });
    throw errors.conflict('REPLAYED_CALLBACK', 'This signed callback was already used for a different event', {
      provider: 'bitlabs',
    });
  }

  const payload = JSON.stringify({ ...query, _decision: decision, _signed: true });

  if (decision === 'ignored' || decision === 'unknown') {
    const inserted = await insertProviderEventIfAbsent(db, {
      id: newId('pev'), provider: 'bitlabs', providerEventId: eventKey,
      signatureValid: true, payload, receivedAt: nowIso(), processed: true,
      note: `no-money:${parsed.activity || parsed.state || 'unknown'}`,
    });
    return {
      ok: true, credited: false, reversed: false, ignored: true,
      duplicate: inserted.changes === 0, tx,
      reason: `BitLabs activity "${parsed.activity || parsed.state || 'unknown'}" does not move money`,
    };
  }

  const user = await getUserById(db, userId);
  if (!user) throw errors.notFound('Unknown user');
  if (user.status === 'suspended') throw errors.forbidden('User is suspended');

  if (decision === 'reconcile') return reverseReward(ctx, { parsed, eventKey, payload, ip });
  if (decision === 'pending') return holdReward(ctx, { parsed, eventKey, payload, ip });
  return creditReward(ctx, { parsed, eventKey, payload, ip });
}

function checkAmount(ctx, parsed, ip) {
  const amount = parsed.amountCents;
  if (!Number.isInteger(amount) || amount < 0 || amount > BITLABS_MAX_CENTS) {
    return { ok: false, reason: `BitLabs reward must be between 0 and ${BITLABS_MAX_CENTS / 100} USD in the app currency` };
  }
  return { ok: true, amount };
}

async function creditReward(ctx, { parsed, eventKey, payload, ip }) {
  const { db, config } = ctx;
  const { tx, externalUserId: userId } = parsed;
  const check = checkAmount(ctx, parsed, ip);
  if (!check.ok) {
    await flagActivity(db, {
      kind: 'bitlabs_amount_out_of_range', severity: 'high',
      details: { tx, amountCents: parsed.amountCents }, ip,
    });
    throw errors.badRequest(check.reason);
  }

  const inserted = await insertProviderEventIfAbsent(db, {
    id: newId('pev'), provider: 'bitlabs', providerEventId: eventKey,
    signatureValid: true, payload, receivedAt: nowIso(), processed: false,
  });
  if (inserted.changes === 0) {
    return { ok: true, duplicate: true, credited: false, reversed: false, tx };
  }

  const revenueCents = Math.max(0, Number.isInteger(parsed.revenueCents) ? parsed.revenueCents : 0);
  const held = await getLedgerEntryByKey(db, `bitlabs:${tx}:pending`);
  let credited = false;
  let amountCents = check.amount;
  let path = 'direct';
  let entry = null;

  if (held) {
    // A PENDING callback already put the money aside: move it to available.
    const heldCents = Number(held.amount_cents);
    await postLedgerEntry(db, {
      userId, kind: 'reward_release', amountCents: -heldCents, currency: config.currency,
      refType: 'bitlabs_transaction', refId: tx,
      idempotencyKey: `bitlabs:${tx}:pending_release`,
      memo: `BitLabs reward confirmed for ${tx}`,
      createdBy: 'provider:bitlabs',
    });
    const posted = await postLedgerEntry(db, {
      userId, kind: 'reward_released', amountCents: heldCents, currency: config.currency,
      refType: 'bitlabs_transaction', refId: tx,
      idempotencyKey: `bitlabs:${tx}`,
      memo: `BitLabs reward ${tx}${parsed.offerId ? ` (offer ${parsed.offerId})` : ''}`,
      createdBy: 'provider:bitlabs',
    });
    entry = posted.entry;
    credited = !posted.duplicate;
    amountCents = heldCents;
    path = 'pending_release';
  } else if (check.amount > 0) {
    const kind = parsed.offerId ? 'offer_reward' : 'survey_reward';
    const posted = await postLedgerEntry(db, {
      userId, kind, amountCents: check.amount, currency: config.currency,
      refType: 'bitlabs_transaction', refId: tx,
      idempotencyKey: `bitlabs:${tx}`,
      memo: `BitLabs ${kind === 'offer_reward' ? 'offer' : 'survey'} reward ${tx}${parsed.offerId ? ` (offer ${parsed.offerId})` : ''}`,
      createdBy: 'provider:bitlabs',
    });
    entry = posted.entry;
    credited = !posted.duplicate;
  }

  await insertProviderRevenueIfAbsent(db, {
    provider: 'bitlabs', eventId: tx, grossCents: revenueCents, currency: config.currency,
    status: 'confirmed', note: `activity ${parsed.activity || parsed.state || 'complete'}`, at: nowIso(),
  });
  await markProviderEventProcessed(db, 'bitlabs', eventKey,
    credited ? `credited:${path}` : 'credited:zero-value');
  if (credited) await rewardReferralIfQualified(db, config, userId);

  return {
    ok: true, duplicate: false, credited, reversed: false, tx, path,
    amountCents, amountFormatted: money(amountCents),
    revenueCents, revenueFormatted: money(revenueCents),
    balanceCents: entry ? Number(entry.amount_cents ?? 0) : 0,
  };
}

async function holdReward(ctx, { parsed, eventKey, payload, ip }) {
  const { db, config } = ctx;
  const { tx, externalUserId: userId } = parsed;
  const check = checkAmount(ctx, parsed, ip);
  if (!check.ok) {
    await flagActivity(db, {
      kind: 'bitlabs_amount_out_of_range', severity: 'high',
      details: { tx, amountCents: parsed.amountCents }, ip,
    });
    throw errors.badRequest(check.reason);
  }

  const inserted = await insertProviderEventIfAbsent(db, {
    id: newId('pev'), provider: 'bitlabs', providerEventId: eventKey,
    signatureValid: true, payload, receivedAt: nowIso(), processed: false,
  });
  if (inserted.changes === 0) {
    return { ok: true, duplicate: true, credited: false, pending: true, tx };
  }

  if (check.amount > 0) {
    await postLedgerEntry(db, {
      userId, kind: 'reward_pending', amountCents: check.amount, currency: config.currency,
      refType: 'bitlabs_transaction', refId: tx,
      idempotencyKey: `bitlabs:${tx}:pending`,
      memo: `BitLabs reward pending confirmation ${tx}`,
      createdBy: 'provider:bitlabs',
    });
  }
  await insertProviderRevenueIfAbsent(db, {
    provider: 'bitlabs', eventId: tx,
    grossCents: Math.max(0, Number.isInteger(parsed.revenueCents) ? parsed.revenueCents : 0),
    currency: config.currency, status: 'pending',
    note: 'activity pending', at: nowIso(),
  });
  await markProviderEventProcessed(db, 'bitlabs', eventKey, 'pending');
  return {
    ok: true, duplicate: false, credited: false, pending: true, tx,
    amountCents: check.amount, amountFormatted: money(check.amount),
  };
}

async function reverseReward(ctx, { parsed, eventKey, payload, ip }) {
  const { db, config } = ctx;
  const { tx, externalUserId: userId } = parsed;
  const refTx = parsed.ref || tx;

  const inserted = await insertProviderEventIfAbsent(db, {
    id: newId('pev'), provider: 'bitlabs', providerEventId: eventKey,
    signatureValid: true, payload, receivedAt: nowIso(), processed: false,
  });
  if (inserted.changes === 0) {
    return { ok: true, duplicate: true, credited: false, reversed: false, tx };
  }

  const credit = await getLedgerEntryByKey(db, `bitlabs:${refTx}`);
  const held = await getLedgerEntryByKey(db, `bitlabs:${refTx}:pending`);
  let reversed = false;
  let unfunded = false;
  let amountCents = 0;

  if (credit) {
    // BitLabs always deducts the full task reward: no partial reversals.
    const owed = Number(credit.amount_cents);
    amountCents = owed;
    try {
      await postLedgerEntry(db, {
        userId, kind: 'reward_reversal', amountCents: -owed, currency: config.currency,
        refType: 'bitlabs_reconciliation', refId: refTx,
        idempotencyKey: `bitlabs:${refTx}:reversal`,
        memo: `BitLabs reconciliation for ${refTx}`,
        createdBy: 'provider:bitlabs',
      });
      reversed = true;
    } catch (err) {
      if (err.code !== 'INSUFFICIENT_FUNDS') throw err;
      // The reward is already spent or withdrawn: record the debt instead of
      // pushing the balance negative, and put it in front of an admin.
      unfunded = true;
      await flagActivity(db, {
        kind: 'bitlabs_reversal_unfunded', severity: 'high',
        userId, details: { tx, refTx, owedCents: owed }, ip,
      });
    }
  } else if (held) {
    const heldCents = Number(held.amount_cents);
    amountCents = heldCents;
    await postLedgerEntry(db, {
      userId, kind: 'reward_release', amountCents: -heldCents, currency: config.currency,
      refType: 'bitlabs_reconciliation', refId: refTx,
      idempotencyKey: `bitlabs:${refTx}:pending_release`,
      memo: `BitLabs pending reward reconciled away ${refTx}`,
      createdBy: 'provider:bitlabs',
    });
    reversed = true;
  }

  await setProviderRevenueStatus(db, 'bitlabs', refTx, 'reversed');
  await markProviderEventProcessed(db, 'bitlabs', eventKey,
    reversed ? 'reversed' : unfunded ? 'reversed-unfunded' : 'reversed-nothing-to-reverse');

  return {
    ok: true, duplicate: false, credited: false, reversed, unfunded, tx, refTx,
    amountCents, amountFormatted: money(amountCents),
    reason: reversed || unfunded ? null : 'No credited reward found for this transaction',
  };
}

/**
 * Admin reconciliation view: what BitLabs said it paid us, what we credited to
 * users, and where the two disagree. Read-only; it never moves money.
 */
export async function bitlabsReconciliation(db, config) {
  const revenue = await db.get(
    `SELECT
       COUNT(*) AS events,
       COALESCE(SUM(CASE WHEN status = 'confirmed' THEN gross_cents ELSE 0 END), 0) AS confirmed,
       COALESCE(SUM(CASE WHEN status = 'pending' THEN gross_cents ELSE 0 END), 0) AS pending,
       COALESCE(SUM(CASE WHEN status = 'reversed' THEN gross_cents ELSE 0 END), 0) AS reversed
     FROM provider_revenue WHERE provider = 'bitlabs'`,
  ).catch(() => ({ events: 0, confirmed: 0, pending: 0, reversed: 0 }));

  const credited = await db.get(
    `SELECT
       COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END), 0) AS credited,
       COALESCE(SUM(CASE WHEN amount_cents < 0 THEN -amount_cents ELSE 0 END), 0) AS reversed,
       COUNT(*) AS entries
     FROM ledger_entries WHERE created_by = 'provider:bitlabs'`,
  ).catch(() => ({ credited: 0, reversed: 0, entries: 0 }));

  const callbacks = await db.get(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN processed = 1 THEN 1 ELSE 0 END), 0) AS processed
       FROM provider_events WHERE provider = 'bitlabs'`,
  ).catch(() => ({ total: 0, processed: 0 }));

  const creditedWithoutRevenue = await db.all(
    `SELECT e.ref_id AS tx, e.amount_cents AS amount_cents
       FROM ledger_entries e
      WHERE e.created_by = 'provider:bitlabs' AND e.amount_cents > 0
        AND e.ref_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM provider_revenue r
                         WHERE r.provider = 'bitlabs' AND r.event_id = e.ref_id)
      ORDER BY e.created_at DESC LIMIT 50`,
  ).catch(() => []);

  const revenueWithoutCredit = await db.all(
    `SELECT r.event_id AS tx, r.gross_cents AS gross_cents, r.status AS status
       FROM provider_revenue r
      WHERE r.provider = 'bitlabs'
        AND NOT EXISTS (SELECT 1 FROM ledger_entries e
                         WHERE e.created_by = 'provider:bitlabs' AND e.ref_id = r.event_id)
      ORDER BY r.created_at DESC LIMIT 50`,
  ).catch(() => []);

  const confirmedCents = Number(revenue.confirmed);
  const creditedCents = Number(credited.credited);
  return {
    provider: 'bitlabs',
    enabled: Boolean(config?.bitlabs?.enabled && config?.bitlabs?.secret),
    revenue: {
      events: Number(revenue.events),
      confirmedCents,
      pendingCents: Number(revenue.pending),
      reversedCents: Number(revenue.reversed),
    },
    userRewards: {
      entries: Number(credited.entries),
      creditedCents,
      reversedCents: Number(credited.reversed),
    },
    callbacks: { total: Number(callbacks.total), processed: Number(callbacks.processed) },
    margin: confirmedCents === 0 && creditedCents === 0
      ? { available: false, reason: 'No BitLabs revenue or rewards recorded yet.' }
      : { available: true, grossMarginCents: confirmedCents - creditedCents },
    discrepancies: {
      creditedWithoutRevenue: creditedWithoutRevenue.map((r) => ({
        tx: r.tx, amountCents: Number(r.amount_cents),
      })),
      revenueWithoutCredit: revenueWithoutCredit.map((r) => ({
        tx: r.tx, grossCents: Number(r.gross_cents), status: r.status,
      })),
    },
  };
}
