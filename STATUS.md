# EarnHub — deployment status (updated 2026-12-29, Phase 1.6)

Live app + API: https://earnhub-api.printixsuport0.workers.dev/
Pages (same client, /api/* proxied to the Worker): https://earnhub-f3q.pages.dev/
Repo: https://github.com/new-era-games/earnhub — branches main + dev

- Worker: earnhub-api (account 5e2bb8e2f063c5c43ba0ef7a14ea67c6), version 4cbe348b-5291-4f30-ae91-84171634435c
- D1: earnhub / b712c14f-fb80-4428-8a09-19c9f149e9ce (14 tables; migrations 1-3 applied)
- Secrets: none (BOOTSTRAP_SECRET removed after the admin account was confirmed working)
- Auth: cookie-only, same origin, HttpOnly + Secure + SameSite=Lax + CSRF double submit; no token in JS
- CSP: strict, hashed inline scripts, no unsafe-inline for scripts
- Backup: `wrangler d1 export` works with a D1-scoped token; dumps live outside the repo
- Tests: 140 passing

Remaining before real money:
1. Custom domain (so the app is not on a *.workers.dev / *.pages.dev host).
2. Provider credentials: CPX app id + secure hash + postback template, ad network, payout provider,
   email provider.
3. Android device test (checklist in docs/MOBILE-TEST-CHECKLIST.md).
