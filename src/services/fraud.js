import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import {
  hitRateLimit, insertActivity, countSignupsFromIpSince, sumEarningsSince, nowIso,
} from '../db/repo.js';

export async function flagActivity(db, { userId = null, kind, severity = 'warn', details = null, ip = null }) {
  await insertActivity(db, {
    id: newId('act'), userId, kind, severity, details, ip, createdAt: nowIso(),
  });
}

export async function checkLoginRateLimit(db, config, { email, ip }) {
  const windowMs = config.loginWindowMinutes * 60 * 1000;
  const key = `login:${ip}:${email}`;
  const result = await hitRateLimit(db, key, windowMs, config.maxLoginAttemptsPerWindow);
  if (!result.allowed) {
    await flagActivity(db, {
      kind: 'login_rate_limited', severity: 'warn',
      details: { email, attempts: result.count, limit: result.limit }, ip,
    });
    throw errors.tooMany('Too many login attempts. Try again later.', { resetAt: result.resetAt });
  }
  return result;
}

export async function checkSignupRateLimit(db, config, { ip }) {
  const windowMs = 60 * 60 * 1000;
  const result = await hitRateLimit(db, `signup:${ip}`, windowMs, 10);
  if (!result.allowed) {
    await flagActivity(db, { kind: 'signup_rate_limited', severity: 'warn', details: { count: result.count }, ip });
    throw errors.tooMany('Too many sign-ups from this network. Try again later.', { resetAt: result.resetAt });
  }
  return result;
}

/** Multiple accounts from one IP in a short window is a classic farm signal. */
export async function scoreSignup(db, config, { ip, userId }) {
  const since = new Date(Date.now() - config.duplicateSignupWindowHours * 3600 * 1000).toISOString();
  const sameIp = await countSignupsFromIpSince(db, ip, since);
  if (sameIp >= config.duplicateSignupThreshold) {
    await flagActivity(db, {
      userId, kind: 'duplicate_signup_ip', severity: 'high',
      details: { ip, signupsFromIp: sameIp, windowHours: config.duplicateSignupWindowHours }, ip,
    });
    await db.run('UPDATE users SET risk_score = risk_score + 40 WHERE id = ?', [userId]);
    return { flagged: true, signupsFromIp: sameIp };
  }
  return { flagged: false, signupsFromIp: sameIp };
}

/** Daily earning cap keeps a single account from draining a provider budget. */
export async function enforceDailyCap(db, config, userId, pendingCents = 0) {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const earned = await sumEarningsSince(db, userId, startOfDay.toISOString());
  if (earned + pendingCents > config.dailyEarningCapCents) {
    await flagActivity(db, {
      userId, kind: 'daily_cap_reached', severity: 'info',
      details: { earnedCents: earned, capCents: config.dailyEarningCapCents },
    });
    throw errors.conflict('DAILY_CAP_REACHED', 'Daily earning cap reached. Come back tomorrow.', {
      earnedCents: earned, capCents: config.dailyEarningCapCents,
    });
  }
  return { earnedCents: earned, capCents: config.dailyEarningCapCents };
}
