import { errors } from '../../core/errors.js';
import { json, readJson, clientIp } from '../responses.js';
import { serializeCookie, parseCookies } from '../cookies.js';
import { registerUser, loginUser, logout, publicUser, EMAIL_RE } from '../../services/auth.js';
import { getUserByEmail, insertUser, countUsersWithRole, nowIso, insertAudit, revokeAllSessions } from '../../db/repo.js';
import { hashPassword, passwordProblems } from '../../core/password.js';
import { newId, newToken, randomReferralCode, sha256, safeEqualHex } from '../../core/ids.js';
import { flagActivity } from '../../services/fraud.js';
import {
  googleConfigured, googleAuthUrl, exchangeCode, verifyIdToken, signInWithGoogle,
  googleStateCookie,
} from '../../services/google-auth.js';

function sessionCookie(config, token, expiresAt) {
  return serializeCookie(config.cookieName, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    expires: expiresAt,
    path: '/',
  });
}

// Double-submit CSRF token: readable by the app's own JavaScript, checked
// against the x-csrf-token header on every cookie-authenticated mutation.
//
// It carries the same expiry as the session on purpose. The session cookie is
// persistent and the token used to be a session-only cookie, so a browser that
// restarted (or evicted a session cookie) kept the sign-in but lost the token:
// every read worked and every write answered 403 CSRF_REQUIRED. The two now
// expire together, and GET /api/auth/csrf hands out a fresh one if it is still
// lost, so the state repairs itself instead of locking the account out of its
// own settings.
function csrfCookie(config, token, expiresAt) {
  return serializeCookie('eh_csrf', token, {
    httpOnly: false,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    ...(expiresAt ? { expires: expiresAt } : {}),
    path: '/',
  });
}

const clearedCookie = (config) => serializeCookie(config.cookieName, '', {
  httpOnly: true, secure: config.cookieSecure, sameSite: config.cookieSameSite, maxAge: 0, path: '/',
});

export function registerAuthRoutes(router, ctx) {
  router.post('/api/auth/register', async (request) => {
    const body = await readJson(request);
    const result = await registerUser(ctx, {
      ...body,
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent'),
      extraRequiredPolicies: ctx.config.policies?.extraRequired ?? [],
    });
    const csrf = newToken();
    const response = json({ user: result.user, token: result.token, expiresAt: result.expiresAt, csrfToken: csrf }, 201);
    response.headers.append('set-cookie', sessionCookie(ctx.config, result.token, result.expiresAt));
    response.headers.append('set-cookie', csrfCookie(ctx.config, csrf, result.expiresAt));
    return response;
  });

  router.post('/api/auth/login', async (request) => {
    const body = await readJson(request);
    const result = await loginUser(ctx, { ...body, ip: clientIp(request), userAgent: request.headers.get('user-agent') });
    const csrf = newToken();
    const response = json({ user: result.user, token: result.token, expiresAt: result.expiresAt, csrfToken: csrf }, 200);
    response.headers.append('set-cookie', sessionCookie(ctx.config, result.token, result.expiresAt));
    response.headers.append('set-cookie', csrfCookie(ctx.config, csrf, result.expiresAt));
    return response;
  });

  // Issues a fresh double-submit token for the current session. A GET, so it is
  // never itself the mutation it protects; the session cookie is the only thing
  // that authorises it. The app calls this when a write comes back CSRF_REQUIRED
  // and retries once, which recovers a browser that lost the token cookie.

  // Sign in with Google. Two steps: /start sends the browser to Google with a
  // state value bound to a short-lived cookie, and /callback verifies what comes
  // back before any account is touched. The button only renders when the client
  // id and secret are both configured, so a deployment without them behaves
  // exactly as it did before.
  router.get('/api/auth/google/available', async () => json({ enabled: googleConfigured(ctx.config) }));

  router.get('/api/auth/google/start', async (request) => {
    if (!googleConfigured(ctx.config)) {
      throw errors.unavailable('GOOGLE_DISABLED', 'Google sign-in is not configured on this deployment');
    }
    const state = newToken();
    const redirectUri = ctx.config.google.redirectUri || `${new URL(request.url).origin}/api/auth/google/callback`;
    const response = new Response(null, { status: 302 });
    response.headers.set('location', googleAuthUrl(ctx.config, { state, redirectUri }));
    response.headers.append('set-cookie', serializeCookie(googleStateCookie, state, {
      httpOnly: true, secure: ctx.config.cookieSecure, sameSite: 'Lax', maxAge: 600, path: '/',
    }));
    return response;
  });

  router.get('/api/auth/google/callback', async (request) => {
    if (!googleConfigured(ctx.config)) {
      throw errors.unavailable('GOOGLE_DISABLED', 'Google sign-in is not configured on this deployment');
    }
    const url = new URL(request.url);
    const code = url.searchParams.get('code') || '';
    const state = url.searchParams.get('state') || '';
    const cookies = parseCookies(request.headers.get('cookie') || '');
    const expected = cookies[googleStateCookie] || '';
    // The state is compared in constant time against the cookie this browser
    // was given: a callback that did not start here is refused.
    if (!code || !state || !expected || !safeEqualHex(sha256(state), sha256(expected))) {
      throw errors.unauthorized('This Google sign-in did not start from this browser');
    }
    const appOrigin = ctx.config.allowedOrigins[0] || url.origin;
    const redirectUri = ctx.config.google.redirectUri || `${url.origin}/api/auth/google/callback`;
    let result;
    try {
      const idToken = await exchangeCode(ctx.config, { code, redirectUri });
      const identity = await verifyIdToken(idToken, { clientId: ctx.config.google.clientId });
      result = await signInWithGoogle(ctx, identity, {
        ip: clientIp(request), userAgent: request.headers.get('user-agent'),
      });
    } catch (err) {
      // A browser navigation cannot read a JSON error body, so a refusal comes
      // back to the sign-in screen with the reason in the query string.
      const code2 = err?.body?.code || err?.code || 'GOOGLE_FAILED';
      const back = new Response(null, { status: 302 });
      back.headers.set('location', `${appOrigin}/?google_error=${encodeURIComponent(code2)}#/login`);
      back.headers.append('set-cookie', serializeCookie(googleStateCookie, '', { maxAge: 0, path: '/' }));
      return back;
    }
    const csrf = newToken();
    const response = new Response(null, { status: 302 });
    response.headers.set('location', `${appOrigin}/?google=ok#/${result.created ? 'dashboard' : 'dashboard'}`);
    response.headers.append('set-cookie', sessionCookie(ctx.config, result.token, result.expiresAt));
    response.headers.append('set-cookie', csrfCookie(ctx.config, csrf, result.expiresAt));
    response.headers.append('set-cookie', serializeCookie(googleStateCookie, '', { maxAge: 0, path: '/' }));
    return response;
  });

  router.get('/api/auth/csrf', async (request, { auth }) => {
    if (!auth) throw errors.unauthorized();
    const csrf = newToken();
    const response = json({ csrfToken: csrf });
    response.headers.append('set-cookie', csrfCookie(ctx.config, csrf, auth.session?.expires_at));
    return response;
  });

  router.post('/api/auth/logout', async (request, { auth }) => {
    await logout(ctx, auth?.session);
    return json({ ok: true }, 200, { 'set-cookie': clearedCookie(ctx.config) });
  });

  router.get('/api/auth/me', async (request, { auth }) => {
    if (!auth) throw errors.unauthorized();
    return json({ user: publicUser(auth.user) });
  });

  // One-time admin creation. Requires the operator-set bootstrap secret and
  // only works while no admin exists.
  router.post('/api/bootstrap', async (request) => {
    const { config, db } = ctx;
    if (!config.bootstrapSecret) {
      throw errors.unavailable('BOOTSTRAP_DISABLED', 'Bootstrap is disabled: set BOOTSTRAP_SECRET on the server to use it.');
    }
    const provided = request.headers.get('x-bootstrap-secret') || '';
    if (!safeEqualHex(sha256(provided), sha256(config.bootstrapSecret))) {
      await flagActivity(db, { kind: 'bootstrap_bad_secret', severity: 'high', ip: clientIp(request) });
      throw errors.forbidden('Invalid bootstrap secret');
    }
    if ((await countUsersWithRole(db, 'admin')) > 0) {
      throw errors.conflict('ALREADY_BOOTSTRAPPED', 'An admin account already exists');
    }
    const body = await readJson(request);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const displayName = String(body.displayName || 'Administrator').trim();
    const problems = passwordProblems(password);
    if (!email || problems.length) {
      throw errors.badRequest('A valid email and a strong password are required', { problems });
    }
    if (await getUserByEmail(db, email)) throw errors.conflict('EMAIL_TAKEN', 'This email is already registered');
    const now = nowIso();
    const admin = {
      id: newId('usr'), email, passwordHash: await hashPassword(password, ctx.config.passwordCost),
      displayName, country: null, role: 'admin', status: 'active',
      referralCode: randomReferralCode(), referredBy: null, signupIp: clientIp(request),
      emailVerified: 0, createdAt: now, updatedAt: now,
    };
    await insertUser(db, admin);
    await flagActivity(db, { userId: admin.id, kind: 'admin_bootstrapped', severity: 'info', ip: clientIp(request) });
    return json({ user: publicUser({ ...admin, password_hash: admin.passwordHash }) }, 201);
  });

  /**
   * Owner-side recovery for an admin account.
   *
   * Email is not configured on every deployment, so the normal reset flow can be
   * dead exactly when an owner is locked out. This is the break-glass path: it
   * needs the operator's bootstrap secret (a Worker secret, never in the
   * repository), it only ever touches an account that is already an admin, it
   * signs every existing session of that account out, and it leaves two written
   * records. It is off entirely when no bootstrap secret is configured.
   */
  router.post('/api/bootstrap/recover-admin', async (request) => {
    const { config, db } = ctx;
    if (!config.bootstrapSecret) {
      throw errors.unavailable('BOOTSTRAP_DISABLED', 'Recovery is disabled: set BOOTSTRAP_SECRET on the server to use it.');
    }
    const provided = request.headers.get('x-bootstrap-secret') || '';
    if (!safeEqualHex(sha256(provided), sha256(config.bootstrapSecret))) {
      await flagActivity(db, { kind: 'bootstrap_bad_secret', severity: 'high', ip: clientIp(request) });
      throw errors.forbidden('Invalid bootstrap secret');
    }
    const body = await readJson(request);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email) throw errors.badRequest('An email is required');
    const problems = passwordProblems(password);
    if (problems.length) throw errors.badRequest('A strong password is required', { problems });

    const user = await getUserByEmail(db, email);
    // A non-admin address is refused with the same answer as an unknown one, so
    // this route cannot be used to probe which addresses are admins.
    if (!user || user.role !== 'admin') throw errors.forbidden('Not an admin account');

    const now = nowIso();
    const passwordHash = await hashPassword(password, ctx.config.passwordCost);
    await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [passwordHash, now, user.id]);
    // Every existing session of that account is revoked: a recovery that left a
    // stolen session alive would not be a recovery.
    await revokeAllSessions(db, user.id, now);
    await insertAudit(db, {
      id: newId('aud'), adminUserId: user.id, action: 'admin.password_recovered',
      targetType: 'user', targetId: user.id, details: { email: user.email }, ip: clientIp(request), createdAt: now,
    });
    await flagActivity(db, {
      userId: user.id, kind: 'admin_password_recovered', severity: 'high', ip: clientIp(request),
    });
    return json({ recovered: true, userId: user.id, sessionsRevoked: true, at: now });
  });

  /**
   * Owner-side address change for an admin account.
   *
   * Same guard and the same reasons as the recovery above: it needs the
   * operator's bootstrap secret, it only touches an account that is already an
   * admin, it refuses an address another account already holds, it signs every
   * session out so the account signs in again with the new address, and it
   * writes both records. Nothing else about the account changes: same id, same
   * role, same ledger.
   */
  router.post('/api/bootstrap/change-admin-email', async (request) => {
    const { config, db } = ctx;
    if (!config.bootstrapSecret) {
      throw errors.unavailable('BOOTSTRAP_DISABLED', 'This route is disabled: set BOOTSTRAP_SECRET on the server to use it.');
    }
    const provided = request.headers.get('x-bootstrap-secret') || '';
    if (!safeEqualHex(sha256(provided), sha256(config.bootstrapSecret))) {
      await flagActivity(db, { kind: 'bootstrap_bad_secret', severity: 'high', ip: clientIp(request) });
      throw errors.forbidden('Invalid bootstrap secret');
    }
    const body = await readJson(request);
    const from = String(body.email || '').trim().toLowerCase();
    const to = String(body.newEmail || '').trim().toLowerCase();
    if (!from || !to) throw errors.badRequest('Both the current and the new address are required');
    if (!EMAIL_RE.test(to)) throw errors.badRequest('Enter a valid email address');

    const user = await getUserByEmail(db, from);
    // The same answer for an unknown address and a non-admin one, so the route
    // cannot be used to learn which addresses are admins.
    if (!user || user.role !== 'admin') throw errors.forbidden('Not an admin account');
    if (to === from) throw errors.badRequest('The new address is the current address');
    if (await getUserByEmail(db, to)) throw errors.conflict('EMAIL_TAKEN', 'An account with this email already exists');

    const now = nowIso();
    await db.run('UPDATE users SET email = ?, email_verified = 0, updated_at = ? WHERE id = ?', [to, now, user.id]);
    // A new address is unverified until its owner proves it, and every session of
    // the account ends so nobody keeps a session tied to the old address.
    await revokeAllSessions(db, user.id, now);
    await insertAudit(db, {
      id: newId('aud'), adminUserId: user.id, action: 'admin.email_changed',
      targetType: 'user', targetId: user.id, details: { from, to }, ip: clientIp(request), createdAt: now,
    });
    await flagActivity(db, {
      userId: user.id, kind: 'admin_email_changed', severity: 'high', ip: clientIp(request),
    });
    return json({ changed: true, userId: user.id, from, to, sessionsRevoked: true, at: now });
  });
}
