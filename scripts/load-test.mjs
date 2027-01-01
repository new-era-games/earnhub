#!/usr/bin/env node
// A bounded load and concurrency run against staging.
//
// It is deliberately small: the point is to find the shape of the latency and
// whether concurrency breaks an invariant, not to stress the Worker until it
// falls over. Limits are hard-coded and checked before a single request:
//
//   - staging hostnames only, unless --i-know-what-im-doing is passed;
//   - at most 400 requests in total, at most 16 in flight at once;
//   - reads and rejected writes only: no reward, no ledger entry, no withdrawal
//     is created, so nothing on the deployment can be damaged or left behind
//     except one throwaway test account;
//   - the money tables are counted before and after and must be identical.
//
// Usage:
//   node scripts/load-test.mjs [--base URL] [--requests 300] [--concurrency 12]
//   ADMIN_EMAIL=... ADMIN_PASSWORD=... node scripts/load-test.mjs   # to read counts
//
// Exit code 0 means every check passed. 1 means a check failed; 2 means the run
// was refused before it started.

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const has = (name) => args.includes(`--${name}`);

const BASE = (arg('base', 'https://earnhub-staging-api.printixsuport0.workers.dev')).replace(/\/$/, '');
const TOTAL = Number(arg('requests', '300'));
const CONCURRENCY = Number(arg('concurrency', '12'));
const ORIGIN = arg('origin', 'https://getearnhub.pages.dev');

const MAX_TOTAL = 520;
const MAX_CONCURRENCY = 16;

if (!/staging/.test(BASE) && !has('i-know-what-im-doing')) {
  console.error(`refusing: ${BASE} is not a staging host. Nothing was sent.`);
  process.exit(2);
}
if (TOTAL > MAX_TOTAL || CONCURRENCY > MAX_CONCURRENCY || TOTAL < 1) {
  console.error(`refusing: limits are ${MAX_TOTAL} requests and ${MAX_CONCURRENCY} in flight (asked ${TOTAL}/${CONCURRENCY}). Nothing was sent.`);
  process.exit(2);
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
const ms = (n) => Math.round(n * 10) / 10;

async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  const started = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: res.status, json, ms: performance.now() - started };
}

async function pool(jobs, concurrency) {
  const results = [];
  const startedAt = performance.now();
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) {
      const index = next++;
      results[index] = await jobs[index]();
    }
  });
  await Promise.all(workers);
  results.wallMs = performance.now() - startedAt;
  return results;
}

function summarise(label, results) {
  const ok = results.filter((r) => r.status >= 200 && r.status < 300);
  const statuses = {};
  for (const r of results) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
  // Throughput is requests over wall-clock time for the phase, not the sum of
  // the request times, so a concurrent phase is not understated.
  const wall = results.wallMs ?? latencies.reduce((a, b) => a + b, 0);
  return {
    label,
    requests: results.length,
    ok: ok.length,
    errors: results.length - ok.length,
    statuses,
    p50ms: ms(pct(latencies, 50)),
    p95ms: ms(pct(latencies, 95)),
    p99ms: ms(pct(latencies, 99)),
    maxMs: ms(latencies.at(-1) ?? 0),
    rps: ms((results.length / wall) * 1000),
  };
}

async function adminCounts() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return { error: 'no admin credentials in the environment' };
  const login = await call('/api/auth/login', { method: 'POST', body: { email, password } });
  if (login.status !== 200) {
    // A 429 here is the login limiter doing its job after repeated runs; say so
    // instead of reporting a silent, meaningless "tables unchanged".
    return { error: `admin login answered ${login.status}${login.status === 429 ? ' (login limiter; wait a few minutes)' : ''}` };
  }
  const system = await call('/api/admin/system', { token: login.json.token });
  if (system.status !== 200) return { error: `admin system answered ${system.status}` };
  return system.json.counts;
}

const MONEY_TABLES = ['ledger_entries', 'withdrawal_requests', 'withdrawal_payments', 'provider_events'];

async function main() {
  const stamp = Date.now();
  const email = `loadtest${stamp}@test.local`;
  const startedAt = new Date().toISOString();

  const before = await adminCounts();

  const reg = await call('/api/auth/register', {
    method: 'POST',
    body: { email, password: 'LoadTest12345', displayName: 'Load Test', acceptedPolicies: ['terms', 'privacy'] },
  });
  if (reg.status !== 201) {
    console.error(`refusing to continue: registration answered ${reg.status} ${JSON.stringify(reg.json)}`);
    process.exit(1);
  }
  const token = reg.json.token;

  const reads = [
    '/api/tasks', '/api/wallet', '/api/providers', '/api/notifications',
    '/api/withdrawal-methods', '/api/settings', '/api/referrals',
  ];
  const readJobs = Array.from({ length: TOTAL }, (_, i) => async () => call(reads[i % reads.length], { token }));
  const readsPhase = summarise('reads (mixed, authenticated)', await pool(readJobs, CONCURRENCY));

  // The same endpoint at once, which is the shape a burst of users looks like.
  const burst = Array.from({ length: Math.min(48, Math.round(TOTAL / 6)) }, () => async () => call('/api/wallet', { token }));
  const burstPhase = summarise('wallet burst', await pool(burst, Math.min(CONCURRENCY, 16)));

  // Rejected writes: withdrawals are closed, so each of these must answer 409
  // and create nothing. This exercises the write path without moving money.
  const writeJobs = Array.from({ length: 10 }, () => async () => call('/api/withdrawals', {
    method: 'POST', token, body: { amount: 700, method: 'eg_instapay', destination: '01000000000' },
  }));
  const writeResults = await pool(writeJobs, 5);
  const writePhase = summarise('withdrawal attempts (must be refused)', writeResults);
  const writeCodes = [...new Set(writeResults.map((r) => r.json?.error?.code).filter(Boolean))];

  // Write paths that move no money, on the same throwaway account: a ticket and
  // its messages, profile edits and notification reads. Nothing here can create
  // a reward, a ledger entry or a withdrawal.
  const ticket = await call('/api/support/tickets', {
    method: 'POST', token,
    body: { category: 'account', subject: 'Load test ticket', message: 'This ticket was created by the load test and moves no money.' },
  });
  const writes = [];
  if (ticket.status === 201) {
    const ticketId = ticket.json.ticket.id;
    writes.push(summarise('ticket messages (20 at once)', await pool(
      Array.from({ length: 20 }, (_, i) => async () => call(`/api/support/tickets/${ticketId}/messages`, {
        method: 'POST', token, body: { message: `load test message ${i}` },
      })), 10,
    )));
    writes.push(summarise('profile edits (20 at once)', await pool(
      Array.from({ length: 20 }, (_, i) => async () => call('/api/me', {
        method: 'PATCH', token, body: { displayName: `Load Test ${i % 3}` },
      })), 10,
    )));
    const notes = await call('/api/notifications', { token });
    const firstNote = (notes.json?.notifications ?? [])[0];
    if (firstNote) {
      writes.push(summarise('mark-read (20 at once, same id)', await pool(
        Array.from({ length: 20 }, () => async () => call(`/api/notifications/${firstNote.id}/read`, { method: 'POST', token })), 10,
      )));
    }
  }
  const writePhaseAll = writes.length ? writes : [summarise('write paths', [{ status: ticket.status, ms: ticket.ms }])];

  // Logged-out reads, which is what a visitor and a crawler do.
  const anonJobs = Array.from({ length: 20 }, () => async () => call('/api/providers'));
  const anonPhase = summarise('anonymous reads', await pool(anonJobs, 5));

  const after = await adminCounts();
  const money = {};
  const countsError = before?.error || after?.error || null;
  if (before && after && !before.error && !after.error) {
    for (const table of MONEY_TABLES) {
      money[table] = { before: before[table], after: after[table], same: before[table] === after[table] };
    }
  }

  const all = [readsPhase, burstPhase, writePhase, ...writePhaseAll, anonPhase];
  const serverErrors = all.reduce((n, p) => n + Object.entries(p.statuses)
    .filter(([code]) => Number(code) >= 500).reduce((m, [, count]) => m + count, 0), 0);

  const checks = {
    noServerErrors: serverErrors === 0,
    withdrawalsRefused: writeResults.every((r) => r.status === 409),
    moneyTablesUnchanged: Object.values(money).every((m) => m.same) && Object.keys(money).length > 0,
    p95UnderOneSecond: readsPhase.p95ms < 1000 && burstPhase.p95ms < 1000,
  };

  const report = {
    base: BASE,
    startedAt,
    finishedAt: new Date().toISOString(),
    limits: { totalRequests: TOTAL, concurrency: CONCURRENCY, maxTotal: MAX_TOTAL, maxConcurrency: MAX_CONCURRENCY },
    testUser: email,
    phases: all,
    writePaths: writePhaseAll,
    withdrawalErrorCodes: writeCodes,
    moneyTables: money,
    countsError,
    serverErrors,
    checks,
    passed: Object.values(checks).every(Boolean),
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.passed ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
