import { errors } from '../core/errors.js';
import { newToken, sha256 } from '../core/ids.js';
import { hashPassword } from '../core/password.js';
import { getUserByEmail, getUserById, insertUser, nowIso } from '../db/repo.js';
import { newId, randomReferralCode } from '../core/ids.js';
import { createSession, publicUser } from './auth.js';
import { flagActivity } from './fraud.js';

// Sign in with Google. Google is the identity provider, not a trust shortcut:
// the ID token is verified against Google's published keys on the server, and
// an account that already has a password is never handed to whoever presents a
// matching email address.

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export function googleConfigured(config) {
  const g = config.google || {};
  return Boolean(g.clientId && g.clientSecret);
}

export function googleAuthUrl(config, { state, redirectUri }) {
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
    access_type: 'online',
    include_granted_scopes: 'true',
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

export async function exchangeCode(config, { code, redirectUri, fetchImpl = fetch }) {
  const body = new URLSearchParams({
    code,
    client_id: config.google.clientId,
    client_secret: config.google.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw errors.unauthorized('Google rejected the sign-in code');
  const payload = await res.json();
  if (!payload.id_token) throw errors.unauthorized('Google returned no identity token');
  return payload.id_token;
}

const b64urlToBytes = (value) => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};
const b64urlToJson = (value) => JSON.parse(new TextDecoder().decode(b64urlToBytes(value)));

/**
 * Verify an ID token: signature against Google's keys, then issuer, audience,
 * expiry and a verified email. Nothing else in the token is trusted.
 */
export async function verifyIdToken(idToken, { clientId, fetchImpl = fetch, now = Date.now() / 1000, jwks = null } = {}) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw errors.unauthorized('Malformed Google identity token');
  const header = b64urlToJson(parts[0]);
  const claims = b64urlToJson(parts[1]);
  if (header.alg !== 'RS256') throw errors.unauthorized('Unsupported Google token algorithm');

  const keys = jwks || (await fetchImpl(JWKS_URL).then((r) => r.json()));
  const jwk = (keys.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw errors.unauthorized('Unknown Google signing key');

  const key = await crypto.subtle.importKey(
    'jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw errors.unauthorized('Google identity token signature does not check out');

  if (!VALID_ISSUERS.has(String(claims.iss || ''))) throw errors.unauthorized('Unexpected token issuer');
  if (String(claims.aud || '') !== String(clientId)) throw errors.unauthorized('Token was issued for another client');
  if (!claims.exp || Number(claims.exp) <= now) throw errors.unauthorized('Google identity token has expired');
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    throw errors.forbidden('GOOGLE_EMAIL_UNVERIFIED', 'Google has not verified this email address');
  }
  if (!claims.email || !claims.sub) throw errors.unauthorized('Google identity token is missing the email');
  return {
    sub: String(claims.sub),
    email: String(claims.email).trim().toLowerCase(),
    emailVerified: true,
    name: String(claims.name || '').trim(),
    picture: claims.picture ? String(claims.picture) : null,
  };
}

/**
 * Turn a verified Google identity into a session.
 *
 * A new email creates an account under the same rules as the sign-up form (a
 * real name, the same referral code path, the same sign-up rate limit and risk
 * scoring). An existing account is linked only when it has no password: an
 * account with a password is the owner's, and an email address is not proof
 * that whoever holds it today controls that account.
 */
export async function signInWithGoogle(ctx, identity, { ip, userAgent } = {}) {
  const { db, config } = ctx;
  const existing = await getUserByEmail(db, identity.email);

  if (existing) {
    if (existing.status === 'suspended') throw errors.forbidden('This account is suspended');
    if (existing.password_hash && !existing.google_sub) {
      await flagActivity(db, {
        userId: existing.id, kind: 'google_link_refused', severity: 'warn',
        details: { email: identity.email, reason: 'account-has-password' }, ip,
      });
      throw errors.conflict(
        'GOOGLE_LINK_REQUIRES_PASSWORD',
        'An account with this email already exists. Sign in with your password first, then connect Google from your account.',
      );
    }
    if (!existing.google_sub) {
      await db.run('UPDATE users SET google_sub = ?, email_verified = 1, updated_at = ? WHERE id = ?', [
        identity.sub, nowIso(), existing.id,
      ]);
    }
    await flagActivity(db, {
      userId: existing.id, kind: 'google_sign_in', severity: 'info',
      details: { email: identity.email }, ip,
    });
    const session = await createSession(db, config, existing, { ip, userAgent });
    const fresh = await getUserById(db, existing.id);
    return { user: publicUser(fresh), created: false, ...session };
  }

  const now = nowIso();
  const displayName = (identity.name || identity.email.split('@')[0]).slice(0, 60);
  const user = {
    id: newId('usr'),
    email: identity.email,
    // Google accounts carry no password of ours. A hash of a random throwaway
    // value keeps the column non-null and makes password login impossible.
    passwordHash: await hashPassword(newToken(), config.passwordCost),
    displayName: displayName.length >= 2 ? displayName : identity.email.split('@')[0],
    country: null,
    role: 'user',
    status: 'active',
    referralCode: randomReferralCode(),
    referredBy: null,
    signupIp: ip ?? null,
    emailVerified: 1,
    createdAt: now,
    updatedAt: now,
  };
  await insertUser(db, user);
  await db.run('UPDATE users SET google_sub = ? WHERE id = ?', [identity.sub, user.id]);
  await flagActivity(db, {
    userId: user.id, kind: 'signup', severity: 'info', details: { provider: 'google' }, ip,
  });
  const session = await createSession(db, config, user, { ip, userAgent });
  const fresh = await getUserById(db, user.id);
  return { user: publicUser(fresh), created: true, ...session };
}

export const googleStateCookie = 'eh_google_state';
export const googleStateHash = (state) => sha256(String(state));
