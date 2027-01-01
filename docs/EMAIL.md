# Email

The platform sends three kinds of mail, all in the reader's language:

| what | when | endpoint that triggers it |
| --- | --- | --- |
| email verification | a signed-in user asks to confirm their address | `POST /api/auth/verify-email/request` |
| password reset | anyone asks for a reset link for an address | `POST /api/auth/password-reset/request` |
| password changed notice | a reset is completed | `POST /api/auth/password-reset/confirm` |
| ticket received / ticket reply | a ticket is opened, or support answers it | `POST /api/support/tickets`, `POST /api/admin/support/tickets/:id/messages` |

## Language

The language comes from `Accept-Language` on the request, or from a `lang` field
in the body where the client sends one (`ar` or `en`; anything starting `ar`
counts as Arabic). Arabic mail is RTL HTML with an Arabic subject; English mail
is the same facts in English. Neither language is a shorter version of the
other.

## The templates

`src/services/email-templates.js` is pure: it renders a subject, a plain-text
body and a small HTML body, with every user-supplied value escaped. It is
covered by `test/email-templates.test.js`, which renders every kind in both
languages.

## The transport

`src/services/email.js` has three modes and no fake delivery:

- `none` (default): every send throws `503 EMAIL_NOT_CONFIGURED`. No token is
  created and nothing is claimed to have been sent.
- `memory`: tests only; records the message and reports `delivered: false`.
- `resend`: posts to `https://api.resend.com/emails` with the API key. A refusal
  from the provider is reported as `EMAIL_SEND_FAILED`, never swallowed.

## Turning it on

Two values, both on the Worker:

```
EMAIL_TRANSPORT=resend
EMAIL_API_KEY=<the provider's key>      # a Worker secret, never in the repo
EMAIL_FROM=<a verified sender address>
```

Nothing else changes. The moment the key exists, verification, reset and ticket
notifications work end to end; `GET /api/admin/system` shows
`email.configured: true` and an empty `unlocks` list, so an operator can see it
without sending a test message.

## What a missing provider never does

A support reply is stored and shown in the app whether or not an email could go
out, and the API answer says which happened (`email: { sent, reason }`). A
completed password reset succeeds and reports `email.reason: 'not_configured'`.
No action on this platform depends on email being available.


## Activation checklist

1. Create the provider account and verify a sender address. The sender must be an
   address the owner controls; it is what users see.
2. `wrangler secret put EMAIL_API_KEY` on the staging Worker (and later on the
   production one). The key never goes in `wrangler.toml`, the repository, a
   report or a chat.
3. Set `EMAIL_TRANSPORT=resend` and `EMAIL_FROM=<verified sender>`.
4. Deploy, then `GET /api/admin/system` must show `email.configured: true` and an
   empty `unlocks` list.
5. `POST /api/admin/email/test` sends one message to the signed-in admin. It is
   the only test that touches a real inbox, and it is the admin's own.
6. Then, in order: request email verification on a test account, open the link,
   request a password reset, complete it, and confirm the "password changed"
   notice arrives. Four messages, all to addresses the owner controls.
7. Watch for `EMAIL_SEND_FAILED` with `retryable: false`: that is a configuration
   problem (sender not verified, bad key), not a transient one.
