# Custom domain — deployment plan (not executed)

Status: **plan only**. Nothing here has been applied. The live app stays on
`earnhub-api.printixsuport0.workers.dev` and `earnhub-f3q.pages.dev` until the owner approves a
specific hostname and a window.

## Why it matters

`*.workers.dev` and `*.pages.dev` are shared hosts. They work, but they are not the product's
identity, they cannot carry a `__Host-` cookie prefix, and every third-party embed (ad networks,
survey walls) treats them as untrusted origins. A custom domain is a prerequisite for real
providers.

## Recommended shape: one hostname for app and API

Serve the client and the API from the same hostname, e.g. `app.earnhub.example`:

- Cloudflare Worker `earnhub-api` gets a **custom domain** (Workers → Settings → Domains & Routes →
  Add custom domain). The Worker already serves the client at `/` and the API at `/api/*`, so one
  hostname covers both and every request is same-origin by construction.
- The Pages deployment becomes optional. If it stays, it keeps proxying `/api/*` to the Worker, but
  it should then live on its own hostname (`www.` or `preview.`) and never be the auth origin.

Alternative shape, only if Pages must serve the app: `app.earnhub.example` (Pages) plus
`api.earnhub.example` (Worker). Both are same-site but cross-origin, so this needs
`CLIENT_ORIGIN=https://app.earnhub.example` for CORS **and** a cookie `Domain=.earnhub.example`
with `SameSite=Lax`. It is more moving parts for no benefit; prefer the single hostname.

## DNS and Cloudflare

1. Add the zone to Cloudflare, set the registrar's nameservers to the assigned pair.
2. `app.earnhub.example` — proxied (orange cloud) record created automatically by the Worker custom
   domain binding. Do not create it by hand as a grey-cloud record; that bypasses TLS and caching
   rules.
3. Keep `www` as a redirect rule to the apex/app host if it is used at all.
4. Enable "Always Use HTTPS" and HSTS (max-age 15552000, includeSubDomains) after the first
   successful smoke test.

## HTTPS and cookies

- TLS is issued automatically by Cloudflare for the proxied hostname. Set SSL/TLS mode to **Full
  (strict)**.
- Cookies are already `Secure`, `HttpOnly` (session) and `SameSite=Lax`, with no `Domain`
  attribute, so they become host-only on the new hostname with no code change.
- With a real hostname the session cookie can move to the `__Host-eh_session` prefix (requires
  `Secure`, `Path=/`, no `Domain`). That is a config change (`COOKIE_NAME`) plus one migration of
  the cookie name; do it in the same release as the domain move so there is only one re-login.

## CORS and CSRF

- `CLIENT_ORIGIN` becomes `https://app.earnhub.example`. The Worker only reflects origins on that
  list, so an unknown origin gets no CORS headers.
- CSRF stays double-submit: `eh_csrf` cookie plus the `x-csrf-token` header on every mutation.
  With one hostname there is no cross-site request at all, and the login/logout routes stay exempt
  so a stale cookie can never block a fresh sign-in.
- Add an `Origin` check for mutations (reject a request whose `Origin` is present and not on the
  list) — cheap, and it closes the gap for browsers that strip `SameSite`.

## Production smoke tests (run in this order, record the HTTP codes)

| # | Check | Expected |
| --- | --- | --- |
| 1 | `GET https://app.earnhub.example/` | 200, `content-security-policy` present, `x-frame-options: DENY` |
| 2 | `POST /api/auth/login` with a test account | 200, `set-cookie: eh_session=...; HttpOnly; Secure; SameSite=Lax` |
| 3 | `GET /api/auth/me` with that cookie | 200 and the same user |
| 4 | Claim a task with no `x-csrf-token` | 403 `CSRF_REQUIRED` |
| 5 | Claim with the header and a fresh idempotency key | 201, balance moves once |
| 6 | Replay the same key | `duplicate: true`, balance unchanged |
| 7 | `POST /api/withdrawals` | 409 `WITHDRAWALS_DISABLED` |
| 8 | `POST /api/providers/cpx/postback` | 503 `PROVIDER_DISABLED` |
| 9 | `POST /api/auth/logout` | 200, then `GET /api/auth/me` → 401 |
| 10 | Real browser: sign in, reload, open a task, sign out | session survives reload, no console CSP violations |
| 11 | `curl -I https://<old host>` after cutover | redirect or 404 as intended |

## Rollback

- Remove the custom domain binding from the Worker (or disable the route). The `workers.dev` hostname
  keeps working throughout, so rollback is one click and takes effect in under a minute.
- `wrangler rollback <version-id>` restores the previous Worker version if the code is the problem.
- No DNS change is destructive: the zone record can be re-pointed without touching data.

## Approval gate

Before any of this happens the owner confirms:

1. the exact hostname,
2. who holds the registrar account and the Cloudflare zone,
3. the window (a low-traffic time; the switch forces one re-login if the cookie name changes),
4. that the domain's mail/other records are not affected.

## What a zone unlocks that a *.pages.dev host cannot

| protection | today | with a zone |
| --- | --- | --- |
| WAF rules | impossible: a `*.pages.dev` host is not a zone this account owns | managed rules plus custom rules on the zone |
| Bot fight / challenge | application-layer guard only (`guardRequest`) | Cloudflare Bot Management, challenge on `/api/auth/*` |
| Rate limiting at the edge | in-app limits (login 8/window, signup 10/hour) | edge rate limits per IP and per path, before the Worker runs |
| HSTS preload | header present, preload not submitted | preload submission is a decision once the domain is stable |
| Cookies | `__Host-` prefix unusable on a shared host | `__Host-eh_session` becomes possible |
| Email sender | `earnhub.invalid` sender refused by providers | SPF/DKIM/DMARC on the real domain |

## Cost options, before any purchase

| option | yearly | notes |
| --- | --- | --- |
| registrar domain (`.com`) | roughly 10-15 USD | the only unavoidable cost |
| Cloudflare Free plan | 0 | DNS, TLS, basic WAF managed rules, rate limiting (limited rules) |
| Cloudflare Pro | roughly 240 USD | better managed WAF rules, more rate-limit rules |
| Email (Resend free tier) | 0 | 3,000 messages/month, one verified sender |

The recommendation is the registrar fee plus the Free plan: it is enough for WAF
rules, TLS and the cookie prefix. Pro is a later decision if traffic justifies it.

## CSP and HSTS, as they stand today

The build already emits, per page, a strict CSP with a SHA-256 hash for every
inline script (`script-src 'self' 'sha256-…'`), `frame-ancestors 'none'`,
`base-uri 'none'`, `form-action 'self'` and `object-src 'none'`, plus
`Strict-Transport-Security: max-age=63072000; includeSubDomains`. On a custom
domain the only change is adding the domain to `connect-src`/`form-action` if the
API moves to a subdomain, and deciding whether to submit HSTS preload.

## External monitoring, without buying anything

`.github/workflows/uptime.yml` runs every 15 minutes from GitHub's runners, which
are outside the deployment: it calls `GET /api/health` three times with a
10-second timeout each and fails the run when the endpoint does not answer
`ok: true`. A failed run is visible in the repository and can notify by email.
Set the repository variable `HEALTH_URL` to point it at the production host once
one exists; until then it watches staging.
