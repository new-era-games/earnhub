import { errors } from '../core/errors.js';
import { countActiveReferrals } from '../db/repo.js';

/**
 * A task can only be claimed when its requirement is verifiable on the server.
 * There are no "click to earn" attestation tasks in this build: every claimable
 * task checks real account state.
 */
const RULES = {
  async 'profile-country'(ctx, user) {
    if (!user.country) {
      throw errors.conflict('TASK_REQUIREMENT_NOT_MET', 'Add your country in Profile before claiming this task.', {
        requirement: 'country',
      });
    }
  },
  async 'invite-a-friend'(ctx, user) {
    const active = await countActiveReferrals(ctx.db, user.id);
    if (active < 1) {
      throw errors.conflict('TASK_REQUIREMENT_NOT_MET', 'At least one invited friend must complete a verified task first.', {
        requirement: 'active_referral',
        activeReferrals: active,
      });
    }
  },
};

export async function enforceTaskRule(ctx, user, task) {
  const rule = RULES[task.slug];
  if (!rule) {
    throw errors.conflict('TASK_NOT_CLAIMABLE', 'This task has no server-side verification rule and cannot be claimed.', {
      slug: task.slug,
    });
  }
  await rule(ctx, user);
}
