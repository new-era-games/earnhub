import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { refreshFxRate, getPlatformSettings, fxRefreshDue, fetchEgpRate, updatePlatformSettings, FX_SOURCES } from '../src/services/platform-settings.js';
import { runScheduledSweep } from '../src/services/cron.js';

const okFetch = (rate) => async (url) => ({
  ok: true,
  json: async () => (url.includes('er-api') ? { rates: { EGP: rate } } : { usd: { egp: rate } }),
});
const failFetch = async () => { throw new Error('network down'); };
const badValueFetch = async () => ({ ok: true, json: async () => ({ rates: { EGP: 0 } }) });

describe('the USD/EGP display rate refreshes itself once a day', () => {
  let ctx; let adminToken;

  before(async () => {
    ctx = await makeApp({});
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
  });

  it('a successful fetch stores the rate with its source and date', async () => {
    const out = await refreshFxRate(ctx.db, { fetchImpl: okFetch(53.8) });
    assert.equal(out.updated, true);
    assert.equal(out.rate, 53.8);
    const s = await getPlatformSettings(ctx.db);
    assert.equal(s.fxEgpPerUsd, 53.8);
    assert.equal(s.fxSource, 'auto');
    assert.equal(s.fxStale, false);
    assert.ok(s.fxFetchedAt);
    assert.ok(s.fxUpdatedAt);
  });

  it('a failed fetch keeps the last rate and marks it stale', async () => {
    const out = await refreshFxRate(ctx.db, { fetchImpl: failFetch });
    assert.equal(out.updated, false);
    const s = await getPlatformSettings(ctx.db);
    assert.equal(s.fxEgpPerUsd, 53.8, 'the last known rate is kept');
    assert.equal(s.fxStale, true, 'and it is marked stale');
    assert.equal(s.fxSource, 'auto');
  });

  it('a zero or nonsense value is never written', async () => {
    await refreshFxRate(ctx.db, { fetchImpl: okFetch(53.8) });
    const out = await refreshFxRate(ctx.db, { fetchImpl: badValueFetch });
    assert.equal(out.updated, false, 'a zero rate is refused, not stored');
    const s = await getPlatformSettings(ctx.db);
    assert.equal(s.fxEgpPerUsd, 53.8);
    assert.equal(s.fxStale, true);
  });

  it('both sources are free and need no key, and the second covers the first', async () => {
    assert.equal(FX_SOURCES.length >= 2, true);
    for (const source of FX_SOURCES) assert.ok(!/key|token|apikey/i.test(source.url), `${source.name} needs no key`);
    const firstDown = async (url) => {
      if (url.includes('er-api')) throw new Error('down');
      return { ok: true, json: async () => ({ usd: { egp: 52.5 } }) };
    };
    const got = await fetchEgpRate(firstDown);
    assert.equal(got.source, 'fawazahmed0/currency-api');
    assert.equal(got.rate, 52.5);
  });

  it('a manual override is labelled manual and wins until the next auto update', async () => {
    const set = await ctx.request('/api/admin/settings', {
      method: 'POST', token: adminToken, body: { fxEgpPerUsd: 60 },
    });
    assert.equal(set.status, 200);
    let s = await getPlatformSettings(ctx.db);
    assert.equal(s.fxEgpPerUsd, 60);
    assert.equal(s.fxSource, 'manual');
    assert.equal(s.fxStale, false);

    await refreshFxRate(ctx.db, { fetchImpl: okFetch(54.1) });
    s = await getPlatformSettings(ctx.db);
    assert.equal(s.fxEgpPerUsd, 54.1, 'the next successful auto update replaces the manual rate');
    assert.equal(s.fxSource, 'auto');
  });

  it('the sweep refreshes at most once a day', async () => {
    await refreshFxRate(ctx.db, { fetchImpl: okFetch(54.1) });
    assert.equal(await fxRefreshDue(ctx.db), false, 'just fetched, not due again');
    const res = await runScheduledSweep(ctx.db, { fetchImpl: okFetch(99) });
    assert.equal(res.fx, null, 'the sweep did not refetch');
    const s = await getPlatformSettings(ctx.db);
    assert.equal(s.fxEgpPerUsd, 54.1);
  });

  it('the user-facing meta carries the rate, its source and the stale flag', async () => {
    await refreshFxRate(ctx.db, { fetchImpl: failFetch });
    const u = await ctx.register('fx-user@test.local');
    // The EGP estimate is for Egypt only (see fx-egypt-only.test.js).
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', u.body.user.id]);
    const meta = await ctx.request('/api/withdrawal-methods', { token: u.body.token });
    assert.equal(meta.body.fxEligible, true);
    assert.equal(meta.body.fx.egpPerUsd, 54.1);
    assert.equal(meta.body.fx.source, 'auto');
    assert.equal(meta.body.fx.stale, true);
  });

  it('every rate change is written down with the value it replaced', async () => {
    await refreshFxRate(ctx.db, { fetchImpl: okFetch(54.1) });
    const before = (await getPlatformSettings(ctx.db)).fxEgpPerUsd;
    await refreshFxRate(ctx.db, { fetchImpl: okFetch(53.45) });
    const rows = await ctx.db.all("SELECT action, details FROM admin_audit_log WHERE action = 'fx.rate_changed' ORDER BY created_at DESC, rowid DESC");
    assert.ok(rows.length >= 2, 'both changes are recorded');
    const latest = JSON.parse(rows[0].details);
    assert.equal(latest.from, before);
    assert.equal(latest.to, 53.45);
    assert.equal(latest.trigger, 'auto');
  });

  it('a rate an admin types in is recorded as manual, with who set it', async () => {
    const admin = await ctx.makeAdmin();
    await updatePlatformSettings(ctx.db, { id: admin.user.id }, { fxEgpPerUsd: 53.9 });
    const row = await ctx.db.get("SELECT admin_user_id, details FROM admin_audit_log WHERE action = 'fx.rate_changed' ORDER BY created_at DESC, rowid DESC LIMIT 1");
    const details = JSON.parse(row.details);
    assert.equal(details.trigger, 'manual');
    assert.equal(details.to, 53.9);
    assert.equal(details.from, 53.45);
    assert.equal(row.admin_user_id, admin.user.id);
  });
});
