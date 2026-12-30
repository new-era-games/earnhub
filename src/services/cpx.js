import { errors } from '../core/errors.js';
import { newId, md5Hex } from '../core/ids.js';
import { getUserById, insertProviderEventIfAbsent, markProviderEventProcessed, nowIso, getLedgerEntryByKey } from '../db/repo.js';
import { postLedgerEntry } from './ledger.js';
import { debitRewardCredit } from './rewards.js';
import { flagActivity } from './fraud.js';

/**
 * CPX Research server-to-server postback.
 *
 * CPX calls: GET/POST <postback>?status=1&trans_id=..&user_id=..&amount_local=..
 *           &amount_usd=..&offer_id=..&hash=<md5(trans_id + '-' + secure_hash)>
 *  - status 1 = conversion credited, status 2 = chargeback (reversal).
 *  - The hash is verified against CPX_SECRET before anything is written.
 *  - trans_id is unique per conversion: replays never credit twice.
 *  - amount_usd is the payout in USD; it is converted to integer cents.
 */
export const CPX_MAX_CENTS = 5000;

export function cpxSignature(value, secret) {
  return md5Hex(`${value}-${secret}`);
}

/** The hash input is configurable: CPX's postback template decides it. */
export function cpxHashInput(params, mode) {
  return mode === 'user_id' ? String(params.user_id ?? '') : String(params.trans_id ?? '');
}

function parseUsdToCents(value) {
  const str = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,4})?$/.test(str)) return null;
  const [whole, frac = ''] = str.split('.');
  const cents = Number(whole) * 100 + Number((frac + '000').slice(0, 4)) / 100;
  return Number.isInteger(cents) ? cents : Math.round(cents);
}

export async function handleCpxPostback(ctx, params, ip) {
  const { db, config } = ctx;
  const secret = config.cpx.secret;
  if (!config.cpx.enabled) {
    throw errors.unavailable(
      'PROVIDER_DISABLED',
      'CPX Research is disabled: the postback signature specification has not been confirmed. No credit can be posted.',
      { provider: 'cpx' },
    );
  }
  if (!secret) {
    throw errors.unavailable(
      'PROVIDER_NOT_CONFIGURED',
      'CPX Research is not configured. Add CPX_SECRET as a Worker secret to enable this postback.',
      { provider: 'cpx' },
    );
  }

  const transId = String(params.trans_id ?? '').trim();
  const userId = String(params.user_id ?? '').trim();
  const status = String(params.status ?? '').trim();
  const hash = String(params.hash ?? '').trim().toLowerCase();

  if (!transId || !userId || !status) {
    throw errors.badRequest('trans_id, user_id and status are required');
  }

  const expected = cpxSignature(cpxHashInput(params, config.cpx.hashMode), secret);
  if (hash.length !== expected.length || hash !== expected) {
    await flagActivity(db, {
      kind: 'cpx_bad_signature', severity: 'high',
      details: { transId, userId, status }, ip,
    });
    throw errors.unauthorized('Invalid CPX hash');
  }

  if (!['1', '2'].includes(status)) {
    return { ok: true, ignored: true, reason: `status ${status} does not move money` };
  }

  const user = await getUserById(db, userId);
  if (!user) throw errors.notFound('Unknown user');
  if (user.status === 'suspended') throw errors.forbidden('User is suspended');

  // The user is paid on amount_local (their currency); amount_usd is the
  // platform's revenue and is stored with the entry for accounting.
  const localRaw = params.amount_local ?? params.amount_usd;
  const amountCents = parseUsdToCents(localRaw);
  const revenueCents = parseUsdToCents(params.amount_usd);
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > CPX_MAX_CENTS) {
    throw errors.badRequest(`amount_local must be a positive amount up to ${CPX_MAX_CENTS / 100}`);
  }
  const offerId = params.offer_ID ?? params.offer_id ?? 'n/a';

  const eventId = status === '1' ? transId : `${transId}:chargeback`;
  const inserted = await insertProviderEventIfAbsent(db, {
    id: newId('pev'), provider: 'cpx', providerEventId: eventId,
    signatureValid: true, payload: JSON.stringify(params), receivedAt: nowIso(), processed: false,
  });
  if (inserted.changes === 0) {
    return { ok: true, duplicate: true, credited: false, transId };
  }

  if (status === '1') {
    const { entry, duplicate } = await postLedgerEntry(db, {
      userId, kind: 'reward_pending', amountCents,
      refType: 'cpx_transaction', refId: transId,
      idempotencyKey: `cpx:${transId}`,
      memo: `CPX survey reward (offer ${offerId}, revenue ${(revenueCents ?? 0) / 100} USD)`,
      currency: config.cpx.localCurrency,
      createdBy: 'provider:cpx',
    });
    await markProviderEventProcessed(db, 'cpx', eventId, duplicate ? 'duplicate' : 'credited');
    return { ok: true, duplicate, credited: !duplicate, transId, amountCents, balance: entry };
  }

  // Chargeback: reverse the credit through the ledger (never edit history),
  // out of pending while the reward is still held and out of available once it
  // has been released.
  const credit = await getLedgerEntryByKey(db, `cpx:${transId}`);
  const { duplicate } = credit
    ? { duplicate: (await getLedgerEntryByKey(db, `cpx:${transId}:chargeback`)) !== undefined }
    : { duplicate: false };
  if (!duplicate) {
    if (credit) {
      await debitRewardCredit(db, {
        creditEntry: credit, amountCents,
        idempotencyKey: `cpx:${transId}:chargeback`, refType: 'cpx_chargeback', refId: transId,
        memo: `CPX chargeback for transaction ${transId}`, createdBy: 'provider:cpx',
      });
    } else {
      await postLedgerEntry(db, {
        userId, kind: 'reward_reversal', amountCents: -amountCents,
        refType: 'cpx_chargeback', refId: transId,
        idempotencyKey: `cpx:${transId}:chargeback`,
        memo: `CPX chargeback for transaction ${transId}`,
        createdBy: 'provider:cpx',
      });
    }
  }
  await markProviderEventProcessed(db, 'cpx', eventId, duplicate ? 'duplicate-chargeback' : 'charged_back');
  return { ok: true, duplicate, credited: false, chargeback: true, transId, amountCents };
}
