import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import {
  getUserById, insertProviderEventIfAbsent, insertProviderRevenueIfAbsent, markProviderEventProcessed,
  getLedgerEntryByKey, nowIso,
} from '../db/repo.js';
import { postLedgerEntry } from './ledger.js';
import { rewardReferralIfQualified } from './tasks.js';
import { reverseRewardSafely } from './rewards.js';
import { flagActivity } from './fraud.js';
import {
  offerwallggPostbackAdapter, OFFERWALLGG_REQUIRED_FIELDS, OFFERWALLGG_STATUSES,
} from '../providers/offerwallgg-postback.js';

/**
 * Offerwall.GG server-to-server postbacks.
 *
 * Source: https://offerwall.gg/developers/postbacks (checked 2026-12-30)
 *
 *   credited -> the conversion is real: hold the reward in the pending bucket.
 *   reversed -> the same transaction id comes back with a negative amount:
 *               take the same reward back out of pending.
 *
 * The provider settles NET30 after the month closes, and offers on longer terms
 * are held up to 62 days after the month ends. A reward is therefore NOT
 * spendable when it arrives: it sits in pending until the provider settlement
 * it depends on, and only then can be released to available.
 *
 * Every callback is verified before a single field is read, every
 * (transactionId, status) pair is stored once, and every ledger movement has
 * its own idempotency key. An invalid callback moves no money at all.
 */
export const OFFERWALLGG_MAX_CENTS = 10000;

export async function handleOfferwallGgPostback(ctx, { query, ip = null }) {
  const { db, config } = ctx;
  const settings = config.offerwallgg || {};

  if (!settings.enabled) {
    throw errors.unavailable(
      'PROVIDER_DISABLED',
      'Offerwall.GG is disabled (OFFERWALLGG_ENABLED=false). No credit can be posted.',
      { provider: 'offerwallgg' },
    );
  }
  if (!settings.secret) {
    throw errors.unavailable(
      'PROVIDER_NOT_CONFIGURED',
      'Offerwall.GG is not configured. Add OFFERWALLGG_SECRET as a Worker secret to enable this callback.',
      { provider: 'offerwallgg' },
    );
  }

  const verdict = offerwallggPostbackAdapter.verify({ config, query });
  if (!verdict.ok) {
    await flagActivity(db, {
      kind: 'offerwallgg_bad_signature', severity: 'high',
      details: { reason: verdict.reason }, ip,
    });
    throw errors.unauthorized(`Invalid Offerwall.GG callback: ${verdict.reason}`);
  }

  const missing = OFFERWALLGG_REQUIRED_FIELDS.filter((f) => !String(query?.[f] ?? '').trim());
  if (missing.length) {
    throw errors.badRequest('Offerwall.GG callback is missing required fields', { missing });
  }

  const parsed = offerwallggPostbackAdapter.parse({ query, config });
  if (!OFFERWALLGG_STATUSES.includes(parsed.status)) {
    throw errors.badRequest('Offerwall.GG status must be "credited" or "reversed"', { status: parsed.status });
  }
  if (parsed.amountCents === null) {
    throw errors.badRequest('Offerwall.GG currencyAmount is not a valid decimal');
  }
  if (parsed.status === 'credited' && parsed.amountCents <= 0) {
    throw errors.badRequest('A credited conversion must carry a positive amount');
  }
  if (parsed.status === 'reversed' && parsed.amountCents >= 0) {
    throw errors.badRequest('A reversed conversion must carry a negative amount');
  }

  const payload = JSON.stringify({ ...query, _status: parsed.status, _signed: true });

  // The dashboard test button sends a real, correctly signed callback with
  // test=1. It exercises verification and parsing and never moves money.
  if (parsed.test) {
    await insertProviderEventIfAbsent(db, {
      id: newId('pev'), provider: 'offerwallgg', providerEventId: `${parsed.eventId}:test`,
      signatureValid: true, payload, receivedAt: nowIso(), processed: true, note: 'test-callback',
    });
    return { ok: true, credited: false, reversed: false, test: true, tx: parsed.tx };
  }

  // Idempotency is keyed on (transactionId, status): a reversal reuses the
  // transaction id of the credit it cancels, so the id alone is not unique.
  const inserted = await insertProviderEventIfAbsent(db, {
    id: newId('pev'), provider: 'offerwallgg', providerEventId: parsed.eventId,
    signatureValid: true, payload, receivedAt: nowIso(), processed: false,
  });
  if (inserted.changes === 0) {
    return { ok: true, credited: false, reversed: false, duplicate: true, tx: parsed.tx };
  }

  const user = await getUserById(db, parsed.externalUserId);
  if (!user) {
    // A signed callback for a user we do not have is never going to succeed on a
    // retry, so it is accepted and recorded rather than refused. Their dashboard
    // checks this endpoint with a made-up user id, and a real 404 there would
    // show the integration as broken; a refusal would also burn their six
    // retries on a message that can never be delivered. It is flagged for a
    // person to look at, and it moves no money.
    await markProviderEventProcessed(db, 'offerwallgg', parsed.eventId, 'unknown-user');
    await flagActivity(db, {
      kind: 'offerwallgg_unknown_user', severity: 'high',
      details: { tx: parsed.tx, userId: parsed.externalUserId, status: parsed.status }, ip,
    });
    return { ok: true, credited: false, reversed: false, ignored: 'unknown-user', tx: parsed.tx };
  }
  if (user.status === 'suspended') {
    await markProviderEventProcessed(db, 'offerwallgg', parsed.eventId, 'suspended-user');
    await flagActivity(db, {
      kind: 'offerwallgg_suspended_user', severity: 'high',
      details: { tx: parsed.tx, userId: user.id, status: parsed.status }, ip,
    });
    return { ok: true, credited: false, reversed: false, ignored: 'suspended-user', tx: parsed.tx };
  }

  if (parsed.status === 'reversed') return reverseReward(ctx, { parsed, user, ip });
  return creditReward(ctx, { parsed, user, ip });
}

async function creditReward(ctx, { parsed, user }) {
  const { db } = ctx;
  if (parsed.amountCents > OFFERWALLGG_MAX_CENTS) {
    await markProviderEventProcessed(db, 'offerwallgg', parsed.eventId, 'amount-above-cap');
    throw errors.badRequest(`Offerwall.GG reward must be at most ${OFFERWALLGG_MAX_CENTS / 100} USD`);
  }
  // Every reward is linked to the provider revenue behind it, so coverage can
  // be computed per reward and expected money is never mistaken for collected.
  const revenueId = newId('prev');
  await insertProviderRevenueIfAbsent(db, {
    id: revenueId, provider: 'offerwallgg', eventId: parsed.tx,
    grossCents: Math.max(0, Math.round(Number(parsed.payoutUsd || 0) * 100)) || parsed.amountCents,
    status: 'pending', note: `Offerwall.GG ${parsed.offerName || parsed.offerId || ''}`.trim(), at: nowIso(),
  });
  const entry = await postLedgerEntry(db, {
    userId: user.id,
    revenueId,
    kind: 'offer_reward',
    amountCents: parsed.amountCents,
    refType: 'provider_conversion',
    refId: parsed.tx,
    idempotencyKey: `offerwallgg:${parsed.tx}:credited`,
    memo: `Offerwall.GG ${parsed.offerName || parsed.offerId || 'offer'}`,
    createdBy: 'offerwallgg',
  });
  await markProviderEventProcessed(db, 'offerwallgg', parsed.eventId, 'held-in-pending');
  // An offer credit can be the earning that takes an invited account to the
  // referral bar, so the check runs here too.
  await rewardReferralIfQualified(db, ctx.config, user.id);
  return {
    ok: true, credited: true, pending: false, reversed: false,
    tx: parsed.tx, amountCents: parsed.amountCents, entryId: entry?.id ?? null,
  };
}

async function reverseReward(ctx, { parsed, user }) {
  const { db } = ctx;
  const credit = await getLedgerEntryByKey(db, `offerwallgg:${parsed.tx}:credited`);
  if (!credit) {
    await markProviderEventProcessed(db, 'offerwallgg', parsed.eventId, 'no-credit-to-reverse');
    return { ok: true, credited: false, reversed: false, tx: parsed.tx, reason: 'NO_CREDIT_TO_REVERSE' };
  }
  const already = await getLedgerEntryByKey(db, `offerwallgg:${parsed.tx}:reversed`);
  if (already) {
    await markProviderEventProcessed(db, 'offerwallgg', parsed.eventId, 'already-reversed');
    return { ok: true, credited: false, reversed: false, duplicate: true, tx: parsed.tx };
  }
  // The reward is spendable, so a reversal has to make room: queued withdrawals
  // that depend on it are reduced first, and the balance never goes silently
  // negative.
  const result = await reverseRewardSafely(db, {
    userId: user.id,
    amountCents: Math.abs(credit.amount_cents ?? credit.amountCents),
    idempotencyKey: `offerwallgg:${parsed.tx}:reversed`,
    refType: 'provider_reversal',
    refId: parsed.tx,
    memo: `Offerwall.GG reversal ${parsed.offerName || parsed.offerId || 'offer'}`,
    createdBy: 'offerwallgg',
  });
  await markProviderEventProcessed(db, 'offerwallgg', parsed.eventId, 'reversed');
  return { ok: true, credited: false, reversed: true, tx: parsed.tx, debited: result.debited, shortfall: result.shortfall, withdrawalsReduced: result.room?.changes ?? [] };
}
