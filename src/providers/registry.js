import { signedCallbackAdapter } from './signed-callback.js';
import { cpxPostbackAdapter } from './cpx-postback.js';
import { bitlabsPostbackAdapter } from './bitlabs-postback.js';
import { moonetixPostbackAdapter } from './moonetix-postback.js';
import { assertAdapter } from './contract.js';

// The single list of reward sources the platform knows about. Everything here
// starts disabled: no secret, no credits.
export const ADAPTERS = [
  signedCallbackAdapter({ key: 'ads', label: 'Rewarded Ads', note: 'Only networks whose terms allow incentivized traffic.', creditKind: 'ad_reward', secretName: 'PROVIDER_ADS_SECRET' }),
  signedCallbackAdapter({ key: 'surveys', label: 'Paid Surveys', note: 'Survey walls that permit reward-based traffic only.', creditKind: 'survey_reward', secretName: 'PROVIDER_SURVEYS_SECRET' }),
  signedCallbackAdapter({ key: 'offers', label: 'Sponsored Offers', note: 'Offerwalls that permit incentivized completion.', creditKind: 'offer_reward', secretName: 'PROVIDER_OFFERS_SECRET' }),
  cpxPostbackAdapter,
  bitlabsPostbackAdapter,
  moonetixPostbackAdapter,
].map(assertAdapter);

export function adapterFor(key) {
  return ADAPTERS.find((a) => a.key === key) || null;
}

export function adapterSummary(config) {
  return ADAPTERS.map((a) => ({
    key: a.key,
    label: a.label,
    note: a.note,
    creditKind: a.creditKind,
    enabled: a.isEnabled(config),
    configured: a.isEnabled(config),
  }));
}
