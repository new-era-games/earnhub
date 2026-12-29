# EarnHub — deployment status (2026-12-29)

Live staging (real server, real D1): https://earnhub-api.printixsuport0.workers.dev/
- Worker: earnhub-api (account 5e2bb8e2f063c5c43ba0ef7a14ea67c6)
- D1: earnhub / b712c14f-fb80-4428-8a09-19c9f149e9ce (independent; ai-team-hub-app untouched)
- Secrets set: BOOTSTRAP_SECRET, CPX_SECRET (values in the vault)
- Deploy: `CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npx wrangler deploy`
- Token: vault entry "Cloudflare API token (earnhub deploy)" (7-day expiry)

Admin: admin@earnhub.app (password in vault entry "EarnHub staging admin")
Static preview: https://new-era-games.github.io/earnhub/ (preview mode banner)
Repo: https://github.com/new-era-games/earnhub (main) — source tree not pushed yet

Remaining:
1. Push full source to the repo (needs a GitHub token; the web UI blocks nested folders).
2. Create a Pages project "earnhub" for a cleaner URL.
3. Final Phase 1 report (schema, tests, limits, credentials needed).
