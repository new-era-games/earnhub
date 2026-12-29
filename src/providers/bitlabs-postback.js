import { hmacSha1Hex, safeEqualHex } from '../core/ids.js';

// BitLabs server-to-server callbacks.
// Source: https://developer.bitlabs.ai/docs/securing-callbacks-through-hashing
//         https://developer.bitlabs.ai/docs/callbacks
//         https://developer.bitlabs.ai/docs/callback-parameters
//         https://developer.bitlabs.ai/docs/offer-callbacks
// Checked 2026-12-29.
//
// BitLabs always sends an HTTP GET. It appends `&hash=` to the callback URL:
// a HEX encoded HMAC-SHA1 of the whole callback URL *without* that `&hash=`
// part, keyed with the App Secret. The URL is signed exactly as sent: it must
// not be encoded or decoded before hashing, and the query order must not be
// rebuilt from a parsed object.
//
// Parameter names are chosen in the publisher dashboard, so every lookup below
// accepts the names BitLabs recommends plus the documented macros, and the
// mapping can be overridden with BITLABS_PARAM_MAP (JSON) without a code change.

export const BITLABS_DEFAULT_PARAMS = {
  userId: ['uid', 'user_id', 'USER:UID'],
  tx: ['tx', 'trans_id', 'transaction_id', 'TX'],
  valueCurrency: ['val', 'value_currency', 'VALUE:CURRENCY'],
  valueUsd: ['raw', 'value_usd', 'VALUE:USD'],
  activity: ['type', 'activity', 'activity_type', 'ACTIVITY:TYPE'],
  state: ['offer_state', 'state', 'OFFER:TASK:STATE'],
  ref: ['ref', 'reference', 'REF'],
  offerId: ['offer_id', 'offer', 'OFFER:ID'],
};

/**
 * The part of the callback URL that BitLabs signed: everything before the
 * trailing `&hash=` value, byte for byte.
 */
export function bitlabsSignedPart(rawUrl) {
  const url = String(rawUrl ?? '');
  const amp = url.indexOf('&hash=');
  if (amp !== -1) return url.slice(0, amp);
  const q = url.indexOf('?hash=');
  if (q !== -1) return url.slice(0, q);
  return null;
}

export function bitlabsHash(rawUrl, secret) {
  const base = bitlabsSignedPart(rawUrl);
  if (base === null) return null;
  return hmacSha1Hex(secret, base);
}

export function readParam(query, names) {
  for (const name of names || []) {
    const value = query?.[name];
    if (value !== undefined && value !== null && String(value) !== '') return String(value);
  }
  return '';
}

/** BitLabs ACTIVITY:TYPE and the offer/survey state strings, in one vocabulary. */
export function normalizeActivity(value) {
  const v = String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!v) return '';
  if (['COMPLETE', 'COMPLETED', 'CONVERSION', 'CREDIT'].includes(v)) return 'complete';
  if (['RECONCILIATION', 'RECONCILED', 'REVERSAL', 'CHARGEBACK', 'REVERSED'].includes(v)) return 'reconcile';
  if (['PENDING', 'STATE_CHANGE'].includes(v)) return 'pending';
  if (['SCREENOUT', 'SCREEN_OUT', 'START_BONUS', 'DISQUALIFIED', 'NO_REWARD', 'NONE'].includes(v)) return 'ignored';
  return 'unknown';
}

/**
 * Decide what one callback does to money.
 * Offer state wins when it is present (stateful callbacks); otherwise the
 * ACTIVITY:TYPE value decides. Reward values never decide this: BitLabs warns
 * that reconciliations can carry positive, negative or zero amounts.
 */
export function classifyCallback({ activity, state }) {
  const st = normalizeActivity(state);
  if (st === 'reconcile' || st === 'pending' || st === 'complete') return st;
  const act = normalizeActivity(activity);
  if (!act) return 'unknown';
  return act;
}

/** Provider amounts are decimal strings in the app currency; money is integer cents. */
export function toCents(value) {
  const str = String(value ?? '').trim();
  if (!/^-?\d+(\.\d{1,6})?$/.test(str)) return null;
  const negative = str.startsWith('-');
  const [whole, frac = ''] = (negative ? str.slice(1) : str).split('.');
  const cents = Number(whole) * 100 + Math.round(Number((frac + '000000').slice(0, 6)) / 10000);
  if (!Number.isFinite(cents)) return null;
  return negative ? -cents : cents;
}

export function paramsFor(config) {
  const override = config?.bitlabs?.params;
  if (!override || typeof override !== 'object') return BITLABS_DEFAULT_PARAMS;
  const merged = { ...BITLABS_DEFAULT_PARAMS };
  for (const [key, names] of Object.entries(override)) {
    if (Array.isArray(names) && names.length > 0) merged[key] = names.map(String);
  }
  return merged;
}

export const bitlabsPostbackAdapter = {
  key: 'bitlabs',
  label: 'BitLabs',
  note: 'Offer wall and surveys. Callback hash is HMAC-SHA1 over the signed URL; stays off until the publisher app is approved.',
  creditKind: 'offer_reward',
  isEnabled: (config) => Boolean(config.bitlabs?.enabled && config.bitlabs?.secret),
  verify({ config, rawUrl, query }) {
    if (!config.bitlabs?.secret) return { ok: false, reason: 'PROVIDER_NOT_CONFIGURED' };
    if (!config.bitlabs?.enabled) return { ok: false, reason: 'PROVIDER_DISABLED' };
    const provided = String(query?.hash ?? '').trim().toLowerCase();
    if (!provided) return { ok: false, reason: 'MISSING_SIGNATURE' };
    const expected = bitlabsHash(rawUrl, config.bitlabs.secret);
    if (!expected) return { ok: false, reason: 'MISSING_SIGNATURE' };
    return safeEqualHex(expected, provided) ? { ok: true } : { ok: false, reason: 'BAD_SIGNATURE' };
  },
  parse({ config, query }) {
    const map = paramsFor(config);
    const tx = readParam(query, map.tx).trim();
    const userId = readParam(query, map.userId).trim();
    const activity = readParam(query, map.activity).trim();
    const state = readParam(query, map.state).trim();
    const decision = classifyCallback({ activity, state });
    return {
      eventId: `${tx}:${decision}`,
      tx,
      externalUserId: userId,
      decision,
      activity,
      state,
      ref: readParam(query, map.ref).trim(),
      offerId: readParam(query, map.offerId).trim(),
      amountCents: toCents(readParam(query, map.valueCurrency)),
      revenueCents: toCents(readParam(query, map.valueUsd)),
    };
  },
};
