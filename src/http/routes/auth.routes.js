import { errors } from '../../core/errors.js';
import { json, readJson, clientIp } from '../responses.js';
import { serializeCookie } from '../cookies.js';
import { registerUser, loginUser, logout, publicUser } from '../../services/auth.js';
import { getUserByEmail, insertUser, countUsersWithRole, nowIso } from '../../db/repo.js';
import { hashPassword, passwordProblems } from '../../core/password.js';
import { newId, newToken, randomReferralCode, sha256, safeEqualHex } from '../../core/ids.js';
import { flagActivity } from '../../services/fraud.js';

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
function csrfCookie(config, token) {
  return serializeCookie('eh_csrf', token, {
    httpOnly: false,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: '/',
  });
}

const clearedCookie = (config) => serializeCookie(config.cookieName, '', {
  httpOnly: true, secure: config.cookieSecure, sameSite: config.cookieSameSite, maxAge: 0, path: '/',
});

export function registerAuthRoutes(router, ctx) {
  router.post('/api/auth/register', async (request) => {
    const body = await readJson(request);
    const result = await registerUser(ctx, { ...body, ip: clientIp(request), userAgent: request.headers.get('user-agent') });
    const csrf = newToken();
    const response = json({ user: result.user, token: result.token, expiresAt: result.expiresAt, csrfToken: csrf }, 201);
    response.headers.append('set-cookie', sessionCookie(ctx.config, result.token, result.expiresAt));
    response.headers.append('set-cookie', csrfCookie(ctx.config, csrf));
    return response;
  });

  router.post('/api/auth/login', async (request) => {
    const body = await readJson(request);
    const result = await loginUser(ctx, { ...body, ip: clientIp(request), userAgent: request.headers.get('user-agent') });
    const csrf = newToken();
    const response = json({ user: result.user, token: result.token, expiresAt: result.expiresAt, csrfToken: csrf }, 200);
    response.headers.append('set-cookie', sessionCookie(ctx.config, result.token, result.expiresAt));
    response.headers.append('set-cookie', csrfCookie(ctx.config, csrf));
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
}
