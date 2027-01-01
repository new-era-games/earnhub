# Domain, DNS, SSL and WAF: the specification and the exact steps

Nothing here has been bought or created. This is what to do the moment a domain
exists, in order, with the value each record must have.

## 1. The domain itself

Requirements, in the order they matter:

1. **A real registrable domain** (`something.com`, `.app`, `.io`). Offerwall.GG
   rejects free hosting subdomains, so a `*.pages.dev` address will not pass its
   placement review. This is the item that unblocks the provider, not a cosmetic
   upgrade.
2. **Short and spellable in Arabic and English.** A domain a user cannot retype
   from a screenshot costs sign-ups.
3. **No trademark inside it.** "earnhub" alone may collide; a distinct word is
   safer and cheaper to defend.
4. **`.com` first**, `.app` second (`.app` is HTTPS-only, which suits us), `.io`
   third.
5. **Registrar with free WHOIS privacy** and API access, so the zone can be
   created without a manual click-through.

What it costs: a `.com` is roughly $10–15 a year; `.app` similar. That is a
purchase, so it waits for the owner.

## 2. Zone and DNS

Create the zone in Cloudflare (free plan is enough for everything below), then:

| type | name | value | proxy | why |
| --- | --- | --- | --- | --- |
| CNAME | `@` | `<project>.pages.dev` | proxied | the Pages project answers the apex |
| CNAME | `www` | `<project>.pages.dev` | proxied | the same app on the usual host |
| CNAME | `admin` | `<admin-project>.pages.dev` | proxied | the admin panel on its own name, never the same host as the app |
| TXT | `@` | `v=spf1 include:amazonses.com ~all` | — | Resend sends through SES; see `docs/RESEND-SETUP.md` |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:<owner>` | — | start at `p=none`, tighten after a month of reports |
| TXT | `_resend.<selector>` etc. | the values Resend shows | — | DKIM; exact names come from the Resend dashboard |

Cloudflare Pages wants the apex as a CNAME and flattens it automatically; do not
create an A record by hand.

## 3. SSL

- Universal SSL issues automatically once the zone is active. Verify by opening
  `https://<domain>` and `https://www.<domain>` and checking the certificate is
  the domain's own, not `*.pages.dev`.
- Set **SSL/TLS mode: Full (strict)**. "Flexible" would put plain HTTP between
  Cloudflare and Pages.
- **Always Use HTTPS: on**, **Automatic HTTPS Rewrites: on**, **Minimum TLS 1.2**.
- HSTS is already sent by the app (`strict-transport-security: max-age=63072000`),
  so a browser will refuse plain HTTP after the first visit. That is intended; do
  not enable HSTS preload until the domain has run for a month.

## 4. WAF and rate rules

| rule | expression | action |
| --- | --- | --- |
| Managed ruleset | all traffic | Cloudflare Managed Ruleset, on |
| Auth rate limit | `http.request.uri.path matches "^/api/auth/(login|register|password-reset)"` | 10 requests per minute per IP, block for 10 minutes |
| Postback allow-list | `http.request.uri.path matches "^/api/providers/"` | skip the auth rate rule; these are server-to-server |
| Bot Fight Mode | all traffic | on, except `/api/providers/*` |
| Country challenge (optional) | admin host only | Managed Challenge outside the owner's country |

Our own limiter stays underneath all of this: per-account and per-network, in
`src/services/fraud.js`. The WAF is the outer wall, not a replacement.

## 5. What changes in the deployment

1. `CLIENT_ORIGIN` becomes the new origin (both the apex and `www` if both serve
   the app). Without it, the browser's CORS preflight fails and every API call
   from the new host is refused.
2. `SITE_URL` at build time becomes the new origin, so canonical links and the
   preview cards point at the real domain.
3. The Pages projects get the custom domain attached (`getearnhub` → apex,
   `earnhub-admin` → `admin`), which is a dashboard action, not a deploy.
4. Re-run the smoke: health, sign-in, one task claim, one ledger entry.

## 6. What can be done the moment the domain exists

In order, about 40 minutes of work with no code change:

1. Create the zone, add the three CNAMEs and the two TXT records.
2. Wait for the zone to go active (minutes to a few hours).
3. Attach the custom domains to the two Pages projects.
4. Verify SSL on apex and `www`.
5. Turn on the WAF rules in the table above.
6. Update `CLIENT_ORIGIN`, rebuild, deploy.
7. Send the Resend verification records (next document), then one real test email.
8. Open the site in a phone browser and sign in, once.

## 7. What cannot be done before it exists

Nothing in this document can be half-done: a zone without a domain, a certificate
without a hostname, and a Resend domain verification all need the name first. That
is why the checklist puts the domain before email and monitoring.
