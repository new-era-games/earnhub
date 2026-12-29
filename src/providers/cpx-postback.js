import { md5Hex } from '../core/ids.js';

// CPX Research S2S postback adapter.
//
// CPX documents the outbound hash as md5(user_id + '-' + app_secure_hash) but
// does not publish the postback hash template, so the hash mode is
// configurable (config.cpx.hashMode) and the adapter stays disabled until the
// app's own postback template is set. Amounts arrive in the app's local
// currency and are converted by the caller, never guessed here.
export const cpxPostbackAdapter = {
  key: 'cpx',
  label: 'CPX Research',
  note: 'Survey wall. Postback hash template must come from the app settings.',
  creditKind: 'survey_reward',
  isEnabled: (config) => Boolean(config.cpx?.enabled && config.cpx?.secret),
  verify({ config, query }) {
    if (!config.cpx?.secret) return { ok: false, reason: 'PROVIDER_NOT_CONFIGURED' };
    if (!config.cpx.enabled) return { ok: false, reason: 'PROVIDER_DISABLED' };
    const provided = String(query.hash || query.secure_hash || '').toLowerCase();
    if (!provided) return { ok: false, reason: 'MISSING_SIGNATURE' };
    const mode = config.cpx.hashMode || 'user_id';
    const base = mode === 'trans_id' ? String(query.trans_id || '') : String(query.user_id || '');
    const expected = md5Hex(`${base}-${config.cpx.secret}`).toLowerCase();
    return expected === provided ? { ok: true } : { ok: false, reason: 'BAD_SIGNATURE' };
  },
  parse({ query }) {
    return {
      eventId: String(query.trans_id || ''),
      externalUserId: String(query.user_id || ''),
      amountCents: Number(query.amount_local ?? query.amount ?? 0),
      currency: String(query.currency_local || query.currency || ''),
      status: String(query.status || ''),
    };
  },
};
