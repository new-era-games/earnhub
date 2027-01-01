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
import { registerHealthRoutes } from './routes/health.routes.js';
import { createEmailService } from '../services/email.js';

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
  // The same protections the HTML carries, on every API answer: a browser
  // never renders these bodies, but a scanner or a proxy should still see a
  // consistent, locked-down response.
  headers.set('strict-transport-security', 'max-age=63072000; includeSubDomains');
  headers.set('x-frame-options', 'DENY');
  headers.set('cross-origin-opener-policy', 'same-origin');
  headers.set('cross-origin-resource-policy', 'same-origin');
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

// Application-layer guard, in place of a WAF rule: the deployment lives on a
// *.pages.dev subdomain, which is not a zone this account owns, so Cloudflare's
// custom WAF rules cannot be attached to it. These checks are the same shape a
// WAF rule would take, and they only ever touch requests no real client sends.
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS']);
// Paths that only a scanner asks for. Real clients never request these, and the
// app has no routes for them, so a 404 is both safe and truthful.
const SCANNER_PATHS = ['/.env', '/.git', '/wp-', '/xmlrpc.php', '/phpmyadmin', '/phpinfo',
  '/cgi-bin', '/.aws/', '/.ssh/', '/etc/passwd', '/actuator', '/server-status', '/.well-known/../'];
const MAX_BODY_BYTES = 256 * 1024;

export function guardRequest(request, url) {
  if (!ALLOWED_METHODS.has(request.method)) {
    return new Response(JSON.stringify({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } }),
      { status: 405, headers: { 'content-type': 'application/json', allow: 'GET, HEAD, POST, PATCH, DELETE, OPTIONS' } });
  }
  const raw = `${url.pathname}${url.search}`.toLowerCase();
  const decoded = (() => { try { return decodeURIComponent(raw); } catch { return raw; } })();
  const hostile = decoded.includes('..') || decoded.includes('\u0000') || raw.includes('%00')
    || SCANNER_PATHS.some((needle) => decoded.startsWith(needle) || decoded.includes(needle));
  if (hostile) {
    return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }),
      { status: 404, headers: { 'content-type': 'application/json' } });
  }
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } }),
      { status: 413, headers: { 'content-type': 'application/json' } });
  }
  return null;
}

export function createApp({ config, db }) {
  // One email service for the whole app: the outbox a test inspects and the
  // transport every route sends through are the same object.
  const ctx = { config, db, email: createEmailService(config) };
  const router = createRouter();
  registerAuthRoutes(router, ctx);
  registerUserRoutes(router, ctx);
  registerAdminRoutes(router, ctx);
  registerProviderRoutes(router, ctx);
  registerAccountRoutes(router, ctx);
  registerHealthRoutes(router, ctx);

  async function fetch(request) {
    const url = new URL(request.url);
    const cors = corsHeaders(config, request.headers.get('origin'));
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const blocked = guardRequest(request, url);
    if (blocked) return withCors(blocked, cors);

    // Maintenance mode stops the platform, not the monitor: health still
    // answers so an operator can see why the rest is refusing.
    if (config.maintenanceMode && url.pathname !== '/api/health') {
      return withCors(json({
        error: {
          code: 'MAINTENANCE',
          message: 'EarnHub is paused for maintenance. This request changed nothing.',
        },
      }, 503), cors);
    }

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
