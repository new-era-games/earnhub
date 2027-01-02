import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { makeApp } from './helpers.js';
import { REWARDS_V2, renderDraftBody } from '../src/content/policy-drafts/rewards-v2.js';
import { POLICY_DOCS } from '../src/content/policies.js';
import { publishVersion, consentStatus, recordAcceptances, acceptanceReport } from '../src/services/policies.js';

describe('prepared rewards policy version 2', () => {
  it('the published policy is version 2 and no longer describes amounts in USD', () => {
    const rewards = POLICY_DOCS.find((d) => d.key === 'rewards');
    assert.equal(rewards.version, 2);
    assert.match(JSON.stringify(rewards.en.sections), /100 Nova = 1 USD/);
    assert.equal(/shown in USD/.test(JSON.stringify(rewards.en.sections)), false);
  });

  it('the draft module points at the published document, not a second copy', () => {
    const current = POLICY_DOCS.find((d) => d.key === 'rewards');
    assert.equal(REWARDS_V2, current);
    assert.deepEqual(
      REWARDS_V2.en.sections.map((s) => s.h),
      current.en.sections.map((s) => s.h),
    );
  });

  it('the Arabic draft is the same change, not a shorter message', () => {
    const en = renderDraftBody(REWARDS_V2, 'en');
    const ar = renderDraftBody(REWARDS_V2, 'ar');
    assert.match(en, /100 Nova = 1 USD/);
    assert.match(ar, /100 نوفا = 1 دولار/);
    assert.equal(ar.includes('كل مبلغ فى محفظتك'), true);
    assert.equal(REWARDS_V2.ar.sections.find((s) => s.h.startsWith('4.')).p.length, 2);
  });

  it('the release script passes its own checks and writes nothing by default', () => {
    const out = execFileSync('node', ['scripts/policy-release.mjs'], { encoding: 'utf8' });
    assert.equal(out.includes('FAIL'), false, out);
    assert.match(out, /nothing was written/);
  });

  it('refuses --apply without the confirmation phrase or a local database', () => {
    assert.throws(() => execFileSync('node', ['scripts/policy-release.mjs', '--apply'], { encoding: 'utf8', stdio: 'pipe' }));
    assert.throws(() => execFileSync('node', ['scripts/policy-release.mjs', '--apply', '--confirm', 'PUBLISH-REWARDS-V2'], { encoding: 'utf8', stdio: 'pipe' }));
  });

  it('the SQL a publication would run is complete and idempotent', () => {
    const out = execFileSync('node', ['scripts/policy-release.mjs', '--sql'], { encoding: 'utf8' });
    assert.equal((out.match(/INSERT INTO policy_versions/g) ?? []).length, 2, 'one row per language');
    assert.match(out, /ON CONFLICT \(doc_key, version, lang\) DO NOTHING/);
    assert.match(out, /'rewards', 2, 'en'/);
    assert.match(out, /'rewards', 2, 'ar'/);
  });
});

describe('re-acceptance when a new version is published', () => {
  const BASE = POLICY_DOCS.find((d) => d.key === 'rewards').version;
  const NEXT = BASE + 1;
  let ctx;
  let existing;
  let existingToken;

  before(async () => {
    // The switch a release would flip: the rewards document becomes required.
    // Without it, a rewards wording change is recorded but nobody is asked.
    ctx = await makeApp({ POLICIES_EXTRA_REQUIRED: 'rewards' });
    const reg = await ctx.register('policy-existing@test.local', { acceptedPolicies: ['terms', 'privacy', 'rewards'] });
    existing = reg.body.user;
    existingToken = reg.body.token;
  });

  it('by default the rewards document is not required: a version bump alone asks nobody', async () => {
    const plain = await makeApp();
    const reg = await plain.register('policy-plain@test.local');
    const status = await plain.request('/api/policies/status', { token: reg.body.token });
    assert.equal(status.body.required.some((r) => r.key === 'rewards'), false);
  });

  it('with the switch on, the rewards document is part of the required set', async () => {
    const status = await ctx.request('/api/policies/status', { token: existingToken });
    const rewards = status.body.required.find((r) => r.key === 'rewards');
    assert.ok(rewards, 'rewards is required when configured');
    assert.equal(rewards.version, BASE);
    assert.equal(rewards.accepted, true);
  });

  it('publishing the next version makes the existing acceptance stale', async () => {
    for (const lang of ['en', 'ar']) {
      await publishVersion(ctx.db, {
        key: 'rewards', lang, version: NEXT, effectiveAt: '2027-02-01',
        title: REWARDS_V2[lang].title,
        body: renderDraftBody(REWARDS_V2, lang),
        summary: REWARDS_V2[lang].summary,
      });
    }
    const status = await ctx.request('/api/policies/status', { token: existingToken });
    assert.equal(status.body.needsAcceptance.includes('rewards'), true);
    const rewards = status.body.required.find((r) => r.key === 'rewards');
    assert.equal(rewards.version, NEXT);
    assert.equal(rewards.accepted, false);
  });

  it('accepting records the version and the date, and clears the requirement', async () => {
    const accept = await ctx.request('/api/policies/accept', {
      method: 'POST', token: existingToken, body: { keys: ['rewards'] },
    });
    assert.equal(accept.status, 200);
    assert.equal(accept.body.recorded[0].version, NEXT);
    assert.equal(accept.body.status.needsAcceptance.includes('rewards'), false);

    const row = await ctx.db.get(
      "SELECT version, accepted_at, ip, user_agent FROM policy_acceptances WHERE user_id = ? AND doc_key = 'rewards' AND version = 2",
      [existing.id],
    );
    assert.equal(row.version, 2);
    assert.ok(row.accepted_at);
  });

  it('accepting the same version twice is a no-op, not a second row', async () => {
    const again = await ctx.request('/api/policies/accept', {
      method: 'POST', token: existingToken, body: { keys: ['rewards'] },
    });
    assert.equal(again.body.recorded[0].duplicate, true);
    const rows = await ctx.db.all(
      "SELECT COUNT(*) AS n FROM policy_acceptances WHERE user_id = ? AND doc_key = 'rewards' AND version = 2",
      [existing.id],
    );
    assert.equal(Number(rows[0].n), 1);
  });

  it('the version-1 acceptance is still there: history is never rewritten', async () => {
    const rows = await ctx.db.all(
      "SELECT version FROM policy_acceptances WHERE user_id = ? AND doc_key = 'rewards' ORDER BY version",
      [existing.id],
    );
    assert.deepEqual(rows.map((r) => r.version), [BASE, NEXT]);
    const report = await acceptanceReport(ctx.db, { key: 'rewards' });
    assert.ok(report.some((r) => r.version === BASE && r.email === 'policy-existing@test.local'));
    assert.ok(report.some((r) => r.version === NEXT));
  });

  it('a new user after the publication is asked for the new version, and cannot skip it', async () => {
    const refused = await ctx.register('policy-new-skip@test.local', { acceptedPolicies: ['terms', 'privacy'] });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error.details.missing.includes('rewards'), true);

    const reg = await ctx.register('policy-new@test.local', { acceptedPolicies: ['terms', 'privacy', 'rewards'] });
    assert.equal(reg.status, 201);
    const status = await ctx.request('/api/policies/status', { token: reg.body.token });
    const rewards = status.body.required.find((r) => r.key === 'rewards');
    assert.equal(rewards.version, NEXT);
    assert.equal(rewards.accepted, true);
  });

  it('an acceptance row cannot be edited afterwards', async () => {
    await assert.rejects(
      () => ctx.db.run("UPDATE policy_acceptances SET version = 99 WHERE doc_key = 'rewards' AND version = ?", [NEXT]),
      /immutable|not allowed|TRIGGER|abort/i,
    );
  });
});
