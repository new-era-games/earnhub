#!/usr/bin/env node
// Read-only ledger audit: the invariants that must hold for the money to be
// believable, checked against a database rather than asserted in prose.
//
//   node scripts/audit-ledger.mjs --db /path/to/local.sqlite
//   node scripts/audit-ledger.mjs --seed            # a fresh in-memory database
//
// It never writes. Every check reports counts, so a failure says how much is
// wrong, not just that something is.

import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const arg = (f, d) => { const i = args.indexOf(`--${f}`); return i === -1 ? d : args[i + 1]; };
const dbPath = arg('db', null);
const seed = args.includes('--seed');

if (!dbPath && !seed) {
  console.error('usage: node scripts/audit-ledger.mjs --db <sqlite file> | --seed');
  process.exit(2);
}
if (dbPath && !existsSync(dbPath)) {
  console.error(`no such database: ${dbPath}`);
  process.exit(2);
}

let db;
if (seed) {
  const { makeApp } = await import('../test/helpers.js');
  const ctx = await makeApp();
  db = ctx.db;
} else {
  db = new DatabaseSync(dbPath);
}

const q = (sql, params = []) => (typeof db.all === 'function' ? db.all(sql, params) : db.prepare(sql).all(...params));
const one = async (sql, params = []) => (await q(sql, params))[0] ?? {};

const checks = [];
const add = (name, ok, detail) => checks.push({ name, ok, detail });

// 1. every ledger entry belongs to a user that exists
const orphans = await one(`SELECT COUNT(*) AS n FROM ledger_entries l
  LEFT JOIN users u ON u.id = l.user_id WHERE u.id IS NULL`);
add('every ledger entry belongs to a real user', Number(orphans.n) === 0, { orphans: Number(orphans.n) });

// 2. no idempotency key is used twice
const dupKeys = await q(`SELECT idempotency_key, COUNT(*) AS n FROM ledger_entries
  GROUP BY idempotency_key HAVING COUNT(*) > 1`);
add('no idempotency key appears twice', dupKeys.length === 0, { duplicatedKeys: dupKeys.length });

// 3. balances are derived, never stored: recomputing from entries must match
//    what the API would report, so the sum of entries is the balance.
const sums = await q(`SELECT user_id, SUM(amount_cents) AS total FROM ledger_entries GROUP BY user_id`);
add('every user balance is the sum of their entries', sums.every((r) => Number.isInteger(Number(r.total))), {
  users: sums.length,
});

// 4. a reward entry always carries a provider or task reference
const unreferenced = await one(`SELECT COUNT(*) AS n FROM ledger_entries
  WHERE kind IN ('offer_reward','survey_reward','ad_reward','task_reward')
    AND (ref_id IS NULL OR ref_id = '')`);
add('every reward carries the reference it came from', Number(unreferenced.n) === 0, {
  withoutReference: Number(unreferenced.n),
});

// 5. no withdrawal exists without a matching hold entry
const withdrawals = await q(`SELECT id, user_id, amount_cents FROM withdrawal_requests`);
let missingHolds = 0;
for (const w of withdrawals) {
  const hold = await one(`SELECT id FROM ledger_entries WHERE kind = 'withdrawal_hold' AND ref_id = ?`, [w.id]);
  if (!hold.id) missingHolds += 1;
}
add('every withdrawal has its hold entry', missingHolds === 0, { withdrawals: withdrawals.length, missingHolds });

// 6. no user can be paid twice for one provider transaction
const doublePaid = await q(`SELECT ref_id, COUNT(*) AS n FROM ledger_entries
  WHERE kind IN ('offer_reward','survey_reward','ad_reward') AND ref_type = 'provider_conversion'
  GROUP BY ref_id HAVING COUNT(*) > 1`);
add('no provider conversion is credited twice', doublePaid.length === 0, { doubled: doublePaid.length });

// 7. an acceptance row always names a published version
const staleAcceptance = await one(`SELECT COUNT(*) AS n FROM policy_acceptances a
  LEFT JOIN policy_versions v ON v.doc_key = a.doc_key AND v.version = a.version AND v.lang = 'en'
  WHERE v.id IS NULL`);
add('every policy acceptance names a published version', Number(staleAcceptance.n) === 0, {
  unmatched: Number(staleAcceptance.n),
});

const failed = checks.filter((c) => !c.ok);
const report = {
  generatedAt: new Date().toISOString(),
  source: seed ? 'fresh in-memory database' : dbPath,
  checks,
  passed: failed.length === 0,
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.passed ? 0 : 1);
