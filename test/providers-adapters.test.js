import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS, adapterFor, adapterSummary } from '../src/providers/registry.js';
import { assertAdapter } from '../src/providers/contract.js';
import { makeApp } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';

const bare = { providers: {}, cpx: {} };

describe('provider adapters', () => {
  it('every adapter is disabled when nothing is configured', () => {
    for (const adapter of ADAPTERS) {
      assert.equal(adapter.isEnabled(bare), false, `${adapter.key} must start disabled`);
    }
    assert.ok(adapterSummary(bare).every((a) => a.enabled === false && a.configured === false));
  });

  it('rejects an adapter that claims to be enabled with no configuration', () => {
    assert.throws(() => assertAdapter({ key: 'x', label: 'X', creditKind: 'ad_reward', isEnabled: () => true, verify() {}, parse() {} }),
      /must be disabled/);
  });

  it('rejects an adapter that is missing part of the contract', () => {
    assert.throws(() => assertAdapter({ key: 'y', label: 'Y' }), /missing creditKind/);
  });

  it('a signed callback adapter refuses a missing or wrong signature', () => {
    const ads = adapterFor('ads');
    const config = { providers: { ads: { secret: 'shh' } } };
    assert.deepEqual(ads.verify({ config, headers: {}, body: '{}' }), { ok: false, reason: 'MISSING_SIGNATURE' });
    assert.equal(ads.verify({ config, headers: { 'x-earnhub-signature': 'deadbeef' }, body: '{}' }).ok, false);
  });

  it('the CPX adapter stays disabled while the integration flag is off', () => {
    const cpx = adapterFor('cpx');
    assert.equal(cpx.isEnabled({ cpx: { enabled: false, secret: 's' } }), false);
    assert.equal(cpx.verify({ config: { cpx: { enabled: false, secret: 's' } }, query: { hash: 'x' } }).reason,
      'PROVIDER_DISABLED');
  });

  it('no callback can credit a balance while every adapter is disabled', async () => {
    const ctx = await makeApp();
    const user = await ctx.register('adapters@test.local', { country: 'Egypt' });
    const before = await getBalance(ctx.db, user.body.user.id);
    for (const key of ['ads', 'surveys', 'offers']) {
      const res = await ctx.request(`/api/providers/${key}/callback`, {
        method: 'POST', raw: true,
        headers: { 'x-earnhub-signature': 'nope', 'content-type': 'application/json' },
        body: JSON.stringify({ event_id: `ev-${key}`, user_id: user.body.user.id, amount_cents: 50 }),
      });
      assert.equal(res.status, 503, `${key} must refuse while unconfigured`);
      assert.equal(res.body.error.code, 'PROVIDER_NOT_CONFIGURED');
    }
    assert.equal(await getBalance(ctx.db, user.body.user.id), before);
    assert.equal((await ctx.db.all('SELECT * FROM provider_events')).length, 0);
  });
});
