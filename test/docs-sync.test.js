import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// Documentation that describes the platform drifts silently. These tests fail
// when a document stops naming something the code actually ships.
describe('documents stay in step with the code', () => {
  it('the withdrawal methods document covers all six shipped methods', () => {
    const doc = read('docs/WITHDRAWAL-METHODS-VERIFICATION.md');
    for (const id of ['eg_vodafone_cash', 'eg_instapay', 'eg_instapay_bank', 'usdt_bybit', 'usdt_faucetpay', 'usdt_binance']) {
      assert.ok(doc.includes(id), `${id} is missing from the verification document`);
    }
    assert.match(doc, /TRC20/);
    assert.match(doc, /ERC20/);
    assert.match(doc, /BEP20/);
  });

  it('the Moonetix activation document keeps the owner-set cap and the no-traffic rule', () => {
    const doc = read('docs/MOONETIX-ACTIVATION.md');
    assert.match(doc, /10,000 cents/);
    assert.match(doc, /MOONETIX_LIVE=false/);
    assert.match(doc, /test_/);
  });

  it('the MFA document covers every admin role and the last-resort path', () => {
    const doc = read('docs/MFA-ENROLMENT.md');
    for (const role of ['super_admin', 'finance_admin', 'operations_admin', 'support_admin', 'read_only']) {
      assert.ok(doc.includes(role), `${role} is missing from the MFA document`);
    }
    assert.match(doc, /UPDATE users SET totp_enabled = 0/);
  });

  it('the email document names every variable an operator must set', () => {
    const doc = read('docs/EMAIL.md');
    for (const key of ['EMAIL_TRANSPORT', 'EMAIL_API_KEY', 'EMAIL_FROM']) {
      assert.ok(doc.includes(key), `${key} is missing from the email document`);
    }
    assert.match(doc, /POST \/api\/admin\/email\/test/);
  });

  it('the readiness document is generated from the script, not typed', () => {
    const doc = read('docs/READINESS.md');
    assert.match(doc, /node scripts\/readiness\.mjs/);
    assert.match(doc, /Engineering readiness: \*\*\d+(\.\d+)?%\*\*/);
    assert.match(doc, /Launch readiness: \*\*\d+(\.\d+)?%\*\*/);
  });

  it('the uptime workflow checks the health endpoint on a schedule', () => {
    const wf = read('.github/workflows/uptime.yml');
    assert.match(wf, /schedule:/);
    assert.match(wf, /\/api\/health/);
  });
});
