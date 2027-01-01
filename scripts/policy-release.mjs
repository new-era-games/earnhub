#!/usr/bin/env node
// Prepare — never publish — the next version of the rewards policy.
//
// Default behaviour is a dry run: it prints the plan, checks the draft text for
// the things that would make it wrong, and says how many users a publication
// would ask to re-accept. It writes nothing anywhere.
//
//   node scripts/policy-release.mjs            plan + checks
//   node scripts/policy-release.mjs --sql      the exact SQL a publication would run
//   node scripts/policy-release.mjs --apply --db /tmp/local.sqlite --confirm PUBLISH-REWARDS-V2
//
// `--apply` only ever works on a local SQLite file passed with --db: publishing to
// staging or production is an admin action through the API (policies.write, MFA),
// not something a script in a repository does.

import { readFileSync } from 'node:fs';
import { REWARDS_V2, renderDraftBody } from '../src/content/policy-drafts/rewards-v2.js';
import { POLICY_DOCS } from '../src/content/policies.js';

const args = process.argv.slice(2);
const has = (f) => args.includes(`--${f}`);
const arg = (f, d) => { const i = args.indexOf(`--${f}`); return i === -1 ? d : args[i + 1]; };

const CONFIRM_PHRASE = 'PUBLISH-REWARDS-V2';

function checks() {
  const out = [];
  const en = renderDraftBody(REWARDS_V2, 'en');
  const ar = renderDraftBody(REWARDS_V2, 'ar');
  const add = (name, ok, detail) => out.push({ name, ok, detail });

  add('both languages carry the same section count',
    REWARDS_V2.en.sections.length === REWARDS_V2.ar.sections.length,
    { en: REWARDS_V2.en.sections.length, ar: REWARDS_V2.ar.sections.length });
  add('the English text states the unit and the ratio',
    /100 Nova = 1 USD/.test(en), null);
  add('the Arabic text states the unit and the ratio',
    /100 نوفا = 1 دولار/.test(ar), null);
  add('both say storage stays in cents and nothing stored is converted',
    /no dollar balance is stored/i.test(en) && /مفيش رصيد بالدولار متخزن/.test(ar), null);
  add('no bare dollar figure is introduced', !/\$\s?\d/.test(en + ar), null);
  add('no claim that amounts are "shown in USD" survives',
    !/shown in USD/i.test(en) && !/معروض بالدولار/.test(ar), null);
  // Scoped to the section that changes: the rest of the document legitimately
  // talks about fees and minimums and is untouched.
  const section4 = (doc, lang) => doc[lang].sections.find((x) => x.h.startsWith('4.')).p.join(' ');
  add('the changed section introduces no fee, minimum or percentage',
    !/(\d+\s?%|minimum|الحد الأدنى|fee|رسوم)/i.test(section4(REWARDS_V2, 'en') + section4(REWARDS_V2, 'ar')), null);
  add('only the three named sections differ from the published version', (() => {
    const current = POLICY_DOCS.find((d) => d.key === 'rewards');
    const cur = current.en.sections.map((s) => s.h);
    const next = REWARDS_V2.en.sections.map((s) => s.h);
    const sameHeadings = cur.length === next.length && cur.every((h, i) => h === next[i]);
    const changed = current.en.sections
      .map((s, i) => (s.p.join() === REWARDS_V2.en.sections[i].p.join() ? null : s.h))
      .filter(Boolean);
    const expected = ['4.', '5.', '6.'];
    return sameHeadings && changed.length === expected.length && expected.every((prefix) => changed.some((h) => h.startsWith(prefix)));
  })(), null);
  return out;
}

function sql() {
  const esc = (v) => String(v ?? '').replace(/'/g, "''");
  const rows = [];
  for (const lang of ['en', 'ar']) {
    const body = REWARDS_V2[lang];
    rows.push(
      `INSERT INTO policy_versions (id, doc_key, version, lang, title, body, summary, effective_at, published, created_by, created_at)\n`
      + `VALUES ('pol_rewards_v2_${lang}', 'rewards', 2, '${lang}', '${esc(body.title)}', '${esc(renderDraftBody(REWARDS_V2, lang))}', '${esc(body.summary)}', '<EFFECTIVE-DATE>', 1, 'owner-approved-release', datetime('now'))\n`
      + `ON CONFLICT (doc_key, version, lang) DO NOTHING;`,
    );
  }
  return rows.join('\n\n');
}

const results = checks();
const failed = results.filter((r) => !r.ok);

console.log('Rewards policy: prepared version 2 (NOT published)');
console.log(`change: ${REWARDS_V2.change.sections.join(' + ')} — ${REWARDS_V2.change.from}  ->  ${REWARDS_V2.change.to}`);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`);

if (has('sql')) {
  console.log('\n-- SQL a publication would run (effective date filled in at release time)');
  console.log(sql());
}

if (has('apply')) {
  if (!has('confirm') || arg('confirm') !== CONFIRM_PHRASE) {
    console.error(`\nrefusing: --apply needs --confirm ${CONFIRM_PHRASE}`);
    process.exit(2);
  }
  const dbPath = arg('db', null);
  if (!dbPath) {
    console.error('\nrefusing: --apply needs --db <path to a LOCAL sqlite file>. Publishing to staging or production is an admin action, not a script.');
    process.exit(2);
  }
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  const at = arg('effective-at', new Date().toISOString().slice(0, 10));
  for (const lang of ['en', 'ar']) {
    const body = REWARDS_V2[lang];
    db.prepare(
      `INSERT OR IGNORE INTO policy_versions (id, doc_key, version, lang, title, body, summary, effective_at, published, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
    ).run(`pol_rewards_v2_${lang}`, 'rewards', 2, lang, body.title, renderDraftBody(REWARDS_V2, lang),
      body.summary, at, 'owner-approved-release', new Date().toISOString());
  }
  const affected = db.prepare(
    `SELECT COUNT(DISTINCT user_id) AS n FROM policy_acceptances WHERE doc_key = 'rewards' AND version = 1`,
  ).get();
  db.close();
  console.log(`\napplied to ${dbPath} with effective date ${at}. Users who accepted version 1 and will be asked again: ${Number(affected?.n ?? 0)}.`);
  console.log('Nothing was published to a deployment.');
}

if (failed.length) {
  console.error(`\n${failed.length} check(s) failed.`);
  process.exit(1);
}
if (!has('apply')) console.log('\nnothing was written. Publishing is an admin action with MFA, and only after approval.');
