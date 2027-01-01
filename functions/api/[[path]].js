// Same-origin API proxy for the Pages deployment.
//
// The browser only ever talks to its own origin: https://<pages-host>/api/*.
// This function forwards each request to the EarnHub Worker and returns the
// response unchanged, so the session and CSRF cookies are set first-party on
// the Pages host. That removes the cross-site cookie problem and the need for
// any token stored in JavaScript.
//
// It forwards method, path, query, body and the cookie/CSRF headers, and
// strips any Domain attribute from Set-Cookie so the browser keeps the cookie
// host-only on the Pages origin.

// Which Worker this Pages project proxies to is a per-project setting, not a
// build artifact: the staging project leaves API_UPSTREAM unset and gets the
// staging Worker, and the production project sets it to the production Worker.
// Hardcoding it here is how a production deploy once pointed at staging.
const DEFAULT_UPSTREAM = 'https://earnhub-staging-api.printixsuport0.workers.dev';

export async function onRequest(context) {
  const { request } = context;
  const configured = context.env && context.env.API_UPSTREAM ? String(context.env.API_UPSTREAM) : '';
  const UPSTREAM = configured && /^https:\/\//.test(configured) ? configured.replace(/\/+$/, '') : DEFAULT_UPSTREAM;
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, UPSTREAM);

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('cf-connecting-ip');
  headers.delete('cf-ipcountry');
  // Tell the Worker this hop is a trusted same-origin proxy hop.
  headers.set('x-earnhub-proxy', '1');

  const init = {
    method: request.method,
    headers,
    redirect: 'manual',
    // Preserve the client address the Worker sees for rate limiting.
    cf: request.cf ? { country: request.cf.country } : undefined,
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  let upstream;
  try {
    upstream = await fetch(target.toString(), init);
  } catch (err) {
    return new Response(JSON.stringify({
      error: { code: 'UPSTREAM_UNREACHABLE', message: 'The EarnHub API is not reachable right now.' },
    }), { status: 502, headers: { 'content-type': 'application/json' } });
  }

  const out = new Headers(upstream.headers);
  out.delete('content-encoding');
  out.delete('content-length');
  out.delete('transfer-encoding');

  const setCookies = typeof upstream.headers.getSetCookie === 'function'
    ? upstream.headers.getSetCookie()
    : (upstream.headers.get('set-cookie') ? [upstream.headers.get('set-cookie')] : []);
  if (setCookies.length) {
    out.delete('set-cookie');
    for (const cookie of setCookies) {
      out.append('set-cookie', cookie.replace(/;\s*domain=[^;]+/gi, ''));
    }
  }

  return new Response(upstream.body, { status: upstream.status, headers: out });
}
