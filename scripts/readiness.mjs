#!/usr/bin/env node
// Readiness, counted rather than asserted.
//
// Two different questions, two different numbers:
//
//   engineering readiness  is the code written and tested, on staging?
//   launch readiness       is everything a real user needs actually switched on?
//
// A platform can be 100% engineered and still not be launchable, because a key,
// a domain, a provider approval or an owner decision is missing. Mixing the two
// into one percentage is what makes a readiness number untrustworthy, so this
// script never produces one.
//
// Every item carries its evidence. `done` needs a proof someone can open;
// `partial` counts half; anything else counts zero.
//
// Usage: node scripts/readiness.mjs [--json] [--markdown]

const ITEMS = [
  { id: 'auth', title: 'Registration, sign-in, sessions, logout', eng: 'done',
    evidence: 'test/auth.test.js, test/csrf.test.js; E2E step "registration" and "the session is dead after logout"', ops: 'done', opsNote: 'live on staging' },
  { id: 'password-reset', title: 'Password reset', eng: 'done',
    evidence: 'test/email-plumbing.test.js (link from the mail resets the password)', ops: 'blocked-owner', opsNote: 'needs an email provider key' },
  { id: 'email-verify', title: 'Email verification', eng: 'done',
    evidence: 'test/email-plumbing.test.js, test/email-templates.test.js (both languages)', ops: 'blocked-owner', opsNote: 'needs an email provider key' },
  { id: 'tasks', title: 'Task list and claim rules', eng: 'done',
    evidence: 'test/phase16.test.js, scripts/load-write.mjs (40 concurrent claims)', ops: 'done', opsNote: 'server-verified tasks claimable; provider tasks correctly not' },
  { id: 'providers', title: 'Reward provider adapters', eng: 'done',
    evidence: 'test/providers-adapters.test.js, test/moonetix.test.js, test/bitlabs.test.js, test/offerwallgg.test.js', ops: 'blocked-owner', opsNote: 'no provider is activated and no traffic is sent' },
  { id: 'postbacks', title: 'Signed postbacks, idempotency, reversals', eng: 'done',
    evidence: 'scripts/load-write.mjs (50 duplicate postbacks → one credit), per-provider reversal tests', ops: 'blocked-external', opsNote: 'needs a live provider to receive real callbacks' },
  { id: 'ledger', title: 'Ledger and balance integrity', eng: 'done',
    evidence: 'test/ledger.test.js, test/balances.test.js; staging money tables unchanged across every load run', ops: 'done', opsNote: 'ledger is the source of truth and is append-only' },
  { id: 'withdrawals', title: 'Withdrawal cycle', eng: 'done',
    evidence: 'test/admin-withdrawals.test.js, test/minimum-display.test.js, test/maturity.test.js', ops: 'blocked-owner', opsNote: 'WITHDRAWALS_ENABLED=false by his instruction' },
  { id: 'methods', title: 'Six payout methods, state machine and validation', eng: 'done',
    evidence: 'test/network-guards.test.js; docs/WITHDRAWAL-METHODS-VERIFICATION.md', ops: 'blocked-owner', opsNote: 'six real minimum transfers are his money and his decision' },
  { id: 'money-rules', title: 'Fees, minimum, hold and payout schedule', eng: 'done',
    evidence: 'test/fees-fx.test.js, test/payout-schedule.test.js, test/policy-rules.test.js', ops: 'done', opsNote: 'rules set by him; nothing changed' },
  { id: 'admin', title: 'Admin panel and role capabilities', eng: 'done',
    evidence: 'test/admin-authorization-matrix.test.js (51 routes), test/admin-roles.test.js', ops: 'done', opsNote: 'live on the admin site' },
  { id: 'mfa', title: 'Admin MFA and recovery', eng: 'done',
    evidence: 'test/mfa-enrolment.test.js (8 tests); docs/MFA-ENROLMENT.md', ops: 'not-started', opsNote: 'no admin has enrolled; needs each person and their phone' },
  { id: 'support', title: 'Support tickets and replies', eng: 'done',
    evidence: 'test/admin-support.test.js, test/email-plumbing.test.js', ops: 'done', opsNote: 'in-app thread works; the email copy waits on a key' },
  { id: 'notifications', title: 'In-app notifications', eng: 'done',
    evidence: 'test/phase16.test.js, E2E step "notifications read"', ops: 'done', opsNote: 'live' },
  { id: 'policies', title: 'Policies, versions and acceptance', eng: 'done',
    evidence: 'test/policies.test.js, test/policy-versions.test.js', ops: 'blocked-owner', opsNote: 'the Nova wording needs his approval before any version bump' },
  { id: 'content', title: 'Bilingual content pages', eng: 'done',
    evidence: 'test/content-pages.test.js, test/i18n.test.js, test/unit-wording.test.js', ops: 'done', opsNote: 'nine pages in both languages, linked from home and footer' },
  { id: 'security', title: 'Security hardening and authorization', eng: 'done',
    evidence: 'test/admin-authorization-matrix.test.js, test/csrf.test.js, test/edge-guard.test.js, test/network-guards.test.js', ops: 'blocked-external', opsNote: 'a WAF rule needs a Cloudflare zone, which needs the domain' },
  { id: 'backups', title: 'Backups and a restore drill', eng: 'done',
    evidence: 'scripts/backup.mjs, scripts/backup-restore.mjs, .github/workflows/restore-drill.yml', ops: 'done', opsNote: 'drill restored to a scratch database and verified' },
  { id: 'health', title: 'Health endpoint and monitoring', eng: 'done',
    evidence: 'test/account-export.test.js (health), live 200 on staging', ops: 'not-started', opsNote: 'no external uptime monitor is configured yet' },
  { id: 'load', title: 'Load and concurrency evidence', eng: 'done',
    evidence: 'scripts/load-test.mjs (staging, 478 requests), scripts/load-write.mjs (write invariants)', ops: 'done', opsNote: 'repeated on staging with money tables unchanged' },
  { id: 'e2e', title: 'End-to-end journey in CI', eng: 'done',
    evidence: 'scripts/e2e-staging.mjs (16 steps), .github/workflows/ci.yml job e2e-staging', ops: 'done', opsNote: 'runs on every push to main' },
  { id: 'privacy', title: 'Data export and retention', eng: 'done',
    evidence: 'test/account-export.test.js, test/retention.test.js; the Profile download verified in a browser', ops: 'done', opsNote: 'live' },
  { id: 'domain', title: 'Custom domain', eng: 'missing',
    evidence: 'none: the account has no zone, so no DNS, no WAF and no branded address', ops: 'blocked-owner', opsNote: 'a purchase decision; also required by Offerwall.GG' },
  { id: 'activation', title: 'Provider activation and real traffic', eng: 'done',
    evidence: 'test/providers.test.js, admin Providers panel with the four conditions', ops: 'blocked-owner', opsNote: 'placement approval, live flags and traffic are his' },
];

const score = (value) => (value === 'done' ? 1 : value === 'partial' ? 0.5 : 0);
const pct = (n, d) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

function compute() {
  const total = ITEMS.length;
  const engDone = ITEMS.filter((i) => i.eng === 'done').length;
  const engScore = ITEMS.reduce((sum, i) => sum + score(i.eng), 0);
  const launchable = ITEMS.filter((i) => i.eng === 'done' && i.ops === 'done').length;
  const opsBlocked = ITEMS.filter((i) => i.ops.startsWith('blocked')).length;
  const opsNotStarted = ITEMS.filter((i) => i.ops === 'not-started').length;

  const byOwner = ITEMS.filter((i) => i.ops === 'blocked-owner');
  const byExternal = ITEMS.filter((i) => i.ops === 'blocked-external');

  return {
    generatedAt: new Date().toISOString(),
    items: total,
    engineering: {
      done: engDone,
      partial: ITEMS.filter((i) => i.eng === 'partial').length,
      missing: ITEMS.filter((i) => i.eng !== 'done' && i.eng !== 'partial').length,
      percent: pct(engScore, total),
      method: 'done counts 1, partial counts 0.5, missing counts 0, over the item list below',
    },
    launch: {
      ready: launchable,
      percent: pct(launchable, total),
      method: 'an item counts only when its engineering is done AND its operational step is done',
      blockedOnOwner: byOwner.map((i) => ({ id: i.id, title: i.title, note: i.opsNote })),
      blockedOnExternal: byExternal.map((i) => ({ id: i.id, title: i.title, note: i.opsNote })),
      notStarted: opsNotStarted,
    },
    items: ITEMS,
  };
}

function markdown(report) {
  const lines = [
    '| # | item | engineering | operational | evidence |',
    '| --- | --- | --- | --- | --- |',
    ...report.items.map((i, n) => `| ${n + 1} | ${i.title} | ${i.eng} | ${i.ops} | ${i.evidence} |`),
    '',
    `Engineering readiness: **${report.engineering.percent}%** (${report.engineering.done}/${report.items.length} done, ${report.engineering.missing} missing)`,
    `Launch readiness: **${report.launch.percent}%** (${report.launch.ready}/${report.items.length} items both engineered and switched on)`,
    `Blocked on the owner: ${report.launch.blockedOnOwner.length} · blocked on an external party: ${report.launch.blockedOnExternal.length} · not started: ${report.launch.notStarted}`,
  ];
  return lines.join('\n');
}

const report = compute();
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else if (process.argv.includes('--markdown')) console.log(markdown(report));
else {
  console.log(`engineering readiness ${report.engineering.percent}% (${report.engineering.done}/${report.items.length})`);
  console.log(`launch readiness      ${report.launch.percent}% (${report.launch.ready}/${report.items.length})`);
  console.log(`blocked on the owner  ${report.launch.blockedOnOwner.length}: ${report.launch.blockedOnOwner.map((i) => i.id).join(', ')}`);
  console.log(`blocked externally    ${report.launch.blockedOnExternal.length}: ${report.launch.blockedOnExternal.map((i) => i.id).join(', ')}`);
  console.log(`not started           ${report.launch.notStarted}`);
}
