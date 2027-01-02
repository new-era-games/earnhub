import { POLICY_DOCS } from '../policies.js';

// The rewards policy, version 2, published on 2027-01-02.
//
// This module used to hold the prepared, unpublished draft. The owner approved
// the wording and it is now the published document itself, so the module points
// at POLICY_DOCS instead of keeping a second copy that could drift from what
// users actually accept. scripts/policy-release.mjs still reads it, and its
// checks now guard the published text rather than a draft.
//
// What changed from version 1, in both languages:
//   - section 4: amounts are shown in Nova at 100 Nova = 1 USD, storage stays in
//     whole cents, and a provider's own figure is converted at the rate set for
//     that provider instead of the old claim that nothing is converted;
//   - section 5: withdrawals are closed today with an announcement rule, and
//     when they open the review is manual with the published minimum, fee and
//     holding period;
//   - section 6: integrating a provider is not activating it.

const PUBLISHED = POLICY_DOCS.find((d) => d.key === 'rewards');
if (!PUBLISHED) throw new Error('The rewards policy is missing from POLICY_DOCS');

export const REWARDS_V2 = PUBLISHED;

export const REWARDS_V2_CHANGE = {
  sections: ['4. Currency and amounts', '5. Withdrawal minimums and fees', '6. Provider conditions'],
  from: 'Amounts shown in USD; withdrawals described as closed because no payout provider is connected; provider conditions one line.',
  to: 'Nova at 100 Nova = 1 USD with storage unchanged and provider figures converted at the provider rate; the manual withdrawal system described with its announcement rule, minimum, fee and hold; an integration does not activate a provider.',
};

export function renderDraftBody(doc, lang) {
  const body = doc[lang];
  return body.sections.map((s) => `${s.h}\n${s.p.join('\n')}`).join('\n\n');
}
