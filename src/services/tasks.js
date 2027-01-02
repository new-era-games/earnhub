import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import {
  getTask, getCompletionByKey, getCompletionForTask, insertCompletionIfAbsent,
  getUserById, markReferralRewarded, listTasks, nowIso, totalEarnedCents,
} from '../db/repo.js';
import { postLedgerEntry, getBalance } from './ledger.js';
import { enforceDailyCap, flagActivity } from './fraud.js';
import { enforceTaskRule } from './task-rules.js';

export const REFERRAL_REWARD_CENTS = 8;
// The invited account has to have earned this much in total before the referral
// pays. A single one-step task (5 Nova) is not enough on its own.
export const REFERRAL_QUALIFY_CENTS = 100;

const normalizeCompletion = (c) => ({
  id: c.id,
  task_id: c.task_id ?? c.taskId,
  reward_cents: Number(c.reward_cents ?? c.rewardCents),
  created_at: c.created_at ?? c.createdAt,
  idempotency_key: c.idempotency_key ?? c.idempotencyKey,
});

export async function listAvailableTasks(db, userId) {
  const tasks = await listTasks(db);
  const out = [];
  for (const t of tasks) {
    const done = userId ? await getCompletionForTask(db, userId, t.id) : null;
    out.push({
      id: t.id,
      slug: t.slug,
      title: t.title,
      description: t.description,
      descriptionAr: t.description_ar || null,
      category: t.category,
      rewardCents: Number(t.reward_cents),
      currency: t.currency,
      verification: t.verification,
      provider: t.provider,
      status: t.status,
      completed: Boolean(done),
      completedAt: done ? done.created_at : null,
      claimable: !done && t.verification === 'server' && t.status === 'active',
    });
  }
  return out;
}

/**
 * Server-verified task claim. Two independent guards make double-crediting
 * impossible: the (user_id, task_id) UNIQUE index and the ledger's
 * idempotency_key UNIQUE index. A replayed request returns the original result.
 */
export async function claimTask(ctx, user, taskIdOrSlug, idempotencyKey, ip) {
  const { db, config } = ctx;
  if (!idempotencyKey || String(idempotencyKey).length < 8) {
    throw errors.badRequest('An idempotency key (8+ characters) is required');
  }
  const task = await getTask(db, taskIdOrSlug);
  if (!task || task.status === 'archived') throw errors.notFound('Task not found');
  if (task.status !== 'active') throw errors.conflict('TASK_PAUSED', 'This task is not available right now');

  if (task.verification === 'provider') {
    throw errors.conflict(
      'PROVIDER_VERIFICATION_REQUIRED',
      'This task is verified by an external provider. Provider credentials are not configured, so it cannot be claimed.',
      { provider: task.provider },
    );
  }

  const replay = await getCompletionByKey(db, idempotencyKey);
  if (replay) {
    if (replay.task_id !== task.id) {
      throw errors.conflict('IDEMPOTENCY_KEY_REUSED', 'This idempotency key belongs to another task');
    }
    const balanceCents = await getBalance(db, user.id);
    return { duplicate: true, completion: normalizeCompletion(replay), balanceCents };
  }

  const already = await getCompletionForTask(db, user.id, task.id);
  if (already) {
    throw errors.conflict('ALREADY_COMPLETED', 'You have already completed this task', {
      completionId: already.id,
      completedAt: already.created_at,
    });
  }

  await enforceTaskRule(ctx, user, task);
  await enforceDailyCap(db, config, user.id, Number(task.reward_cents));

  const completion = {
    id: newId('cmp'),
    userId: user.id,
    taskId: task.id,
    idempotencyKey: String(idempotencyKey),
    rewardCents: Number(task.reward_cents),
    createdAt: nowIso(),
  };
  const inserted = await insertCompletionIfAbsent(db, completion);

  if (inserted.changes === 0) {
    const winner = (await getCompletionByKey(db, idempotencyKey))
      || (await getCompletionForTask(db, user.id, task.id));
    const balanceCents = await getBalance(db, user.id);
    return { duplicate: true, completion: normalizeCompletion(winner), balanceCents };
  }

  const { entry, duplicate } = await postLedgerEntry(db, {
    userId: user.id,
    kind: 'task_reward',
    amountCents: completion.rewardCents,
    refType: 'task_completion',
    refId: completion.id,
    idempotencyKey: `task:${completion.id}`,
    memo: `Task reward: ${task.title}`,
  });

  await maybeRewardReferrer(db, config, user.id, ip);
  const balanceCents = await getBalance(db, user.id);
  return { duplicate, completion: normalizeCompletion(completion), entry, balanceCents };
}

// Called from the provider credit paths: the credit is already posted, so a
// referral problem is logged and never thrown back at the provider.
export async function rewardReferralIfQualified(db, config, userId) {
  try {
    return await maybeRewardReferrer(db, config, userId);
  } catch (err) {
    console.error('[earnhub] referral check failed:', err?.message || err);
    return null;
  }
}

/**
 * The referral bonus is paid once the invited account has earned 100 Nova in
 * total, and only once per invited account.
 */
export async function maybeRewardReferrer(db, config, invitedUserId, ip = null) {
  const invited = await getUserById(db, invitedUserId);
  if (!invited || !invited.referred_by) return null;
  if (invited.referral_rewarded_at) return null;
  if (invited.referred_by === invited.id) return null;
  // Qualification is total earned, not the current balance: spending or
  // withdrawing later must not take a referral back.
  const earned = await totalEarnedCents(db, invitedUserId);
  if (earned < REFERRAL_QUALIFY_CENTS) return null;

  // Two accounts that signed up from the same network referring each other is
  // the classic farm shape. It is recorded as a signal before the bonus posts;
  // it does not change who gets paid, because that is a money rule.
  const referrer = await getUserById(db, invited.referred_by);
  if (referrer && referrer.signup_ip && invited.signup_ip && referrer.signup_ip === invited.signup_ip) {
    await flagActivity(db, {
      userId: invited.referred_by,
      kind: 'referral_same_network',
      severity: 'high',
      details: { invitedUserId, ip: invited.signup_ip },
      ip,
    });
  }

  const marked = await markReferralRewarded(db, invitedUserId);
  if (marked.changes !== 1) return null;

  const { entry } = await postLedgerEntry(db, {
    userId: invited.referred_by,
    kind: 'referral_reward',
    amountCents: REFERRAL_REWARD_CENTS,
    refType: 'referral',
    refId: invitedUserId,
    idempotencyKey: `referral:${invitedUserId}`,
    memo: 'Referral bonus: invited account earned 100 Nova',
  });
  await flagActivity(db, {
    userId: invited.referred_by,
    kind: 'referral_reward_posted',
    severity: 'info',
    details: { invitedUserId, amountCents: REFERRAL_REWARD_CENTS },
    ip,
  });
  return entry;
}
