import { hmacHex, safeEqualHex } from '../core/ids.js';

// Moonetix server-to-server postbacks.
// Source: https://docs.moonetix.com/postbacks
//         https://docs.moonetix.com/offerwall-link
//         https://moonetix.com/academy/traffic-quality/postback-security
// Checked 2026-12-31.
//
// One GET per event, with the macros we chose in the offerwall's Postback
// section. The signature is HMAC-SHA256 in lowercase hex over four values
// joined with colons, in this order:
//
//   hash = hmac_sha256(tx + ":" + userId + ":" + reward + ":" + status, key)
//
// The values are hashed exactly as they arrive. `reward` is never reformatted:
// "150" and "150.00" produce different digests, so parsing it and printing it
// again would break every real callback. payout, event, offer_id and the rest
// are outside the digest and are for logs only; the money credited is the
// signed reward and nothing else.
//
// Status is a number, not a word: 1 credits, 2 reverses. A reversal always
// carries the transaction id of the credit it cancels, so idempotency is keyed
// on (transactionId, status) and the reversal is only applied to a transaction
// whose last status is 1.

export const MOONETIX_REQUIRED_FIELDS = ['tx', 'user', 'reward', 'status'];
export const MOONETIX_STATUS_CREDITED = 1;
export const MOONETIX_STATUS_REVERSED = 2;
export const MOONETIX_USER_AGENT = 'Moonetix-Postback/1.0';

/** Default macro names, matching the URL Moonetix documents. */
export const MOONETIX_DEFAULT_PARAMS = {
  userId: ['user', 'user_id', 'uid'],
  tx: ['tx', 'transaction_id', 'transactionId'],
  reward: ['reward', 'amount'],
  status: ['status'],
  payout: ['payout'],
  eventId: ['event', 'event_id'],
  offerId: ['offer_id', 'offerId'],
  offerName: ['offer_name', 'offerName'],
  country: ['country'],
  device: ['device'],
  sub1: ['sub1'],
};

/**
 * The signed string: transaction id, user id, reward and status, in that order,
 * joined with single colons. Exported so a test can pin the published vector.
 */
export function moonetixSignedString({ tx, userId, reward, status }) {
  return `${tx}:${userId}:${reward}:${status}`;
}

export function moonetixSignature({ tx, userId, reward, status }, secret) {
  if (!secret) return null;
  return hmacHex(secret, moonetixSignedString({ tx, userId, reward, status }));
}

/**
 * The offerwall link. `user_id` is the id this platform gave the user, and the
 * hash is HMAC-SHA256 of that id keyed with the link hash salt — a different
 * secret from the postback key. Built on the server; the salt never ships.
 */
export function moonetixWallUrl({ appId, userId, salt }) {
  if (!appId || !userId || !salt) return null;
  const hash = hmacHex(salt, String(userId));
  return `https://wall.moonetix.com/${encodeURIComponent(String(appId))}?user_id=${encodeURIComponent(String(userId))}&hash=${hash}`;
}

/** The link hash for one user id, keyed with the link hash salt. */
export function moonetixLinkHash(userId, salt) {
  if (!salt || !userId) return null;
  return hmacHex(salt, String(userId));
}

/**
 * Moonetix reports the reward in the offerwall's own currency, not in dollars:
 * their wall is configured at 100 Coins per USD, and 100 Coins = 1 USD = 100
 * Nova here. Reading that number as dollars would credit 100x too much, so the
 * conversion always divides by the configured rate.
 */
// The wall reports the user's payout in Coins: 65 Coins per USD (their panel:
// currency_rate 100 Coins per $1 of earnings, user_split 65%). The deployment
// value must match the panel; a $1 payout arrives as reward=65.
export const MOONETIX_DEFAULT_UNITS_PER_USD = 65;

/** Provider amounts are decimal strings in the offerwall currency; money is integer cents. */
export function moonetixToCents(value, { unitsPerUsd = MOONETIX_DEFAULT_UNITS_PER_USD, roundUp = false } = {}) {
  const str = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,6})?$/.test(str)) return null;
  const perUsd = Number(unitsPerUsd);
  if (!Number.isFinite(perUsd) || perUsd <= 0) return null;
  const [whole, frac = ''] = str.split('.');
  const micros = Number(whole) * 1000000 + Number((frac + '000000').slice(0, 6));
  if (!Number.isSafeInteger(micros)) return null;
  const exact = (micros / 1000000) / perUsd * 100;
  const cents = roundUp ? Math.ceil(exact) : Math.floor(exact);
  return Number.isFinite(cents) ? cents : null;
}

/** Moonetix sends status as 1 or 2. Anything else is not a status we act on. */
export function moonetixStatus(value) {
  const n = Number(String(value ?? '').trim());
  if (n === MOONETIX_STATUS_CREDITED) return 'credited';
  if (n === MOONETIX_STATUS_REVERSED) return 'reversed';
  return 'unknown';
}

/** A test postback always carries a transaction id starting with `test_`. */
export function moonetixIsTest(tx) {
  return String(tx ?? '').trim().startsWith('test_');
}

export function moonetixParamsFor(config) {
  const override = config?.moonetix?.params;
  if (!override || typeof override !== 'object') return MOONETIX_DEFAULT_PARAMS;
  const merged = { ...MOONETIX_DEFAULT_PARAMS };
  for (const [key, names] of Object.entries(override)) {
    if (Array.isArray(names) && names.length > 0) merged[key] = names.map(String);
  }
  return merged;
}

export function readParam(query, names) {
  for (const name of names || []) {
    const value = query?.[name];
    if (value !== undefined && value !== null && String(value) !== '') return String(value);
  }
  return '';
}

export const moonetixPostbackAdapter = {
  key: 'moonetix',
  label: 'Moonetix',
  note: 'Offer wall. Callback is HMAC-SHA256 over tx:userId:reward:status; status 1 credits and 2 reverses. Stays off until an offerwall exists.',
  creditKind: 'offer_reward',
  isEnabled: (config) => Boolean(config.moonetix?.enabled && config.moonetix?.secret),
  verify({ config, query }) {
    if (!config.moonetix?.secret) return { ok: false, reason: 'PROVIDER_NOT_CONFIGURED' };
    if (!config.moonetix?.enabled) return { ok: false, reason: 'PROVIDER_DISABLED' };
    const map = moonetixParamsFor(config);
    const provided = String(
      query?.hash ?? query?.signature ?? query?.sig ?? '',
    ).trim().toLowerCase();
    if (!provided) return { ok: false, reason: 'MISSING_SIGNATURE' };
    const expected = moonetixSignature({
      tx: readParam(query, map.tx).trim(),
      userId: readParam(query, map.userId).trim(),
      reward: readParam(query, map.reward).trim(),
      status: readParam(query, map.status).trim(),
    }, config.moonetix.secret);
    if (!expected) return { ok: false, reason: 'MISSING_SIGNATURE' };
    return safeEqualHex(expected, provided) ? { ok: true } : { ok: false, reason: 'BAD_SIGNATURE' };
  },
  parse({ config, query }) {
    const map = moonetixParamsFor(config);
    const tx = readParam(query, map.tx).trim();
    const statusRaw = readParam(query, map.status).trim();
    const status = moonetixStatus(statusRaw);
    return {
      // A reversal reuses the transaction id of the credit it cancels, so the
      // stored event id has to include the status.
      eventId: `${tx}:${status}`,
      tx,
      externalUserId: readParam(query, map.userId).trim(),
      status,
      statusRaw,
      rewardRaw: readParam(query, map.reward).trim(),
      amountCents: moonetixToCents(readParam(query, map.reward).trim(), {
        unitsPerUsd: config?.moonetix?.unitsPerUsd ?? MOONETIX_DEFAULT_UNITS_PER_USD,
        roundUp: status === 'reversed',
      }),
      payoutUsd: readParam(query, map.payout).trim(),
      providerEventId: readParam(query, map.eventId).trim(),
      offerId: readParam(query, map.offerId).trim(),
      offerName: readParam(query, map.offerName).trim(),
      country: readParam(query, map.country).trim(),
      device: readParam(query, map.device).trim(),
      sub1: readParam(query, map.sub1).trim(),
      test: moonetixIsTest(tx),
    };
  },
};
