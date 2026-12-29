# EarnHub — deployment status (2026-12-29)

Live staging (real server, real D1): https://earnhub-api.printixsuport0.workers.dev/
- Worker: earnhub-api (account 5e2bb8e2f063c5c43ba0ef7a14ea67c6)
- D1: earnhub / b712c14f-fb80-4428-8a09-19c9f149e9ce (independent; ai-team-hub-app untouched)
- Secrets set: BOOTSTRAP_SECRET, CPX_SECRET (values in the vault)
- Deploy: `CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npx wrangler deploy`
- Token: vault entry "Cloudflare API token (earnhub deploy)" (7-day expiry)

Admin: admin@earnhub.app (password in vault entry "EarnHub staging admin")
Pages (live client): https://earnhub-f3q.pages.dev/
Static mirror: https://new-era-games.github.io/earnhub/ (same client, served by GitHub Pages)
Repo: https://github.com/new-era-games/earnhub — branches main + dev, full source pushed

Remaining:
1. CI workflow (.github/workflows/ci.yml) — needs a token with the `workflow` scope.
2. Custom domain / cleaner URL (the earnhub name was taken on pages.dev, so it is earnhub-f3q).
3. Provider credentials (CPX app + postback template, ad network, payout provider, email provider).
