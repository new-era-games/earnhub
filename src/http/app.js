import { createRouter } from './router.js';
import { errorJson, json, clientIp } from './responses.js';
import { parseCookies } from './cookies.js';
import { AppError } from '../core/errors.js';
import { authenticate } from '../services/auth.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerUserRoutes } from './routes/user.routes.js';
import { registerAdminRoutes } from './routes/admin.routes.js';
import { registerProviderRoutes } from './routes/provider.routes.js';
import { registerAccountRoutes } from './routes/account.routes.js';

function corsHeaders(config, origin) {
  const headers = new Headers();
  if (origin && config.allowedOrigins.includes(origin)) {
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-credentials', 'true');
  }
  headers.set('vary', 'Origin');
  headers.set('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  headers.set('access-control-allow-headers', 'content-type, authorization, idempotency-key, x-bootstrap-secret, x-earnhub-signature');
  headers.set('access-control-max-age', '600');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  return headers;
}

function withCors(response, cors) {
  const headers = new Headers(response.headers);
  cors.forEach((value, key) => {
    if (key === 'vary' && headers.has('vary')) {
      headers.set('vary', `${headers.get('vary')}, Origin`);
      return;
    }
    headers.set(key, value);
  });
  return new Response(response.body, { status: response.status, headers });
}

export function createApp({ config, db }) {
  const ctx = { config, db };
  const router = createRouter();
  registerAuthRoutes(router, ctx);
  registerUserRoutes(router, ctx);
  registerAdminRoutes(router, ctx);
  registerProviderRoutes(router, ctx);
  registerAccountRoutes(router, ctx);

  async function fetch(request) {
    const url = new URL(request.url);
    const cors = corsHeaders(config, request.headers.get('origin'));
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      const match = router.match(request.method, url.pathname);
      if (!match) {
        return withCors(json({ error: { code: 'NOT_FOUND', message: `No route for ${request.method} ${url.pathname}` } }, 404), cors);
      }

      let auth = null;
      const authorization = request.headers.get('authorization') || '';
      const bearer = authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7).trim() : null;
      const cookies = parseCookies(request.headers.get('cookie'));
      const token = bearer || cookies[config.cookieName];
      if (token) auth = await authenticate(ctx, token);

      // Cookie-authenticated mutations need the double-submit CSRF token.
      // Sign-in and signed webhook routes are exempt: they do not act on the
      // ambient session, and a stale cookie must never block a fresh sign-in.
      const CSRF_EXEMPT = ['/api/auth/login', '/api/auth/register', '/api/bootstrap',
        '/api/auth/password-reset/', '/api/auth/verify-email/confirm', '/api/providers/'];
      const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
      const exempt = CSRF_EXEMPT.some((prefix) => url.pathname.startsWith(prefix));
      if (auth && !bearer && mutating && !exempt) {
        const headerToken = request.headers.get('x-csrf-token') || '';
        const cookieToken = cookies.eh_csrf || '';
        if (!headerToken || !cookieToken || headerToken !== cookieToken) {
          throw new AppError(403, 'CSRF_REQUIRED', 'Missing or invalid CSRF token');
        }
      }

      const response = await match.handler(request, { params: match.params, auth, ip: clientIp(request), ctx });
      return withCors(response, cors);
    } catch (err) {
      if (err instanceof AppError) return withCors(errorJson(err), cors);
      console.error('[earnhub] unhandled error:', err);
      return withCors(json({ error: { code: 'INTERNAL', message: 'Internal server error' } }, 500), cors);
    }
  }

  return { fetch, router, ctx };
}
