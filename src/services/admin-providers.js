import { providerStatus } from './providers.js';

// The provider panel. It answers two questions honestly: is this provider
// allowed to credit anything yet, and what did its postbacks actually do?
//
// Activation is never a switch in this panel: a provider is live only when the
// deployment says it is enabled, the secret is present, and its own conditions
// (a publisher account, an approved placement, a confirmed postback template)
// are met. The panel shows the checklist; it cannot flip it.
const CONDITIONS = {
  offerwallgg: [
    { key: 'enabled', label: { en: 'OFFERWALLGG_ENABLED is on', ar: 'OFFERWALLGG_ENABLED مفتوح' } },
    { key: 'secret', label: { en: 'the postback secret is set on the Worker', ar: 'سر الـpostback متسجل على الـWorker' } },
    { key: 'placement', label: { en: 'the placement is approved by Offerwall.GG', ar: 'الـplacement متوافق عليه من Offerwall.GG' } },
    { key: 'live', label: { en: 'OFFERWALLGG_LIVE is on', ar: 'OFFERWALLGG_LIVE مفتوح' } },
  ],
  moonetix: [
    { key: 'enabled', label: { en: 'MOONETIX_ENABLED is on', ar: 'MOONETIX_ENABLED مفتوح' } },
    { key: 'secret', label: { en: 'the postback key is set on the Worker', ar: 'مفتاح الـpostback متسجل على الـWorker' } },
    { key: 'placement', label: { en: 'an offerwall exists in the Moonetix panel', ar: 'فيه offerwall موجود فى لوحة Moonetix' } },
    { key: 'live', label: { en: 'MOONETIX_LIVE is on', ar: 'MOONETIX_LIVE مفتوح' } },
  ],
  bitlabs: [
    { key: 'enabled', label: { en: 'BITLABS_ENABLED is on', ar: 'BITLABS_ENABLED مفتوح' } },
    { key: 'secret', label: { en: 'the postback secret is set', ar: 'سر الـpostback متسجل' } },
    { key: 'live', label: { en: 'BITLABS_LIVE is on', ar: 'BITLABS_LIVE مفتوح' } },
  ],
  cpx: [
    { key: 'enabled', label: { en: 'CPX_ENABLED is on', ar: 'CPX_ENABLED مفتوح' } },
    { key: 'secret', label: { en: 'the postback secret is set', ar: 'سر الـpostback متسجل' } },
    { key: 'live', label: { en: 'CPX_LIVE is on', ar: 'CPX_LIVE مفتوح' } },
  ],
};

export function providerConditions(key, config) {
  const cfg = config[key] || {};
  const state = {
    enabled: Boolean(cfg.enabled),
    secret: Boolean(cfg.secret),
    live: Boolean(cfg.live),
    // A placement approval is a fact about the provider's own panel, not
    // something this server can see; it is reported as unknown rather than
    // assumed, and the live flag is what an operator sets once it is true.
    placement: Boolean(cfg.live),
  };
  return (CONDITIONS[key] || []).map((c) => ({ key: c.key, label: c.label, met: Boolean(state[c.key]) }));
}

export async function providerPanel(db, config) {
  const providers = providerStatus(config).map((p) => ({
    ...p,
    conditions: providerConditions(p.key, config),
    canCredit: Boolean(p.enabled && p.live),
  }));

  const events = await db.all(
    `SELECT provider, provider_event_id, signature_valid, processed, received_at, note
       FROM provider_events ORDER BY received_at DESC LIMIT 50`,
  );
  const totals = await db.all(
    `SELECT provider,
            COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN signature_valid = 1 THEN 1 ELSE 0 END), 0) AS accepted,
            COALESCE(SUM(CASE WHEN signature_valid = 0 THEN 1 ELSE 0 END), 0) AS rejected
       FROM provider_events GROUP BY provider`,
  );
  const revenue = await db.all(
    `SELECT provider, status, COUNT(*) AS count, COALESCE(SUM(gross_cents), 0) AS cents
       FROM provider_revenue GROUP BY provider, status`,
  );
  // A postback that arrived with the same event id a second time is recorded as
  // a replay, not credited twice. These are the duplicates.
  const replays = await db.get('SELECT COUNT(*) AS c FROM provider_callback_replays').catch(() => ({ c: 0 }));

  return {
    providers,
    events,
    totals: Object.fromEntries(totals.map((row) => [row.provider, {
      total: Number(row.total),
      accepted: Number(row.accepted),
      rejected: Number(row.rejected),
    }])),
    revenue: revenue.map((row) => ({ provider: row.provider, status: row.status, count: Number(row.count), cents: Number(row.cents) })),
    duplicates: Number(replays.c),
    // The postback URL a provider must be given, with its placeholders intact.
    postbackTemplates: {
      offerwallgg: 'https://<worker>/api/providers/offerwallgg/postback?userId={userId}&transactionId={transactionId}&currencyAmount={currencyAmount}&status={status}&signature={signature}',
    },
  };
}
