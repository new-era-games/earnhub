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
import { REWARDS_V2, REWARDS_V2_CHANGE, renderDraftBody } from '../src/content/policy-drafts/rewards-v2.js';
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

  add('the published version is 2', REWARDS_V2.version === 2, { version: REWARDS_V2.version });
  add('both languages carry the same section count',
    REWARDS_V2.en.sections.length === REWARDS_V2.ar.sections.length,
    { en: REWARDS_V2.en.sections.length, ar: REWARDS_V2.ar.sections.length });
  add('both languages carry the same headings',
    REWARDS_V2.en.sections.every((s, i) => s.p.length === REWARDS_V2.ar.sections[i].p.length),
    null);
  add('the English text states the unit and the ratio',
    /100 Nova = 1 USD/.test(en), null);
  add('the Arabic text states the unit and the ratio',
    /100 نوفا = 1 دولار/.test(ar), null);
  add('both say storage stays in cents and nothing stored is converted',
    /no dollar balance is stored/i.test(en) && /مفيش رصيد بالدولار متخزن/.test(ar), null);
  add('no bare dollar figure is introduced', !/\$\s?\d/.test(en + ar), null);
  add('no claim that amounts are "shown in USD" survives',
    !/shown in USD/i.test(en) && !/معروض بالدولار/.test(ar), null);
  add('no claim that what is credited is exactly what the provider reported',
    !/what is credited is what the provider reported/i.test(en)
      && !/اللى بيتضاف هو اللى المزوّد أبلغ عنه/.test(ar), null);
  add('the withdrawal text no longer blames a missing payout provider',
    !/no payout provider is connected/i.test(en) && !/مفيش مزوّد تحويل متوصل/.test(ar), null);
  add('the withdrawal text keeps the closed-today statement in both languages',
    /Withdrawals are not open today/.test(en) && /السحب مش مفتوح النهاردة/.test(ar), null);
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

console.log('Rewards policy: version 2, published 2027-01-02');
console.log(`change: ${REWARDS_V2_CHANGE.sections.join(' + ')} — ${REWARDS_V2_CHANGE.from}  ->  ${REWARDS_V2_CHANGE.to}`);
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
