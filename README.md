# EarnHub — Global Rewards Platform (Phase 1 foundation)

EarnHub pays users for rewarded ads, paid surveys, micro-tasks, sponsored offers and referrals.
This repository is the **Phase 1 foundation**: accounts, dashboard, task/offer marketplace,
provider integration structure, a ledger-backed wallet, referrals, profiles, an admin console and
basic fraud monitoring.

**No fake money exists in this build.** Every balance is the sum of an append-only ledger, every
credit comes from a server-verified event, and every provider-backed feature refuses to run until
a real provider credential is configured.

- Live app + API (Worker serves both): `https://earnhub-api.printixsuport0.workers.dev/`
- Pages deployment (same client, `/api/*` proxied to the Worker): `https://earnhub-f3q.pages.dev/`
- Runtime: Cloudflare Worker + D1 in production; Node.js 22+ with `node:sqlite` locally
- Tests: `npm test` → 175 tests

## Quick start

```bash
npm test                # run the whole suite (in-memory database per test)
npm start               # API + client on http://localhost:8787
```

First admin (local development):

```bash
BOOTSTRAP_SECRET=change-me ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='StrongPass123' npm start
curl -X POST http://localhost:8787/api/bootstrap \
  -H 'content-type: application/json' -H 'x-bootstrap-secret: change-me' \
  -d '{"email":"admin@example.com","password":"StrongPass123","displayName":"Owner"}'
```

Or seed an admin directly with `ADMIN_EMAIL` / `ADMIN_PASSWORD` before the first start.

## Architecture

```
src/
  config.js              every switch, limit and provider secret (safe defaults)
  core/                  money (integer cents), ids/HMAC, scrypt password hashing, errors
  db/                    schema.sql, migration runner, sqlite driver, all queries
  services/              ledger, auth, tasks, task rules, withdrawals, providers, fraud
  http/                  Web-standard Request/Response router, routes, Node adapter
docs/                    the web client (static, mobile-first) + preview snapshot
test/                    node:test suite
scripts/make-preview.js  builds the static preview snapshot from the real API
```

The HTTP layer is written against the Web `Request`/`Response` API and the data layer against a
four-method driver interface, so the same code runs on Node today and on an edge runtime (for
example Cloudflare Workers + D1) without changes to services or queries.

### Money model

- Amounts are **integer minor units** (cents). No floats anywhere.
- `ledger_entries` is **append-only** (database triggers reject UPDATE and DELETE).
- There is **no balance column**. Balance = `SUM(amount_cents)` for the user.
- A debit that would take a balance below zero is rejected **by the database** (trigger), not only
  by application code.
- Every write carries an `idempotency_key` with a UNIQUE index, so a retried request can never
  double-credit.

### Claim flow (tasks)

1. `POST /api/tasks/:id/claim` with an `Idempotency-Key` header.
2. Server checks the task, its server-side requirement rule, the daily earning cap.
3. `task_completions` is inserted with `ON CONFLICT DO NOTHING`; `UNIQUE(user_id, task_id)` makes a
   second completion impossible.
4. The reward is posted to the ledger with key `task:<completion_id>`.
5. Replaying the same request returns the original result (`duplicate: true`) and posts nothing.

### Provider flow (ads, surveys, offers)

`POST /api/providers/:provider/callback` with `x-earnhub-signature` = HMAC-SHA256 of the raw body.

- No provider secret configured → **503 PROVIDER_NOT_CONFIGURED** (no credit, no record).
- Bad signature → **401**, logged as a high-severity activity flag.
- Accepted events are stored in `provider_events` with `UNIQUE(provider, provider_event_id)`; a
  replay is acknowledged and **never** credited twice.
- Per-event amount ceiling: 2000 cents (configurable in code).

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `DATABASE_PATH` | `data/earnhub.db` | SQLite file |
| `CLIENT_ORIGIN` | `http://localhost:8787` | Comma-separated CORS allow-list |
| `COOKIE_SECURE` / `COOKIE_SAMESITE` | `true` / `Lax` | Session cookie flags (`None` only if you really serve the client cross-site) |
| `SESSION_TTL_HOURS` | `168` | Session lifetime |
| `BOOTSTRAP_SECRET` | *(empty)* | Enables the one-time admin bootstrap endpoint |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | *(empty)* | Seed an admin at startup |
| `WITHDRAWALS_ENABLED` | `false` | Withdrawal requests (still needs a payout provider) |
| `MIN_WITHDRAWAL_CENTS` | `500` | Minimum withdrawal |
| `DAILY_EARNING_CAP_CENTS` | `500` | Per-user daily earning cap |
| `MAX_LOGIN_ATTEMPTS`, `LOGIN_WINDOW_MINUTES` | `8`, `15` | Login rate limit |
| `DUPLICATE_SIGNUP_THRESHOLD`, `DUPLICATE_SIGNUP_WINDOW_HOURS` | `3`, `24` | Multi-account detection |
| `PROVIDER_ADS_SECRET`, `PROVIDER_SURVEYS_SECRET`, `PROVIDER_OFFERS_SECRET` | *(empty)* | Enable a provider callback |


### Withdrawals (prepared, still disabled)

The workflow exists end to end but cannot run: `WITHDRAWALS_ENABLED=false` makes every request and
every payout record return `409 WITHDRAWALS_DISABLED`.

| State | Meaning |
| --- | --- |
| `requested` | The user asked for a payout; the amount is held in the ledger as an append-only debit |
| `approved` | An admin approved it; the money is still held, nothing has been paid |
| `rejected` | An admin refused it; the hold is released with a reversal entry |
| `paid` | A payout that happened outside the platform was recorded, with a payment reference |

Rules enforced in code and tests: one open request per user (`OPEN_WITHDRAWAL_EXISTS`), a decision
is final (`ALREADY_DECIDED`), a payout record needs an approved request (`NOT_APPROVED`) and a
payment reference, one payment per request (unique index), and repeating a payout with the same
`idempotencyKey` returns the original record instead of a second one. Recording a payout never moves
a balance. Every admin action writes to `admin_audit_log`.

### Provider adapters

`src/providers/` holds one adapter per reward source behind a small contract
(`src/providers/contract.js`): `isEnabled`, `verify`, `parse`, plus the ledger kind it may post.
`src/providers/registry.js` is the only list; every adapter ships disabled and the contract test
fails the build if an adapter reports itself enabled without configuration. Adding a provider means
adding one file, not touching the ledger or the routes.

### Backups

`scripts/backup.mjs` exports D1, encrypts it with AES-256-GCM, stores it in a **private** repository
(`new-era-games/earnhub-backups`), reads it back and verifies the hashes before it reports success,
then applies retention. Backups are never published as Actions artifacts. `scripts/backup-restore.mjs`
runs a full drill: verify, decrypt, import into a throwaway D1 database, compare all 14 tables and
the ledger, clean up. See `docs/BACKUPS.md` and `docs/CUSTOM-DOMAIN-PLAN.md`.

## Deployment status

Two live hosts serve the same build:

| Host | What it is |
| --- | --- |
| `https://earnhub-api.printixsuport0.workers.dev/` | Cloudflare Worker: serves the client at `/` and the API at `/api/*`, backed by D1 |
| `https://earnhub-f3q.pages.dev/` | Cloudflare Pages: the same static client, with `functions/api/[[path]].js` proxying `/api/*` to the Worker so the browser stays same-origin |

`https://new-era-games.github.io/earnhub/` is a static mirror of the client with no API behind it;
sign-in does not work there.

### Authentication model

The browser never holds a credential in JavaScript. Sign-in sets two cookies on the origin the page
is served from:

- `eh_session` — HttpOnly, Secure, SameSite=Lax, 7-day expiry, revoked server-side on logout, password
  change and account suspension
- `eh_csrf` — readable, Secure, SameSite=Lax, sent back as `x-csrf-token` on every mutating request

There is no bearer token in the browser and no fallback path. The API also accepts an
`Authorization: Bearer <session token>` header for non-browser clients; that token is issued by
`/api/auth/login`, stored only as a SHA-256 hash, revocable, and never written by the web client.

Content-Security-Policy is strict: `script-src` allows only the two inline blocks by SHA-256 hash,
with no `unsafe-inline` and no `unsafe-eval`. It is generated by `scripts/build-client.mjs`, sent by
the Worker as a response header and written to `dist/_headers` for Pages.

## Documentation

- `docs/SCHEMA.md` — database schema and invariants
- `docs/SECURITY.md` — controls, threat model, known limitations
- `docs/RUNBOOK.md` — deploy, rollback, backup, restore (with the exact commands)
- `docs/API.md` — endpoint reference
