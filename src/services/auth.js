import { errors } from '../core/errors.js';
import { newId, newToken, sha256, randomReferralCode } from '../core/ids.js';
import { hashPassword, verifyPassword, passwordProblems } from '../core/password.js';
import {
  insertUser, getUserByEmail, getUserById, getUserByReferralCode, insertSession,
  getSessionByTokenHash, revokeSession, nowIso,
} from '../db/repo.js';
import { checkLoginRateLimit, checkSignupRateLimit, scoreSignup, flagActivity } from './fraud.js';
import { recordAcceptances } from './policies.js';
import { REQUIRED_AT_SIGNUP, requiredPolicies } from '../content/policies.js';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    country: user.country,
    role: user.role,
    // The five admin roles live beside the coarse role: 'admin' says this is an
    // admin, adminRole says which admin. A row with no admin_role is a super
    // admin, which is what every admin created before roles existed became.
    adminRole: user.role === 'admin' ? (user.admin_role || 'super_admin') : null,
    status: user.status,
    referralCode: user.referral_code,
    referredBy: user.referred_by,
    emailVerified: Boolean(user.email_verified),
    createdAt: user.created_at,
  };
}

export async function createSession(db, config, user, { ip, userAgent } = {}) {
  const token = newToken();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000).toISOString();
  await insertSession(db, {
    id: newId('sess'), userId: user.id, tokenHash: sha256(token),
    ip: ip ?? null, userAgent: userAgent ? String(userAgent).slice(0, 300) : null,
    createdAt, expiresAt,
  });
  return { token, expiresAt };
}

export async function registerUser(ctx, input) {
  const { db, config } = ctx;
  const email = String(input.email || '').trim().toLowerCase();
  const password = String(input.password || '');
  const displayName = String(input.displayName || '').trim();

  if (!EMAIL_RE.test(email)) throw errors.badRequest('Enter a valid email address');
  if (displayName.length < 2 || displayName.length > 60) {
    throw errors.badRequest('Display name must be between 2 and 60 characters');
  }
  const problems = passwordProblems(password);
  if (problems.length) throw errors.badRequest(problems.join('. '), { problems });

  // Signing up requires accepting the current Terms and Privacy Policy. The
  // acceptance is recorded against the exact published version, with the IP and
  // user agent of this request. Without it, no account is created.
  const consent = input.acceptedPolicies;
  const accepted = Array.isArray(consent) ? consent : [];
  const requiredNow = requiredPolicies(input.extraRequiredPolicies || []);
  const missing = requiredNow.filter((key) => !accepted.includes(key));
  if (missing.length) {
    throw errors.badRequest(
      'You must accept the Terms of Service and the Privacy Policy to create an account',
      { code: 'CONSENT_REQUIRED', missing },
    );
  }

  await checkSignupRateLimit(db, config, { ip: input.ip });

  if (await getUserByEmail(db, email)) {
    throw errors.conflict('EMAIL_TAKEN', 'An account with this email already exists');
  }

  let referredBy = null;
  const referralCode = String(input.referralCode || '').trim().toUpperCase();
  if (referralCode) {
    const referrer = await getUserByReferralCode(db, referralCode);
    if (!referrer) throw errors.badRequest('Invalid referral code');
    referredBy = referrer.id;
  }

  const now = nowIso();
  const user = {
    id: newId('usr'),
    email,
    passwordHash: await hashPassword(password, config.passwordCost),
    displayName,
    country: input.country ? String(input.country).trim().slice(0, 60) : null,
    role: 'user',
    status: 'active',
    referralCode: randomReferralCode(),
    referredBy,
    signupIp: input.ip ?? null,
    emailVerified: 0,
    createdAt: now,
    updatedAt: now,
  };
  await insertUser(db, user);
  await recordAcceptances(db, user, requiredNow, {
    ip: input.ip ?? null, userAgent: input.userAgent ?? null,
    lang: input.lang === 'ar' ? 'ar' : 'en',
  });
  await scoreSignup(db, config, { ip: input.ip, userId: user.id });
  await flagActivity(db, { userId: user.id, kind: 'signup', severity: 'info', ip: input.ip });

  // No money moves at sign-up. Referral rewards are only posted after the
  // invited account completes a server-verified earning event.
  const session = await createSession(db, config, user, input);
  const fresh = await getUserById(db, user.id);
  return { user: publicUser(fresh), ...session };
}

export async function loginUser(ctx, input) {
  const { db, config } = ctx;
  const email = String(input.email || '').trim().toLowerCase();
  const password = String(input.password || '');
  if (!email || !password) throw errors.badRequest('Email and password are required');

  await checkLoginRateLimit(db, config, { email, ip: input.ip });

  const user = await getUserByEmail(db, email);
  const ok = user ? await verifyPassword(password, user.password_hash) : false;
  if (!ok) {
    await flagActivity(db, {
      userId: user?.id ?? null, kind: 'login_failed', severity: 'info',
      details: { email }, ip: input.ip,
    });
    throw errors.unauthorized('Wrong email or password');
  }
  if (user.status === 'suspended') throw errors.forbidden('This account is suspended');
  const session = await createSession(db, config, user, input);
  return { user: publicUser(user), ...session };
}

export async function authenticate(ctx, token) {
  if (!token) return null;
  const session = await getSessionByTokenHash(ctx.db, sha256(token));
  if (!session) return null;
  if (session.revoked_at) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) return null;
  const user = await getUserById(ctx.db, session.user_id);
  if (!user || user.status === 'suspended') return null;
  return { user, session };
}

export async function logout(ctx, session) {
  if (session) await revokeSession(ctx.db, session.id);
}
