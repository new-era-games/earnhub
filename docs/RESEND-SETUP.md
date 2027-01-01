# Resend: the settings, the records, and what to do when the domain exists

Nothing here has been created. No account, no key, no purchase. This is the exact
configuration the code expects, so the email path stops being the blocker.

## What the code already does

- `EMAIL_TRANSPORT` selects the transport: `none` (default, nothing sends),
  `memory` (tests only), `resend`.
- `EMAIL_API_KEY` is a Worker secret, never a variable in `wrangler.toml`.
- `EMAIL_FROM` is the sender, and defaults to `no-reply@earnhub.invalid` — a
  domain that can never receive or send, deliberately, so a misconfigured deploy
  fails loudly instead of sending from a wrong address.
- Timeouts and retries: `EMAIL_TIMEOUT_MS` (10s), `EMAIL_MAX_ATTEMPTS` (3),
  `EMAIL_RETRY_BASE_MS` (500, doubling).
- Every send is written to the outbox with its attempt count and last error, so a
  failure is visible in the admin panel rather than guessed at.
- A body is never logged. Evidence: `test/email-plumbing.test.js`,
  `test/email-templates.test.js`, `test/resilience.test.js` (mail provider down).

## The Resend account

1. Create an account with the owner's own email. **Owner action**, because it is
   an account and it accepts terms.
2. Add the domain (the one from `docs/DOMAIN-SETUP.md`), region: the closest to
   Egypt (EU is the practical choice).
3. Resend shows three sets of records. They go into the same Cloudflare zone:

| purpose | type | name (as Resend shows it) | value |
| --- | --- | --- | --- |
| SPF | TXT | `send.<domain>` (or `@`) | `v=spf1 include:amazonses.com ~all` |
| DKIM | CNAME | `<selector>._domainkey.<domain>` | as shown, three CNAMEs |
| Return-path | CNAME | `send.<domain>` | as shown |
| DMARC | TXT | `_dmarc.<domain>` | `v=DMARC1; p=none; rua=mailto:<owner>` |

Do not invent these values: the selector names are per-account and a wrong CNAME
verifies as nothing. Copy them from the dashboard.

4. Wait for Resend to show **Verified** for the domain. DKIM usually verifies in
   minutes; the return-path sometimes takes an hour.
5. Create an API key with **sending only** permission (not full access).

## The three values into the Worker

```bash
# the transport and the sender are ordinary variables
npx wrangler secret put EMAIL_API_KEY        # paste the key, never in a file
# then set in wrangler.toml [vars] for the deployment:
#   EMAIL_TRANSPORT = "resend"
#   EMAIL_FROM = "EarnHub <no-reply@<domain>>"
```

`EMAIL_API_KEY` is a secret because a variable would sit in the repository and in
the deploy output. `EMAIL_FROM` must use the verified domain or Resend refuses the
send with a 403 that looks like a key problem.

## The verification sequence, once the key is in

1. `POST /api/auth/password-reset` for the owner's own address. Expect 200 and an
   outbox row with `delivered: true` and a Resend message id.
2. Open the email. Check the link host is the real domain, the Arabic and English
   versions both render, and the button is a link, not an image.
3. Click it and set a new password. That proves the whole loop, not just delivery.
4. Trigger a verification email for a test account and open it.
5. Ask Resend for the domain's DNS check again and confirm SPF, DKIM and DMARC all
   pass.
6. Only then add `EMAIL_FROM` to the launch checklist as done.

## What to watch afterwards

- **Bounces**: a hard bounce on a real address means the address was wrong or the
  domain reputation is cold. Resend's dashboard shows them; nothing in our code
  retries a hard bounce.
- **Rate**: the free tier is limited per day. Sign-up verification and password
  reset are the only sends today, so the volume is tiny until notifications go
  live by email.
- **Abuse**: the reset endpoint is rate-limited per account and per network. A
  burst of resets for one address is refused before it reaches Resend.

## What stays blocked until this exists

Password reset, email verification, and any support reply that has to reach a user
by email. Sign-up and sign-in work without it; the account simply stays
unverified, which the interface says plainly.
