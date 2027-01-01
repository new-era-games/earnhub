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

## Incident playbooks

Ten incidents, in the order they would hurt. Each one names the mechanism, the
first five minutes, the evidence to keep, and who decides. Mechanisms marked
**tested** were exercised on staging; the rest are written from the code and are
exercised by the drill named in each.

### 1. A user account is taken over

- **Detect**: a support ticket, a password reset the user did not ask for, or two
  sign-in addresses in the audit trail that do not fit the account.
- **First five minutes**: `wrangler d1 execute earnhub-staging --command "DELETE
  FROM sessions WHERE user_id = '<id>'"` signs that account out everywhere. Then
  set a new password with the user through the reset flow, never over chat.
- **Keep**: the session rows, `activity_log` for the user, the login rate-limit
  keys, and the IPs. Do not clear them while containing.
- **Then**: check whether the same address touched other accounts, and whether any
  withdrawal request or beneficiary was changed in the window. A changed
  beneficiary is a money event: freeze it and tell the owner.
- **Decides**: the owner, on whether to notify the user in writing.

### 1b. An owner is locked out of the admin panel

Email is not configured on every deployment, so the normal reset flow can be dead
exactly when it is needed. The break-glass path is `POST /api/bootstrap/recover-admin`:

```bash
curl -sS -X POST https://<api-host>/api/bootstrap/recover-admin \
  -H "content-type: application/json" \
  -H "x-bootstrap-secret: $BOOTSTRAP_SECRET" \
  -d '{"email":"<admin email>","password":"<new password>"}'
```

What it does: writes a fresh password hash on that account, revokes every session
it has, and writes one `admin.password_recovered` row in the admin audit log and
one high-severity activity row. What it refuses: a wrong secret (403 and a
`bootstrap_bad_secret` signal), a non-admin address (403, with the same answer as
an unknown address so it cannot be used to probe), a weak password (400, nothing
written), and any call at all when `BOOTSTRAP_SECRET` is unset (503
`BOOTSTRAP_DISABLED`). Tests: `test/admin-recovery.test.js`.

It is blocked while maintenance mode is on, because that switch refuses every API
route but health. Lift the pause first if both are needed.

The same guard covers an address change: `POST /api/bootstrap/change-admin-email`
with `{"email":"<current>","newEmail":"<new>"}`. It keeps the same account, id and
role, marks the new address unverified, refuses an address another account holds,
revokes every session, and writes `admin.email_changed` to the audit log plus a
high-severity activity row. Tests: `test/admin-recovery.test.js`.

### 2. Personal data is exposed

See "If personal data is exposed" above. The short version: contain, then write
down times, then list affected accounts from the database, then tell them.

### 3. An API key leaks

- **Detect**: a key in a public repo, a screenshot, a log line, or a provider
  telling you they saw it.
- **First five minutes**: rotate that one secret (`wrangler secret put
  PROVIDER_<NAME>_SECRET`), switch the provider off in the same deploy, and check
  the provider dashboard for traffic you did not send.
- **Never**: rotate everything at once during an incident; you lose the ability to
  tell which key was abused.
- **Keep**: the deploy id before and after, the provider's traffic export for the
  window, and the audit rows for any admin action in it.
- **Decides**: the owner, on whether to tell the provider formally.

### 4. A reward provider goes down

- **Detect**: postbacks stop, the offers page shows nothing, or the provider's
  status page says so.
- **First five minutes**: switch that provider off (`<PROVIDER>_ENABLED=false`).
  Users see the offers page without it; the rest of the platform keeps working.
  **Tested**: `test/resilience.test.js` proves a dead provider fails safe and
  writes nothing.
- **Do not**: invent rewards for tasks the provider never confirmed. A pending
  reward waits for the provider; it does not become a credit because the provider
  is quiet.
- **Then**: when the provider returns, replay its postbacks. Every one is
  idempotent, so a replay cannot double-credit. **Tested**: 50 duplicate postbacks
  produce one credit.

### 5. Postbacks fail or arrive forged

- **Detect**: signature failures in the logs, a burst of 401s on
  `/api/providers/*`, or a credit with no matching provider reference.
- **First five minutes**: check the signature key first, the clock second, the
  provider's documented algorithm third. A wrong key looks exactly like an attack.
- **If it is an attack**: the postback routes already refuse unsigned, tampered and
  replayed bodies (**tested** in `test/redteam.test.js`), so the safe move is to
  switch the provider off and preserve the raw requests.
- **Never**: "fix" it by disabling signature checks, not even for five minutes.

### 6. The wallet shows something wrong

- **Detect**: a balance that does not match the ledger, a negative number, or a
  user reporting a missing entry.
- **First five minutes**: run `node scripts/audit-ledger.mjs`. It recomputes every
  balance from the entries and names any account where the two disagree. The
  ledger is append-only (a trigger refuses UPDATE), so the entries are the truth
  and a cached balance is the suspect.
- **Fix**: post a correcting entry with a reason. Never edit an entry, never delete
  one. **Tested**: `test/resilience.test.js` proves a database failure mid-write
  leaves no partial entry.
- **Decides**: the owner, if the correction changes what a user is owed.

### 7. Withdrawals break

- **Detect**: requests stuck in review, a payout recorded twice, or a provider
  refusing a transfer.
- **First five minutes**: `WITHDRAWALS_ENABLED=false`. The endpoint then refuses
  new requests (409) while existing ones keep their state. **Tested**:
  `test/ops-switches.test.js` and the policy guard that keeps the published text
  honest while the switch is off.
- **Then**: every request has a ledger hold; a request that failed to hold has no
  row at all (the race is closed by the partial unique index). Reconcile with
  `scripts/audit-ledger.mjs` before reopening.

### 8. Email fails

- **Detect**: verification and reset emails do not arrive; the outbox shows
  attempts with errors.
- **First five minutes**: check the provider status, the API key and `EMAIL_FROM`.
  A wrong sender domain is the most common cause.
- **Impact**: sign-up still works (verification is a nudge, not a wall), password
  reset does not. Support can trigger a reset manually once email is back.
  **Tested**: `test/resilience.test.js` (mail provider down) and
  `test/email-plumbing.test.js`.
- **Never**: log the email body or the token while debugging.

### 9. Restore from backup

- **Drill**: `.github/workflows/restore-drill.yml` restores the latest dump into a
  throwaway database and compares row counts, without touching the live one.
  **Tested** 2026-12-29 and by the workflow since.
- **Real restore**: stop writes first (maintenance mode), take a fresh dump of the
  broken state before overwriting anything, restore, then verify with
  `scripts/audit-ledger.mjs` before reopening.
- **Decides**: the owner, because a restore can lose the minutes since the dump.

### 10. Stop the platform during a security incident

- **Mechanism**: `MAINTENANCE_MODE=true` (worker variable). Every API route except
  `/api/health` answers 503 `MAINTENANCE` and writes nothing; health answers 200
  with `maintenance: true` so a monitor can tell a deliberate pause from an outage.
  **Tested**: `test/ops-switches.test.js`, and exercised on staging on 2027-01-01:
  with the switch on, `/api/health` answered 200 with `maintenance: true`, a login
  answered 503 `MAINTENANCE`, and a withdrawal answered 503; with the switch off
  again, health was clean and login answered 200. Two things learned doing it: a
  check run in the first seconds after a deploy can still hit the previous version
  (wait about ten seconds), and the switch belongs in `wrangler.toml` for a
  deliberate pause, because `wrangler deploy --var` did not apply it.
- **Order**: pause first, investigate second. A paused platform loses a few minutes
  of earnings; a compromised one loses the ledger's credibility.
- **Then**: rotate the secret that was involved, review `admin_audit_log` for the
  window, and only then lift the pause.
