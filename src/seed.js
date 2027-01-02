import { newId, randomReferralCode } from './core/ids.js';
import { hashPassword } from './core/password.js';
import {
  insertTask, insertOffer, getUserByEmail, insertUser, nowIso, countUsersWithRole,
} from './db/repo.js';

export const SEED_TASKS = [
  {
    slug: 'profile-country',
    title: 'Add your country to your profile',
    description: 'Set the country you live in from the Profile tab. Payouts and tax rules depend on it later.',
    descriptionAr: 'حدّد البلد اللى بتعيش فيه من تاب البروفايل. طرق الدفع وقواعد الضرايب بتعتمد عليه بعدين.',
    category: 'onboarding',
    rewardCents: 5,
    verification: 'server',
    sortOrder: 10,
  },
  {
    slug: 'invite-a-friend',
    title: 'Invite a friend who completes a task',
    description: 'Share your referral code. The reward unlocks once your friend has earned 100 Nova in total.',
    descriptionAr: 'شارك كود الدعوة بتاعك. المكافأة بتتأهل لما صاحبك يجمع 100 Nova من مهامه (إجمالى مكتسب، مش الرصيد).',
    category: 'onboarding',
    rewardCents: 8,
    verification: 'server',
    sortOrder: 20,
  },
];

export const SEED_OFFERS = [
  {
    slug: 'ads-offerwall-entry',
    title: 'Rewarded ads offerwall',
    description: 'Placeholder catalogue entry. Nothing can be completed until the ad provider is connected.',
    provider: 'ads',
    payoutCents: 5,
    status: 'draft',
  },
  {
    slug: 'surveys-offerwall-entry',
    title: 'Survey offerwall',
    description: 'Placeholder catalogue entry. Nothing can be completed until the survey provider is connected.',
    provider: 'surveys',
    payoutCents: 120,
    status: 'draft',
  },
];

import { publishCurrentVersions } from './services/policies.js';

export async function seed({ db, config, quiet = false }) {
  // Publish the current terms and policies once; re-running changes nothing.
  await publishCurrentVersions(db);

  const log = quiet ? () => {} : (...args) => console.log(...args);

  const existingTasks = new Set((await db.all('SELECT slug FROM tasks')).map((r) => r.slug));
  for (const task of SEED_TASKS) {
    if (existingTasks.has(task.slug)) continue;
    await insertTask(db, {
      id: newId('tsk'), slug: task.slug, title: task.title, description: task.description,
      descriptionAr: task.descriptionAr ?? null,
      category: task.category, rewardCents: task.rewardCents, currency: config.currency,
      verification: task.verification, provider: task.provider ?? null,
      status: 'active', sortOrder: task.sortOrder, createdAt: nowIso(),
    });
    log(`seeded task: ${task.slug}`);
  }

  const existingOffers = new Set((await db.all('SELECT slug FROM offers')).map((r) => r.slug));
  for (const offer of SEED_OFFERS) {
    if (existingOffers.has(offer.slug)) continue;
    await insertOffer(db, {
      id: newId('ofr'), slug: offer.slug, title: offer.title, description: offer.description,
      provider: offer.provider, payoutCents: offer.payoutCents, status: offer.status,
      requiresProvider: 1, createdAt: nowIso(),
    });
    log(`seeded offer: ${offer.slug}`);
  }

  const procEnv = typeof process !== 'undefined' && process.env ? process.env : {};
  const adminEmail = procEnv.ADMIN_EMAIL;
  const adminPassword = procEnv.ADMIN_PASSWORD;
  if (adminEmail && adminPassword && (await countUsersWithRole(db, 'admin')) === 0) {
    const email = adminEmail.trim().toLowerCase();
    if (!(await getUserByEmail(db, email))) {
      const now = nowIso();
      await insertUser(db, {
        id: newId('usr'), email, passwordHash: await hashPassword(adminPassword, config.passwordCost),
        displayName: 'Administrator', country: null, role: 'admin', status: 'active',
        referralCode: randomReferralCode(), referredBy: null, signupIp: null,
        emailVerified: 0, createdAt: now, updatedAt: now,
      });
      log(`seeded admin account: ${email}`);
    }
  }
  return { ok: true };
}
