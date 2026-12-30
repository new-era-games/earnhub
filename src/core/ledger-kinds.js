// Ledger kinds and the balance bucket each one belongs to.
//
// Every movement is a zero-sum pair of entries, so
//   sum(amount_cents) over all kinds == available + pending + reserved + paid
// and no bucket can be edited in place: money only moves by appending entries.
export const BUCKETS = {
  available: ['task_reward', 'offer_reward', 'survey_reward', 'ad_reward', 'referral_reward',
    'admin_adjustment', 'reward_released', 'reward_reversal', 'withdrawal_reversal', 'withdrawal_hold'],
  pending: ['reward_pending', 'reward_release'],
  reserved: ['withdrawal_reserved', 'withdrawal_reserved_release', 'payout_paid'],
  paid: ['payout_settled'],
};

export const ALL_KINDS = Object.values(BUCKETS).flat();

// Every reward credit lands in pending under the hold policy, so it counts as
// a credit for the daily cap and for admin reversals.
export const CREDIT_KINDS = ['reward_pending', 'task_reward', 'offer_reward', 'survey_reward', 'ad_reward', 'referral_reward'];

export function bucketOf(kind) {
  for (const [bucket, kinds] of Object.entries(BUCKETS)) {
    if (kinds.includes(kind)) return bucket;
  }
  return null;
}

export const KIND_LABELS = {
  task_reward: 'Task reward',
  offer_reward: 'Offer reward',
  survey_reward: 'Survey reward',
  ad_reward: 'Ad reward',
  referral_reward: 'Referral reward',
  admin_adjustment: 'Admin adjustment',
  reward_pending: 'Reward pending verification',
  reward_release: 'Pending reward released',
  reward_released: 'Reward available',
  withdrawal_hold: 'Withdrawal hold',
  withdrawal_reserved: 'Moved to reserved',
  reward_reversal: 'Provider reward reversed',
  withdrawal_reversal: 'Withdrawal rejected, hold released',
  withdrawal_reserved_release: 'Reserved released',
  payout_paid: 'Payout taken from reserved',
  payout_settled: 'Payout settled',
};
