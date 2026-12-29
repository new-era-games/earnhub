import { hmacHex, safeEqualHex } from '../core/ids.js';

// Adapter for providers that sign their server-to-server callback with an
// HMAC over the raw body and send it in x-earnhub-signature.
export function signedCallbackAdapter({ key, label, note, creditKind, secretName }) {
  return {
    key,
    label,
    note,
    creditKind,
    secretName,
    isEnabled: (config) => Boolean(config.providers?.[key]?.secret),
    verify({ config, headers, body }) {
      const secret = config.providers?.[key]?.secret;
      if (!secret) return { ok: false, reason: 'PROVIDER_NOT_CONFIGURED' };
      const expected = hmacHex(secret, body);
      const provided = String(headers?.['x-earnhub-signature'] || '').trim();
      if (!provided) return { ok: false, reason: 'MISSING_SIGNATURE' };
      return safeEqualHex(expected, provided) ? { ok: true } : { ok: false, reason: 'BAD_SIGNATURE' };
    },
    parse({ body }) {
      const payload = JSON.parse(body);
      return {
        eventId: String(payload.event_id || ''),
        externalUserId: String(payload.user_id || ''),
        amountCents: Number(payload.amount_cents),
      };
    },
  };
}
