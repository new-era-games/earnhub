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
  moonetixPostbackAdapter, MOONETIX_REQUIRED_FIELDS,
} from '../providers/moonetix-postback.js';

/**
 * Moonetix server-to-server postbacks.
 *
 * Source: https://docs.moonetix.com/postbacks (checked 2026-12-31)
 *
 *   status 1 -> credited: the reward is real, post it to the user's balance.
 *   status 2 -> reversed: the same transaction id comes back and the reward is
 *               taken back, but only for a transaction we actually credited.
 *
 * The provider's own rules, implemented here:
 *   - the hash is checked before a single field is read, over the values as
 *     they arrived, in the order tx:userId:reward:status;
 *   - a transaction is credited once, keyed on the transaction id;
 *   - a reversal carries the transaction id of the credit it cancels, and is
 *     ignored when we never credited that transaction;
 *   - amounts are never negative: the status says add or take back;
 *   - a repeat of an event we already applied answers 200 and moves no money,
 *     so their retries stop without paying twice;
 *   - a test postback has a transaction id starting with `test_` and never
 *     moves money.
 *
 * Everything stays off until MOONETIX_ENABLED is true and the postback secret
 * is a Worker secret. There is no code path here that turns it on.
 */
export const MOONETIX_MAX_CENTS = 10000;

function ipAllowed(config, ip) {
  const settings = config.moonetix || {};
  if (!settings.enforceIpAllowlist) return true;
  const list = (settings.ipAllowlist || []).map((s) => String(s).trim()).filter(Boolean);
  if (!list.length) return true;
  const given = String(ip || '').trim();
  if (!given) return false;
  return list.some((entry) => {
    if (entry.endsWith('/')) return false;
    if (!entry.includes('/')) return entry === given;
    // A CIDR entry is only matched for the exact address form it describes.
    const [base, bitsRaw] = entry.split('/');
    const bits = Number(bitsRaw);
    if (!Number.isInteger(bits)) return false;
    if (base.includes(':')) return given === base;
    const toInt = (addr) => addr.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(base) || !/^\d+\.\d+\.\d+\.\d+$/.test(given)) return false;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (toInt(base) & mask) === (toInt(given) & mask);
  });
}

export async function handleMoonetixPostback(ctx, { query, ip = null, userAgent = '' }) {
  const { db, config } = ctx;
  const settings = config.moonetix || {};

  if (!settings.enabled) {
    throw errors.unavailable(
      'PROVIDER_DISABLED',
      'Moonetix is disabled (MOONETIX_ENABLED=false). No credit can be posted.',
      { provider: 'moonetix' },
    );
  }
  if (!settings.secret) {
    throw errors.unavailable(
      'PROVIDER_NOT_CONFIGURED',
      'Moonetix is not configured. Add MOONETIX_POSTBACK_KEY as a Worker secret to enable this callback.',
      { provider: 'moonetix' },
    );
  }

  const verdict = moonetixPostbackAdapter.verify({ config, query });
  if (!verdict.ok) {
    await flagActivity(db, {
      kind: 'moonetix_bad_signature', severity: 'high',
      details: { reason: verdict.reason, userAgent: String(userAgent || '').slice(0, 80) }, ip,
    });
    throw errors.unauthorized(`Invalid Moonetix callback: ${verdict.reason}`);
  }

  // The address list is a second layer, never a replacement for the hash.
  if (!ipAllowed(config, ip)) {
    await flagActivity(db, {
      kind: 'moonetix_unlisted_ip', severity: 'warn',
      details: { ip: String(ip || '') }, ip,
    });
    throw errors.forbidden('Moonetix callbacks are accepted only from Moonetix addresses');
  }

  const parsed = moonetixPostbackAdapter.parse({ config, query });
  const missing = MOONETIX_REQUIRED_FIELDS.filter((f) => {
    const value = { tx: parsed.tx, user: parsed.externalUserId, reward: parsed.rewardRaw, status: parsed.statusRaw }[f];
    return !String(value ?? '').trim();
  });
  if (missing.length) {
    throw errors.badRequest('Moonetix callback is missing required fields', { missing });
  }
  // Their documented rule: everything that is not a status we act on is a repeat
  // to be skipped, and the answer is still 2xx so their retry queue stops. A 4xx
  // here would make them retry five times over seven hours for nothing.
  if (parsed.status === 'unknown') {
    await insertProviderEventIfAbsent(db, {
      id: newId('pev'), provider: 'moonetix', providerEventId: `${parsed.tx}:unknown:${parsed.statusRaw}`,
      signatureValid: true, payload: JSON.stringify({ ...query, _signed: true }),
      receivedAt: nowIso(), processed: true, note: 'unknown-status',
    });
    await flagActivity(db, {
      kind: 'moonetix_unknown_status', severity: 'warn',
      details: { status: parsed.statusRaw, tx: parsed.tx }, ip,
    });
    return { ok: true, credited: false, reversed: false, ignored: true, reason: 'UNKNOWN_STATUS', tx: parsed.tx };
  }
  if (parsed.amountCents === null) {
    throw errors.badRequest('Moonetix reward is not a valid decimal', { reward: parsed.rewardRaw });
  }
  if (parsed.status === 'credited' && parsed.amountCents <= 0) {
    await insertProviderEventIfAbsent(db, {
      id: newId('pev'), provider: 'moonetix', providerEventId: `${parsed.eventId}:zero`,
      signatureValid: true, payload: JSON.stringify({ ...query, _signed: true }),
      receivedAt: nowIso(), processed: true, note: 'non-positive-reward',
    });
    await flagActivity(db, {
      kind: 'moonetix_non_positive_reward', severity: 'high',
      details: { tx: parsed.tx, reward: parsed.rewardRaw }, ip,
    });
    return { ok: true, credited: false, reversed: false, ignored: true, reason: 'NON_POSITIVE_REWARD', tx: parsed.tx };
  }
  if (parsed.amountCents > MOONETIX_MAX_CENTS) {
    // Above the cap the platform does not pay automatically and does not make
    // them retry: it records the event and puts it in front of an operator.
    await insertProviderEventIfAbsent(db, {
      id: newId('pev'), provider: 'moonetix', providerEventId: parsed.eventId,
      signatureValid: true, payload: JSON.stringify({ ...query, _signed: true }),
      receivedAt: nowIso(), processed: true, note: 'amount-above-cap',
    });
    await flagActivity(db, {
      kind: 'moonetix_amount_above_cap', severity: 'high',
      details: { tx: parsed.tx, amountCents: parsed.amountCents, cap: MOONETIX_MAX_CENTS }, ip,
    });
    return { ok: true, credited: false, reversed: false, ignored: true, reason: 'AMOUNT_ABOVE_CAP', tx: parsed.tx };
  }

  const payload = JSON.stringify({ ...query, _status: parsed.status, _signed: true });

  // A dashboard test postback is correctly signed but carries a test_ id and
  // offer_id 0. It proves the handler works and never moves money.
  if (parsed.test) {
    await insertProviderEventIfAbsent(db, {
      id: newId('pev'), provider: 'moonetix', providerEventId: `${parsed.eventId}:test`,
      signatureValid: true, payload, receivedAt: nowIso(), processed: true, note: 'test-callback',
    });
    return { ok: true, credited: false, reversed: false, test: true, tx: parsed.tx };
  }

  // Idempotency is keyed on (transactionId, status): a reversal reuses the
  // transaction id of the credit it cancels, so the id alone is not unique.
  const inserted = await insertProviderEventIfAbsent(db, {
    id: newId('pev'), provider: 'moonetix', providerEventId: parsed.eventId,
    signatureValid: true, payload, receivedAt: nowIso(), processed: false,
  });
  if (inserted.changes === 0) {
    return { ok: true, credited: false, reversed: false, duplicate: true, tx: parsed.tx };
  }

  const user = await getUserById(db, parsed.externalUserId);
  if (!user) {
    // A signed event for a user we do not have is acknowledged and flagged, not
    // turned into a 404: their retry queue would otherwise run for seven hours
    // against an account that will never appear.
    await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'unknown-user');
    await flagActivity(db, {
      kind: 'moonetix_unknown_user', severity: 'warn',
      details: { userId: parsed.externalUserId, tx: parsed.tx }, ip,
    });
    return { ok: true, credited: false, reversed: false, ignored: true, reason: 'UNKNOWN_USER', tx: parsed.tx };
  }
  if (user.status === 'suspended') {
    await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'suspended-user');
    await flagActivity(db, {
      kind: 'moonetix_suspended_user', severity: 'warn',
      details: { userId: user.id, tx: parsed.tx }, ip,
    });
    return { ok: true, credited: false, reversed: false, ignored: true, reason: 'SUSPENDED_USER', tx: parsed.tx };
  }

  if (parsed.status === 'reversed') return reverseReward(ctx, { parsed, user });
  return creditReward(ctx, { parsed, user });
}

async function creditReward(ctx, { parsed, user }) {
  const { db } = ctx;
  // A credit applies only when the transaction has no status yet. A repeat, or
  // a credit arriving after a reversal, is a no-op that still answers 200.
  const alreadyCredited = await getLedgerEntryByKey(db, `moonetix:${parsed.tx}:credited`);
  if (alreadyCredited) {
    await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'already-credited');
    return { ok: true, credited: false, reversed: false, duplicate: true, tx: parsed.tx };
  }
  const alreadyReversed = await getLedgerEntryByKey(db, `moonetix:${parsed.tx}:reversed`);
  if (alreadyReversed) {
    await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'reversed-before-credit');
    return { ok: true, credited: false, reversed: false, ignored: true, tx: parsed.tx, reason: 'ALREADY_REVERSED' };
  }

  // The reward is linked to the revenue behind it so coverage stays honest.
  // `payout` is unsigned, so it is only ever used as a reporting figure.
  const revenueId = newId('prev');
  const payoutCents = Math.max(0, Math.round(Number(parsed.payoutUsd || 0) * 100));
  await insertProviderRevenueIfAbsent(db, {
    id: revenueId, provider: 'moonetix', eventId: parsed.tx,
    grossCents: Number.isFinite(payoutCents) && payoutCents > 0 ? payoutCents : parsed.amountCents,
    status: 'pending', note: `Moonetix ${parsed.offerName || parsed.offerId || ''}`.trim(), at: nowIso(),
  });
  const entry = await postLedgerEntry(db, {
    userId: user.id,
    revenueId,
    kind: 'offer_reward',
    amountCents: parsed.amountCents,
    refType: 'provider_conversion',
    refId: parsed.tx,
    idempotencyKey: `moonetix:${parsed.tx}:credited`,
    memo: `Moonetix ${parsed.offerName || parsed.offerId || 'offer'}`,
    createdBy: 'moonetix',
  });
  await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'credited');
  // An offer credit can be the earning that takes an invited account to the
  // referral bar, so the check runs here too.
  await rewardReferralIfQualified(db, ctx.config, user.id);
  return {
    ok: true, credited: true, reversed: false,
    tx: parsed.tx, amountCents: parsed.amountCents, entryId: entry?.id ?? null,
  };
}

async function reverseReward(ctx, { parsed, user }) {
  const { db } = ctx;
  // A reversal only takes back what was credited: no credit, nothing to do.
  const credit = await getLedgerEntryByKey(db, `moonetix:${parsed.tx}:credited`);
  if (!credit) {
    await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'no-credit-to-reverse');
    return { ok: true, credited: false, reversed: false, tx: parsed.tx, reason: 'NO_CREDIT_TO_REVERSE' };
  }
  const already = await getLedgerEntryByKey(db, `moonetix:${parsed.tx}:reversed`);
  if (already) {
    await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'already-reversed');
    return { ok: true, credited: false, reversed: false, duplicate: true, tx: parsed.tx };
  }
  // The reversal takes back the amount that was credited, not the amount in the
  // callback: a provider cannot use a reversal to debit a different figure.
  const result = await reverseRewardSafely(db, {
    userId: user.id,
    amountCents: Math.abs(credit.amount_cents ?? credit.amountCents),
    idempotencyKey: `moonetix:${parsed.tx}:reversed`,
    refType: 'provider_reversal',
    refId: parsed.tx,
    memo: `Moonetix reversal ${parsed.offerName || parsed.offerId || 'offer'}`,
    createdBy: 'moonetix',
  });
  await markProviderEventProcessed(db, 'moonetix', parsed.eventId, 'reversed');
  return {
    ok: true, credited: false, reversed: true, tx: parsed.tx,
    debited: result.debited, shortfall: result.shortfall,
    withdrawalsReduced: result.room?.changes ?? [],
  };
}
