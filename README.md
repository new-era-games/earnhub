# EarnHub — Global Rewards Platform (Phase 1 foundation)

EarnHub pays users for rewarded ads, paid surveys, micro-tasks, sponsored offers and referrals.
This repository is the **Phase 1 foundation**: accounts, dashboard, task/offer marketplace,
provider integration structure, a ledger-backed wallet, referrals, profiles, an admin console and
basic fraud monitoring.

**No fake money exists in this build.** Every balance is the sum of an append-only ledger, every
credit comes from a server-verified event, and every provider-backed feature refuses to run until
a real provider credential is configured.

- Staging (live API + client): `https://earnhub-api.printixsuport0.workers.dev/`
- Pages deployment of the client: `https://earnhub-f3q.pages.dev/`
- Static mirror: `https://new-era-games.github.io/earnhub/`
- Runtime: Node.js 22+ (no third-party runtime dependencies), SQLite via `node:sqlite`
- Tests: `npm test` → 100 tests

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
| `COOKIE_SECURE` / `COOKIE_SAMESITE` | `true` / `None` | Session cookie flags |
| `SESSION_TTL_HOURS` | `168` | Session lifetime |
| `BOOTSTRAP_SECRET` | *(empty)* | Enables the one-time admin bootstrap endpoint |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | *(empty)* | Seed an admin at startup |
| `WITHDRAWALS_ENABLED` | `false` | Withdrawal requests (still needs a payout provider) |
| `MIN_WITHDRAWAL_CENTS` | `500` | Minimum withdrawal |
| `DAILY_EARNING_CAP_CENTS` | `500` | Per-user daily earning cap |
| `MAX_LOGIN_ATTEMPTS`, `LOGIN_WINDOW_MINUTES` | `8`, `15` | Login rate limit |
| `DUPLICATE_SIGNUP_THRESHOLD`, `DUPLICATE_SIGNUP_WINDOW_HOURS` | `3`, `24` | Multi-account detection |
| `PROVIDER_ADS_SECRET`, `PROVIDER_SURVEYS_SECRET`, `PROVIDER_OFFERS_SECRET` | *(empty)* | Enable a provider callback |

## Deployment status

GitHub Pages is static-only, so the deployed staging URL serves the **web client** with a
read-only snapshot of this server (`docs/preview/snapshot.json`, generated by
`node scripts/make-preview.js`) and a permanent banner saying so. A live staging environment needs
a host that can run the API (any Node 22 host, or an edge runtime with D1). See
`docs/SECURITY.md` for the full list of what is and is not implemented.

## Documentation

- `docs/SCHEMA.md` — database schema and invariants
- `docs/SECURITY.md` — controls, threat model, known limitations
- `docs/API.md` — endpoint reference
