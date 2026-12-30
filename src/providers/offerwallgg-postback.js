import { hmacHex, safeEqualHex } from '../core/ids.js';

// Offerwall.GG server-to-server postbacks.
// Source: https://offerwall.gg/developers/postbacks
//         https://offerwall.gg/publishers
//         https://offerwall.gg/legal/publisher-terms
// Checked 2026-12-30.
//
// One signed request per conversion, and one more if that conversion is later
// reversed. The signature is HMAC-SHA256 in hex over exactly three fields,
// joined with colons, in this order:
//
//   signature = hmac_sha256("userId:transactionId:currencyAmount", secretKey)
//
// currencyAmount is signed, so the number we credit cannot be changed in
// flight. payoutUsd is explicitly outside the digest and is reporting only.
//
// A reversal arrives with the same transactionId, status=reversed and a
// negative amount. Idempotency is therefore keyed on (transactionId, status),
// never on the transaction id alone: deduplicating on the id first would answer
// 200 to every reversal and claw nothing back.

export const OFFERWALLGG_REQUIRED_FIELDS = ['userId', 'transactionId', 'currencyAmount', 'status'];
export const OFFERWALLGG_STATUSES = ['credited', 'reversed'];

export function offerwallggSignature({ userId, transactionId, currencyAmount }, secret) {
  if (!secret) return null;
  return hmacHex(secret, `${userId}:${transactionId}:${currencyAmount}`);
}

/** Decimal string to integer cents. Credits round down, reversals round up. */
export function offerwallggToCents(value, { roundUp = false } = {}) {
  const str = String(value ?? '').trim();
  if (!/^-?\d+(\.\d{1,4})?$/.test(str)) return null;
  const negative = str.startsWith('-');
  const [whole, frac = ''] = (negative ? str.slice(1) : str).split('.');
  const micros = Number(whole) * 10000 + Number((frac + '0000').slice(0, 4));
  if (!Number.isSafeInteger(micros)) return null;
  const cents = roundUp ? Math.ceil(micros / 100) : Math.floor(micros / 100);
  if (!Number.isFinite(cents)) return null;
  return negative ? -cents : cents;
}

export const offerwallggPostbackAdapter = {
  key: 'offerwallgg',
  label: 'Offerwall.GG',
  note: 'Offer wall. Callback is HMAC-SHA256 over userId:transactionId:currencyAmount. Stays off until a publisher account exists.',
  creditKind: 'offer_reward',
  isEnabled: (config) => Boolean(config.offerwallgg?.enabled && config.offerwallgg?.secret),
  verify({ config, query }) {
    if (!config.offerwallgg?.secret) return { ok: false, reason: 'PROVIDER_NOT_CONFIGURED' };
    if (!config.offerwallgg?.enabled) return { ok: false, reason: 'PROVIDER_DISABLED' };
    const provided = String(query?.signature ?? query?.sig ?? '').trim().toLowerCase();
    if (!provided) return { ok: false, reason: 'MISSING_SIGNATURE' };
    const expected = offerwallggSignature({
      userId: String(query?.userId ?? query?.user ?? '').trim(),
      transactionId: String(query?.transactionId ?? query?.tx ?? '').trim(),
      currencyAmount: String(query?.currencyAmount ?? query?.amount ?? '').trim(),
    }, config.offerwallgg.secret);
    if (!expected) return { ok: false, reason: 'MISSING_SIGNATURE' };
    return safeEqualHex(expected, provided) ? { ok: true } : { ok: false, reason: 'BAD_SIGNATURE' };
  },
  parse({ query }) {
    const status = String(query?.status ?? '').trim().toLowerCase();
    const rawAmount = String(query?.currencyAmount ?? query?.amount ?? '').trim();
    const reversal = status === 'reversed';
    return {
      eventId: `${String(query?.transactionId ?? query?.tx ?? '').trim()}:${status}`,
      tx: String(query?.transactionId ?? query?.tx ?? '').trim(),
      externalUserId: String(query?.userId ?? query?.user ?? '').trim(),
      status,
      test: String(query?.test ?? '0').trim() === '1',
      amountRaw: rawAmount,
      amountCents: offerwallggToCents(rawAmount, { roundUp: reversal }),
      currencyName: String(query?.currencyName ?? '').trim(),
      offerId: String(query?.offerId ?? '').trim(),
      offerName: String(query?.offerName ?? '').trim(),
      payoutUsd: String(query?.payoutUsd ?? '').trim(),
    };
  },
};
