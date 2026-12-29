import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { POLICY_DOCS } from '../src/content/policies.js';
import { readFileSync } from 'node:fs';

describe('terms and policies: versions, consent, publication', () => {
  let ctx; let user; let admin;

  before(async () => {
    ctx = await makeApp({});
    admin = await ctx.makeAdmin();
    const reg = await ctx.register('consent@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
  });

  it('publishes every document in both languages at the same version', async () => {
    const en = await ctx.request('/api/policies?lang=en');
    const ar = await ctx.request('/api/policies?lang=ar');
    assert.equal(en.status, 200);
    assert.equal(en.body.documents.length, 6);
    assert.deepEqual(en.body.documents.map((d) => d.key), ar.body.documents.map((d) => d.key));
    assert.deepEqual(en.body.documents.map((d) => d.version), ar.body.documents.map((d) => d.version));
    assert.match(ar.body.documents[0].title, /[\u0600-\u06FF]/);
  });

  it('serves a document with its sections in both languages', async () => {
    const en = await ctx.request('/api/policies/terms?lang=en');
    const ar = await ctx.request('/api/policies/terms?lang=ar');
    assert.equal(en.status, 200);
    assert.ok(en.body.document.sections.length >= 10);
    assert.equal(en.body.document.version, ar.body.document.version);
    assert.match(ar.body.document.sections[0].heading, /[\u0600-\u06FF]/);
  });

  it('never invents company details: the placeholder is visible', async () => {
    const en = await ctx.request('/api/policies/terms?lang=en');
    const text = en.body.document.sections.flatMap((s) => [s.heading, ...s.paragraphs]).join(' ');
    assert.match(text, /OWNER TO PROVIDE/);
    assert.match(text, /REQUIRES LEGAL REVIEW/);
    assert.equal(/\b(LLC|Ltd\.?|S\.A\.E\.?)\b/.test(text), false);
  });

  it('refuses a sign-up without accepting the terms and privacy policy', async () => {
    const res = await ctx.request('/api/auth/register', {
      method: 'POST',
      body: { email: 'noconsent@test.local', password: 'TestPassword123', displayName: 'No Consent' },
    });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.error.details.missing, ['terms', 'privacy']);
    const row = await ctx.db.get('SELECT id FROM users WHERE email = ?', ['noconsent@test.local']);
    assert.equal(row, undefined);
  });

  it('records the accepted version with the request details', async () => {
    const rows = await ctx.db.all(
      'SELECT doc_key, version, ip, user_agent FROM policy_acceptances WHERE user_id = ? ORDER BY doc_key',
      [user.id],
    );
    assert.deepEqual(rows.map((r) => r.doc_key), ['privacy', 'terms']);
    assert.ok(rows.every((r) => r.version === 1));
  });

  it('reports consent status for the signed-in user', async () => {
    const res = await ctx.request('/api/policies/status', { token: user.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.needsAcceptance, []);
    assert.ok(res.body.required.every((r) => r.accepted));
  });

  it('makes acceptance append-only in the database', async () => {
    await assert.rejects(
      () => ctx.db.run('UPDATE policy_acceptances SET version = 99 WHERE user_id = ?', [user.id]),
      /append-only/,
    );
    await assert.rejects(
      () => ctx.db.run('DELETE FROM policy_acceptances WHERE user_id = ?', [user.id]),
      /append-only/,
    );
  });

  it('requires a new acceptance when a new version is published', async () => {
    const forbidden = await ctx.request('/api/admin/policies', {
      method: 'POST', token: user.token,
      body: { key: 'terms', lang: 'en', title: 'Terms of Service', body: 'new text' },
    });
    assert.equal(forbidden.status, 403);

    const published = await ctx.request('/api/admin/policies', {
      method: 'POST', token: admin.token,
      body: { key: 'terms', lang: 'en', title: 'Terms of Service', body: 'Section\nUpdated text.', summary: 'v2' },
    });
    assert.equal(published.status, 201);
    assert.equal(published.body.version, 2);

    const status = await ctx.request('/api/policies/status', { token: user.token });
    assert.deepEqual(status.body.needsAcceptance, ['terms']);
  });

  it('clears the requirement once the new version is accepted', async () => {
    const res = await ctx.request('/api/policies/accept', {
      method: 'POST', token: user.token, body: { keys: ['terms'] },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.recorded[0].version, 2);
    assert.deepEqual(res.body.status.needsAcceptance, []);
  });

  it('keeps the previous acceptance in the record', async () => {
    const rows = await ctx.db.all(
      'SELECT version FROM policy_acceptances WHERE user_id = ? AND doc_key = ? ORDER BY version',
      [user.id, 'terms'],
    );
    assert.deepEqual(rows.map((r) => Number(r.version)), [1, 2]);
  });

  it('lets an admin read the acceptance report and the review list', async () => {
    const report = await ctx.request('/api/admin/policies/acceptances?key=terms', { token: admin.token });
    assert.equal(report.status, 200);
    assert.ok(report.body.acceptances.length >= 2);
    assert.ok(report.body.acceptances.every((a) => a.docKey === 'terms'));

    const versions = await ctx.request('/api/admin/policies', { token: admin.token });
    assert.ok(versions.body.versions.some((v) => v.key === 'terms' && v.version === 2));
    assert.ok(versions.body.reviewItems.length >= 4);
    assert.ok(versions.body.reviewItems.every((i) => i.note.length > 10));
  });

  it('rejects an unknown document key', async () => {
    const res = await ctx.request('/api/policies/nonsense');
    assert.equal(res.status, 404);
  });

  it('uses calendar dates for effective dates, never a time', () => {
    for (const doc of POLICY_DOCS) {
      assert.match(doc.effectiveAt, /^\d{4}-\d{2}-\d{2}$/, `${doc.key} effectiveAt must be a date`);
    }
    const app = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
    assert.match(app, /function dateOnly\(/);
    assert.match(app, /policies\.effective', \{ date: dateOnly\(doc\.effectiveAt\) \}/);
  });
});
