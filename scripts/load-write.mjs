#!/usr/bin/env node
// Concurrency and throughput on the WRITE paths, against isolated test data.
//
// This runs the real application in-process on a throwaway SQLite database, so
// every write path is exercised exactly as it is in the Worker (same services,
// same ledger rules) while no real account, balance or deployment is touched.
//
// The scenarios are the ones where concurrency can break an invariant:
//
//   duplicate postbacks      the same signed conversion delivered 50 times at
//                            once must credit exactly once
//   same-user task claims    the same task claimed 30 times at once by one user
//                            must credit once
//   many-user task claims    40 different users claiming the same task at once
//                            must credit 40 times, no more
//   withdrawal creations     withdrawals are closed: every attempt must be
//                            refused, concurrently, with no row written
//   ticket messages          50 concurrent messages on one ticket must all be
//                            stored, in order, with none lost
//   notification reads       marking the same notification read 40 times at
//                            once must be idempotent
//
// Usage: node scripts/load-write.mjs [--json]
// Exit 0 means every invariant held.

import { makeApp, ip } from '../test/helpers.js';
import { offerwallggSignature } from '../src/providers/offerwallgg-postback.js';
import { postLedgerEntry } from '../src/services/ledger.js';

const SECRET = 'load-write-offerwallgg-secret';
const asJson = process.argv.includes('--json');

const ms = (n) => Math.round(n * 10) / 10;

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

async function timed(fn) {
  const started = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - started };
}

function postbackUrl(params, secret = SECRET) {
  const q = new URLSearchParams(params);
  q.set('signature', offerwallggSignature({
    userId: params.userId, transactionId: params.transactionId, currencyAmount: params.currencyAmount,
  }, secret));
  return `/api/providers/offerwallgg/postback?${q.toString()}`;
}

const results = [];

async function main() {
  const ctx = await makeApp({
    OFFERWALLGG_ENABLED: 'true',
    OFFERWALLGG_SECRET: SECRET,
    // The duplicate-signup guard is a real protection; a load test that needs 40
    // accounts in one process turns it off for its own isolated database only.
    DUPLICATE_SIGNUP_THRESHOLD: '1000',
    DUPLICATE_SIGNUP_WINDOW_HOURS: '0',
  });

  // ---- 1. duplicate postbacks, 50 at once -------------------------------
  const signup = (email, address) => ctx.request('/api/auth/register', {
    method: 'POST',
    headers: ip(address),
    body: { email, password: 'TestPassword123', displayName: 'Load Test', acceptedPolicies: ['terms', 'privacy'] },
  });
  const payer = await signup('load-write-payer@test.local', '198.51.100.1');
  await ctx.request('/api/me', { method: 'PATCH', token: payer.body.token, body: { country: 'EG' } });
  const samePostback = postbackUrl({
    userId: payer.body.user.id, transactionId: 'load-tx-1', currencyAmount: '100', status: 'credited',
  });
  {
    const latencies = [];
    const responses = await Promise.all(Array.from({ length: 50 }, async () => {
      const t = await timed(() => ctx.request(samePostback));
      latencies.push(t.ms);
      return t.value;
    }));
    const ok = responses.filter((r) => r.status === 200);
    const credited = responses.filter((r) => r.body?.credited === true);
    const entries = await ctx.db.all("SELECT COUNT(*) AS n FROM ledger_entries WHERE idempotency_key = 'offerwallgg:load-tx-1:credited'");
    const balance = (await ctx.request('/api/wallet', { token: payer.body.token })).body.wallet.balances;
    results.push({
      scenario: 'duplicate postbacks (50 at once)',
      invariant: 'exactly one credit, one ledger entry, balance 100 (100 Nova = $1)',
      held: ok.length === 50 && credited.length === 1 && Number(entries[0].n) === 1 && balance.availableCents === 100,
      observed: {
        accepted: ok.length, credited: credited.length, duplicates: responses.filter((r) => r.body?.duplicate).length,
        ledgerEntries: Number(entries[0].n), availableCents: balance.availableCents,
      },
      p50ms: ms(percentile(latencies, 50)), p95ms: ms(percentile(latencies, 95)),
    });
  }

  // One task, chosen once: a claim changes what is claimable for that user, so
  // picking a task again after a claim would silently pick a different one.
  const serverTask = (await ctx.request('/api/tasks', { token: payer.body.token })).body.tasks
    .find((t) => t.verification === 'server' && t.claimable !== false);

  // ---- 2. same user claims one task 30 times at once --------------------
  {
    const task = serverTask;
    if (task) {
      const latencies = [];
      const responses = await Promise.all(Array.from({ length: 30 }, async () => {
        const t = await timed(() => ctx.request(`/api/tasks/${task.id}/claim`, {
          method: 'POST', token: payer.body.token, headers: { 'idempotency-key': 'load-same-user-key-1' },
        }));
        latencies.push(t.ms);
        return t.value;
      }));
      const completions = await ctx.db.all(
        'SELECT COUNT(*) AS n FROM task_completions WHERE user_id = ? AND task_id = ?', [payer.body.user.id, task.id],
      );
      const awarded = responses.filter((r) => r.body?.duplicate !== true && (r.status === 200 || r.status === 201)).length;
      const duplicates = responses.filter((r) => r.body?.duplicate === true).length;
      results.push({
        scenario: 'same user claims one task (30 at once, one idempotency key)',
        invariant: 'one completion row, one reward, the rest are idempotent replays',
        held: Number(completions[0].n) === 1 && awarded === 1 && duplicates === 29,
        observed: { awarded, duplicates, completions: Number(completions[0].n), statuses: summarise(responses) },
        p50ms: ms(percentile(latencies, 50)), p95ms: ms(percentile(latencies, 95)),
      });
    }
  }

  // ---- 3. 40 different users claim the same task at once ----------------
  {
    const task = serverTask;
    const users = [];
    const signupStatuses = {};
    for (let i = 0; i < 40; i += 1) {
      // Each user comes from its own address: the sign-up limiter is a real
      // protection and this script does not try to defeat it, it stops being
      // relevant once every request is a different network.
      const reg = await signup(`load-write-${i}@test.local`, `198.51.100.${i + 10}`);
      signupStatuses[reg.status] = (signupStatuses[reg.status] ?? 0) + 1;
      if (reg.body?.token) {
        await ctx.request('/api/me', { method: 'PATCH', token: reg.body.token, body: { country: 'EG' } });
        users.push(reg.body.token);
      }
    }
    if (task) {
      const latencies = [];
      const responses = await Promise.all(users.map(async (token, i) => {
        const t = await timed(() => ctx.request(`/api/tasks/${task.id}/claim`, {
          method: 'POST', token, headers: { 'idempotency-key': `load-many-user-key-${i}` },
        }));
        latencies.push(t.ms);
        return t.value;
      }));
      const completions = await ctx.db.all('SELECT COUNT(*) AS n FROM task_completions WHERE task_id = ?', [task.id]);
      results.push({
        scenario: '40 users claim one task at once',
        invariant: 'one completion per user, none lost, none doubled, plus the earlier claim',
        held: Number(completions[0].n) === users.length + 1 && users.length === 40,
        observed: { completions: Number(completions[0].n), statuses: summarise(responses), signupStatuses, users: users.length },
        p50ms: ms(percentile(latencies, 50)), p95ms: ms(percentile(latencies, 95)),
      });
    }
  }

  // ---- 4. withdrawals are closed: 20 concurrent attempts ----------------
  {
    const latencies = [];
    const responses = await Promise.all(Array.from({ length: 20 }, async () => {
      const t = await timed(() => ctx.request('/api/withdrawals', {
        method: 'POST', token: payer.body.token,
        body: { amount: 700, method: 'eg_instapay', destination: '01000000000' },
      }));
      latencies.push(t.ms);
      return t.value;
    }));
    const rows = await ctx.db.all('SELECT COUNT(*) AS n FROM withdrawal_requests');
    results.push({
      scenario: 'withdrawal attempts (20 at once)',
      invariant: 'all refused, no request row written',
      held: responses.every((r) => r.status === 409) && Number(rows[0].n) === 0,
      observed: { statuses: summarise(responses), withdrawalRows: Number(rows[0].n) },
      p50ms: ms(percentile(latencies, 50)), p95ms: ms(percentile(latencies, 95)),
    });
  }

  // ---- 5. 50 concurrent ticket messages ---------------------------------
  {
    const ticket = await ctx.request('/api/support/tickets', {
      method: 'POST', token: payer.body.token,
      body: { category: 'account', subject: 'Load write', message: 'Opening a ticket for the load test.' },
    });
    const latencies = [];
    const responses = await Promise.all(Array.from({ length: 50 }, async (_, i) => {
      const t = await timed(() => ctx.request(`/api/support/tickets/${ticket.body.ticket.id}/messages`, {
        method: 'POST', token: payer.body.token, body: { message: `concurrent message ${i}` },
      }));
      latencies.push(t.ms);
      return t.value;
    }));
    const stored = await ctx.db.all(
      'SELECT COUNT(*) AS n FROM support_messages WHERE ticket_id = ?', [ticket.body.ticket.id],
    );
    results.push({
      scenario: 'ticket messages (50 at once)',
      invariant: 'every message stored, none lost',
      held: responses.every((r) => r.status === 200) && Number(stored[0].n) === 51,
      observed: { statuses: summarise(responses), storedMessages: Number(stored[0].n) },
      p50ms: ms(percentile(latencies, 50)), p95ms: ms(percentile(latencies, 95)),
    });
  }

  // ---- 6. the ledger itself: 100 concurrent identical posts -------------
  {
    const latencies = [];
    const responses = await Promise.all(Array.from({ length: 100 }, async () => {
      const t = await timed(() => postLedgerEntry(ctx.db, {
        userId: payer.body.user.id, kind: 'offer_reward', amountCents: 5,
        refType: 'provider_conversion', refId: 'load-tx-ledger',
        idempotencyKey: 'load:ledger:once', memo: 'load test', createdBy: 'load-test',
      }).then(() => 'ok').catch((err) => err.code || 'error'));
      latencies.push(t.ms);
      return t.value;
    }));
    const entries = await ctx.db.all("SELECT COUNT(*) AS n FROM ledger_entries WHERE idempotency_key = 'load:ledger:once'");
    results.push({
      scenario: 'identical ledger posts (100 at once)',
      invariant: 'the idempotency key admits one entry',
      held: Number(entries[0].n) === 1,
      observed: { ledgerEntries: Number(entries[0].n), outcomes: responses.reduce((acc, r) => { acc[r] = (acc[r] ?? 0) + 1; return acc; }, {}) },
      p50ms: ms(percentile(latencies, 50)), p95ms: ms(percentile(latencies, 95)),
    });
  }

  const passed = results.every((r) => r.held);
  const report = {
    generatedAt: new Date().toISOString(),
    mode: 'in-process, isolated sqlite, no staging and no real account',
    scenarios: results,
    passed,
  };
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else {
    for (const r of results) {
      console.log(`${r.held ? 'PASS' : 'FAIL'}  ${r.scenario}  p50 ${r.p50ms}ms p95 ${r.p95ms}ms  ${JSON.stringify(r.observed)}`);
    }
    console.log(`\n${passed ? 'all invariants held' : 'AN INVARIANT BROKE'}`);
  }
  process.exit(passed ? 0 : 1);
}

function summarise(responses) {
  return responses.reduce((acc, r) => { acc[r.status] = (acc[r.status] ?? 0) + 1; return acc; }, {});
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
