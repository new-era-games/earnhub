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

## Backup (tested 2026-12-29)

A token scoped to **Account: D1: Edit** is required. The Workers-only deploy token cannot export.

The backup job uses its own names, not the deploy token: `BACKUP_CLOUDFLARE_API_TOKEN`,
`BACKUP_GITHUB_TOKEN`, `BACKUP_ENCRYPTION_KEY` (secrets) and `CLOUDFLARE_ACCOUNT_ID`, `BACKUP_REPO`
(variables). See docs/BACKUPS.md for the exact setup path.

```bash
export CLOUDFLARE_API_TOKEN=<token with D1:Edit>
export CLOUDFLARE_ACCOUNT_ID=5e2bb8e2f063c5c43ba0ef7a14ea67c6
npx wrangler d1 export earnhub --remote --output=/workspace/backups/earnhub-prod-<date>.sql
```

If `wrangler d1 export` still answers `Authentication error [code: 10000]`, use the API directly;
it returns a signed URL for the dump:

```bash
curl -s -X POST \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database/<db-id>/export" \
  -H "authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' \
  -d '{"output_format":"polling"}' | jq -r '.result.result.signed_url'
```

Store dumps **outside the repository** (`/workspace/backups/` in this environment). Never commit a
dump: it contains password hashes and live session rows.

### Backup evidence — 2026-12-29

```
file:     earnhub-prod-20261229.sql
size:     37,535 bytes, 258 lines
sha256:   04e8b93886ac86ea1db3d641230db805eb95744eaf34615766feed2e685ac936
bookmark: 0000000b-00000000-00005150-01aefb752d5b5b34e794f7f16d7aa02c
tables:   12 with rows (email_verifications and password_resets were empty and are created by
          migration 3, which was applied at 17:43 UTC on the same day)
```

## Restore test (isolated database)

Never restore into production.

```bash
# 1. create a throwaway database
curl -s -X POST "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database" \
  -H "authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' \
  -d '{"name":"earnhub-restore-test"}'

# 2. import the dump into it
npx wrangler d1 execute earnhub-restore-test --remote --file=/workspace/backups/earnhub-prod-<date>.sql -y

# 3. compare row counts against production for every table, then delete it
curl -s -X DELETE "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database/<test-id>" \
  -H "authorization: Bearer $CLOUDFLARE_API_TOKEN"
```

### Restore evidence — 2026-12-29

Restored into `earnhub-restore-test` (`ccbecc87-ef27-489f-9564-2ed0a5287f40`): 12 tables, 102 rows
written. Row counts matched production exactly for all 12 tables (activity_log 21, admin_audit_log 7,
ledger_entries 8, offers 2, provider_events 3, rate_limits 16, schema_migrations 2, sessions 23,
task_completions 5, tasks 5, users 10, withdrawal_requests 0) and `sum(amount_cents)` on the ledger
was 160 in both. Applying `src/db/schema.sql` to the restored copy brought it to 14 tables with all
10 users intact. The test database was then deleted.

## Migrations

`migrate()` runs on the first request after each deploy. Every statement is `CREATE TABLE IF NOT
EXISTS`, so it is additive. Migration 3 re-runs the full DDL to converge databases that were created
before the email tables existed.


## Load and concurrency check

`scripts/load-test.mjs` runs a bounded, read-only pass against staging:

```
ADMIN_EMAIL=... ADMIN_PASSWORD=... node scripts/load-test.mjs --requests 400 --concurrency 16
```

It refuses any host without `staging` in it, caps itself at 400 requests and 16
in flight, creates one throwaway account, reads the authenticated screens in a
mixed pattern, bursts one endpoint, fires ten withdrawal attempts that must all
be refused with `409 WITHDRAWALS_DISABLED`, and then compares the money tables
(`ledger_entries`, `withdrawal_requests`, `withdrawal_payments`,
`provider_events`) before and after. The run passes only when there is no 5xx,
every withdrawal was refused, every money table is unchanged and p95 is under a
second. It prints one JSON report and exits 0 or 1.


## Retention

The scheduled sweep also does housekeeping, and only housekeeping
(`applyRetention` in `src/services/cron.js`):

| removed | when |
| --- | --- |
| sessions | expired more than 7 days ago |
| email verifications, password resets | expired or consumed more than 7 days ago |
| notifications | read more than 180 days ago |

The ledger, provider events, withdrawals, audit log, tickets and users are never
touched by the sweep: they are the record. The sweep reports what it removed in
its result, so a cron log shows it.


## The three scripts that produce evidence

| script | what it proves | touches money? |
| --- | --- | --- |
| `node scripts/load-test.mjs` | staging reads and non-money writes under concurrency, money tables unchanged | no |
| `node scripts/load-write.mjs` | write-path invariants in-process on a throwaway database (duplicate postbacks, concurrent claims, ledger idempotency) | isolated database only |
| `node scripts/e2e-staging.mjs` | the full user journey against the deployed staging site | no |
| `node scripts/readiness.mjs` | engineering readiness and launch readiness, computed from a fixed item list | no |

CI runs `load-write` on every push and `e2e-staging` on every push to main.


## If personal data is exposed

The privacy page promises that affected users are told. This is the order that
keeps that promise honest.

1. **Contain first, preserve second.** Rotate the exposed secret
   (`wrangler secret put …`), revoke sessions (`DELETE FROM sessions` is not
   needed: rotating the session cookie name or expiring rows does it), and stop
   the route that leaked. Do not delete logs or rows while containing.
2. **Write down what you know, with times.** What was exposed, which accounts,
   how it was found, what was done, in UTC, in one place. The observation log and
   `admin_audit_log` are the record; export them before anything is rotated away.
3. **Decide who is affected.** Query the ledger and the users table, not memory:
   the affected set is a list of user ids, not an impression.
4. **Tell the affected users.** Plain language, in their language, through the
   app and by email once a provider exists: what happened, what of theirs was
   involved, what they should do (change the password if credentials were
   involved), and what has been fixed. No speculation about who did it.
5. **Tell the providers whose callbacks or keys were involved**, because their
   compliance terms usually require it.
6. **Record the decision and the notification** in the runbook's incident section
   so the next one starts from a written precedent.

An engineer can prepare all of this; the decision to notify, and the words sent
to users, belong to the owner.
