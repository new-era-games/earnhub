import { errors } from '../core/errors.js';
import { newId, hmacHex, safeEqualHex } from '../core/ids.js';
import { formatMoney } from '../core/money.js';
import {
  insertProviderEventIfAbsent, markProviderEventProcessed, getUserById, nowIso,
} from '../db/repo.js';
import { postLedgerEntry } from './ledger.js';
import { rewardReferralIfQualified } from './tasks.js';
import { flagActivity } from './fraud.js';
import { adapterFor } from '../providers/registry.js';

export const MAX_PROVIDER_EVENT_CENTS = 2000;

/**
 * `live` is deliberately separate from `enabled`. Enabled means we can receive a
 * signed callback; live means the provider has approved the placement and a user
 * may be sent to it. Nothing is live until the owner sets the flag.
 */
export function providerStatus(config) {
  const legacy = Object.values(config.providers).map((p) => ({
    key: p.key,
    label: p.label,
    configured: Boolean(p.secret),
    enabled: Boolean(p.secret),
    note: p.note,
    status: p.secret ? 'ready' : 'not_configured',
  }));
  // Real reward sources are listed for users even while they are off, and the
  // interface must label them as not active. Nothing here can credit money.
  const bitlabsOn = Boolean(config.bitlabs?.enabled && config.bitlabs?.secret);
  const real = [
    {
      key: 'bitlabs',
      label: 'BitLabs',
      configured: Boolean(config.bitlabs?.secret),
      enabled: bitlabsOn,
      live: Boolean(config.bitlabs?.live),
      note: 'Offer wall and surveys. Not active until the publisher app is approved.',
      status: bitlabsOn ? 'ready' : 'not_active',
    },
    {
      key: 'cpx',
      label: 'CPX Research',
      configured: Boolean(config.cpx?.secret),
      enabled: Boolean(config.cpx?.enabled && config.cpx?.secret),
      note: 'Survey wall. Not active until the postback template is confirmed.',
      status: config.cpx?.enabled && config.cpx?.secret ? 'ready' : 'not_active',
    },
    {
      key: 'moonetix',
      label: 'Moonetix',
      configured: Boolean(config.moonetix?.secret),
      enabled: Boolean(config.moonetix?.enabled && config.moonetix?.secret),
      live: Boolean(config.moonetix?.live),
      note: 'Offer wall. Not active until an offerwall is created and its postback key is set.',
      status: config.moonetix?.enabled && config.moonetix?.secret ? 'ready' : 'not_active',
    },
    {
      key: 'offerwallgg',
      label: 'Offerwall.GG',
      configured: Boolean(config.offerwallgg?.secret),
      enabled: Boolean(config.offerwallgg?.enabled && config.offerwallgg?.secret),
      live: Boolean(config.offerwallgg?.live),
      note: 'Offer wall. Not active until a publisher account exists.',
      status: config.offerwallgg?.enabled && config.offerwallgg?.secret ? 'ready' : 'not_active',
    },
  ];
  // `canCredit` is the single answer both admin screens read: a provider can
  // credit money only when it is switched on, live, and has its secret. It is
  // derived here so /api/admin/providers and /api/admin/system cannot disagree
  // about the same provider.
  return [...real, ...legacy].map((p) => ({ ...p, canCredit: Boolean(p.enabled && p.live) }));
}

/**
 * Provider callbacks are the only path that credits ad / survey / offer money.
 * Without a configured shared secret the route refuses to run at all: there is
 * no simulated payment path anywhere in this codebase.
 */
export async function handleProviderCallback(ctx, providerKey, rawBody, signature) {
  const { db, config } = ctx;
  const provider = config.providers[providerKey];
  if (!provider) throw errors.notFound('Unknown provider');
  if (!provider.secret) {
    throw errors.unavailable(
      'PROVIDER_NOT_CONFIGURED',
      `${provider.label} is not configured. Add the provider secret to enable this callback.`,
      { provider: providerKey },
    );
  }

  // The adapter owns signature checking; the service only acts on its verdict.
  const adapter = adapterFor(providerKey);
  const verdict = adapter
    ? adapter.verify({ config, headers: { 'x-earnhub-signature': signature }, body: rawBody })
    : { ok: false, reason: 'NO_ADAPTER' };
  const valid = verdict.ok;
  if (!valid) {
    await flagActivity(db, {
      kind: 'provider_bad_signature', severity: 'high',
      details: { provider: providerKey }, ip: ctx.ip ?? null,
    });
    throw errors.unauthorized('Invalid provider signature');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw errors.badRequest('Callback body must be valid JSON');
  }

  const parsed = adapter ? adapter.parse({ config, body: rawBody }) : {};
  const eventId = String(parsed.eventId || '');
  const userId = String(parsed.externalUserId || '');
  const amountCents = Number(parsed.amountCents);
  // Rewards are spendable as soon as the provider confirms them. The delay the
  // owner asked for lives on the payout, not on the reward.
  const kind = adapter?.creditKind || { ads: 'ad_reward', surveys: 'survey_reward', offers: 'offer_reward' }[providerKey];

  if (!eventId || !userId || !Number.isInteger(amountCents)) {
    throw errors.badRequest('event_id, user_id and integer amount_cents are required');
  }
  if (amountCents <= 0 || amountCents > MAX_PROVIDER_EVENT_CENTS) {
    throw errors.badRequest(`amount_cents must be between 1 and ${MAX_PROVIDER_EVENT_CENTS}`);
  }

  const user = await getUserById(db, userId);
  if (!user) throw errors.notFound('Unknown user');
  if (user.status === 'suspended') throw errors.forbidden('User is suspended');

  const receivedAt = nowIso();
  const inserted = await insertProviderEventIfAbsent(db, {
    id: newId('pev'), provider: providerKey, providerEventId: eventId,
    signatureValid: true, payload: rawBody, receivedAt, processed: false,
  });

  if (inserted.changes === 0) {
    // Replay of an event we already accepted: acknowledge, never credit twice.
    return { duplicate: true, credited: false, provider: providerKey, eventId };
  }

  const { entry, duplicate } = await postLedgerEntry(db, {
    userId, kind, amountCents,
    refType: 'provider_event',
    refId: `${providerKey}:${eventId}`,
    idempotencyKey: `provider:${providerKey}:${eventId}`,
    memo: `${provider.label} reward`,
    createdBy: `provider:${providerKey}`,
  });

  await markProviderEventProcessed(db, providerKey, eventId, duplicate ? 'duplicate' : 'credited');
  if (!duplicate) await rewardReferralIfQualified(db, ctx.config, userId);
  return {
    duplicate, credited: !duplicate, provider: providerKey, eventId,
    amountCents: Number(entry.amount_cents ?? entry.amountCents),
    amountFormatted: formatMoney(Number(entry.amount_cents ?? entry.amountCents)),
  };
}
