# Runbook — deploy, rollback, backup, recovery

Account: `5e2bb8e2f063c5c43ba0ef7a14ea67c6`
Worker: `earnhub-api` → https://earnhub-api.printixsuport0.workers.dev
D1: `earnhub` → `b712c14f-fb80-4428-8a09-19c9f149e9ce`
Pages: project `earnhub` → https://earnhub-f3q.pages.dev

## Deploy (tested repeatedly this session)

```bash
cd earnhub
export CLOUDFLARE_API_TOKEN=<token with Workers Scripts:Edit>
export CLOUDFLARE_ACCOUNT_ID=5e2bb8e2f063c5c43ba0ef7a14ea67c6
node --test test/*.test.js          # must be green before deploying
node scripts/build-client.mjs       # rebuilds src/client-html.js (served at /)
npx wrangler deploy                 # prints "Current Version ID: ..."
npx wrangler pages deploy dist --project-name earnhub --branch main
```

Migrations run automatically on the first request after a deploy (`migrate()` inside the Worker);
every statement is `CREATE TABLE IF NOT EXISTS`, so existing data is untouched.

## Rollback (partially tested)

```bash
npx wrangler deployments list       # tested: lists versions with timestamps
npx wrangler rollback <version-id>  # NOT executed in this session (would change production)
```

Because the schema is additive, rolling back the Worker never breaks the database.

## Backup — current status: BLOCKED

`npx wrangler d1 export earnhub --remote --output=backup.sql` fails with the current token:

```
A request to the Cloudflare API (.../d1/database/<id>/export) failed.
Authentication error [code: 10000]
```

The deploy token has Workers Scripts permission but no D1 permission, so **no production backup can be
taken with it**. Two ways to fix:

1. Cloudflare dashboard → Storage & databases → D1 → `earnhub` → **Export** (downloads a `.sql` dump).
   No token needed, the owner clicks it.
2. Create a token with **D1: Edit** and run the command above.

Until one of those exists, the only copies of production data are the live D1 database itself.

## Restore — procedure tested locally, not against production

Tested round-trip on a local database (`/tmp`), not on D1:

```
dumped lines: 179
restored rows -> [('backup@demo.local', 250)]
tables -> activity_log, admin_audit_log, email_verifications, ledger_entries, offers,
          password_resets, provider_events, rate_limits, schema_migrations, sessions,
          task_completions, tasks, users, withdrawal_requests
```

Procedure:

```bash
# with a D1-scoped token
npx wrangler d1 import earnhub --remote --file=backup.sql --yes
```

Restore order matters only in that `users` must exist before rows that reference it; the dump keeps
table order, so importing the whole file works. After a restore, verify:

```bash
curl -s https://earnhub-api.printixsuport0.workers.dev/api/providers   # API alive
# then sign in and compare the wallet balance with the ledger dump:
#   SELECT user_id, SUM(amount_cents) FROM ledger_entries GROUP BY user_id;
```

## Emergency switches

| Goal | Action |
| --- | --- |
| Stop a provider from crediting | `npx wrangler secret delete CPX_SECRET` (CPX) or delete the provider secret; the route then returns 503 |
| Stop withdrawals | `WITHDRAWALS_ENABLED=false` (already the case) |
| Freeze an account | Admin dashboard → Users → Suspend (session dies immediately) |
| Disable admin bootstrap | `npx wrangler secret delete BOOTSTRAP_SECRET` |
| Rotate the admin password | Sign in → Profile → Change password (revokes every session) |

## Secrets currently set on the Worker

- `BOOTSTRAP_SECRET` — one-time admin creation; delete it once the owner has an admin account.
- No provider secrets. `CPX_SECRET` was deleted on purpose (see `docs/CPX-INTEGRATION.md`).
